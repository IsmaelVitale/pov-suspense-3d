#!/usr/bin/env python3
"""
VoxCPM2 local CPU dialogue & casting generator for pov-suspense-3d.

Run with:
  C:\\voxcpm2\\VoxCPM\\.venv\\Scripts\\python.exe tools/voxcpm-generate-dialogue.py ...

Features:
  - Single model load per run (lazy: skipped on --dry-run or 100% cache hit).
  - Enforced Windows/CPU flags: load_denoiser=False, optimize=False, device="cpu".
  - Guaranteed 48 kHz mono PCM_16 WAV output.
  - Incremental SHA-256 cache (skips unchanged lines/castings unless --force).
  - Enforces reference_wav_path for episode lines when ref.wav exists (no drifting Voice Design).
  - Automatically refreshes episodes/<ep>/audio/dialogue_timing.json and 3-layer lipsync JSONs.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import sys
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly


REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CATALOG_PATH = REPO_ROOT / "assets" / "voices" / "voices_catalog.json"
DEFAULT_MODEL_ID = "openbmb/VoxCPM2"
TARGET_SAMPLE_RATE = 48000


def _load_timing_module():
    mod_path = Path(__file__).resolve().parent / "voxcpm-measure-timing.py"
    spec = importlib.util.spec_from_file_location("voxcpm_measure_timing", str(mod_path))
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load sibling module: {mod_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


timing_mod = _load_timing_module()


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_file(path: Path | None) -> str:
    if path is None or not path.is_file():
        return ""
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _sha256_json(payload: dict[str, Any]) -> str:
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return _sha256_bytes(raw)


def _normalize_wav_loudness(
    arr: np.ndarray,
    target_rms_db: float = -18.0,
    peak_ceiling_db: float = -1.5,
) -> np.ndarray:
    """Apply clean linear gain so quiet voices lift cleanly without clipping."""
    peak = float(np.max(np.abs(arr))) if arr.size > 0 else 0.0
    if peak <= 1e-6:
        return arr
    active = arr[np.abs(arr) > 0.005]
    basis = active if active.size >= max(64, int(arr.size * 0.05)) else arr
    active_rms = float(np.sqrt(np.mean(np.square(basis))))
    if active_rms <= 1e-6:
        return arr
    target_rms = 10.0 ** (target_rms_db / 20.0)
    peak_ceiling = 10.0 ** (peak_ceiling_db / 20.0)
    gain = min(target_rms / active_rms, peak_ceiling / peak)
    return (arr * gain).astype(np.float32)


def _save_wav_48k_mono_pcm16(
    wav: np.ndarray,
    src_sr: int,
    out_path: Path,
    target_rms_db: float = -18.0,
    peak_ceiling_db: float = -1.5,
) -> None:
    arr = np.asarray(wav, dtype=np.float32)
    if arr.ndim > 1:
        arr = np.mean(arr, axis=0 if arr.shape[0] < arr.shape[1] else 1, dtype=np.float32)
    arr = np.squeeze(arr)
    if int(src_sr) != TARGET_SAMPLE_RATE and arr.size > 1:
        from math import gcd

        g = gcd(TARGET_SAMPLE_RATE, int(src_sr))
        up = TARGET_SAMPLE_RATE // g
        down = int(src_sr) // g
        arr = resample_poly(arr, up, down).astype(np.float32)
    arr = _normalize_wav_loudness(arr, target_rms_db=target_rms_db, peak_ceiling_db=peak_ceiling_db)
    arr = np.clip(arr, -0.999, 0.999)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(out_path), arr, TARGET_SAMPLE_RATE, subtype="PCM_16")


def _load_catalog(catalog_path: Path) -> tuple[dict[str, Any], dict[str, dict[str, Any]], dict[str, str]]:
    if not catalog_path.is_file():
        raise FileNotFoundError(f"Voice catalog not found: {catalog_path}")
    raw = json.loads(catalog_path.read_text(encoding="utf-8"))
    actors_raw = raw.get("actors") or {}
    actors: dict[str, dict[str, Any]] = {}
    alias_map: dict[str, str] = {}

    iterable = actors_raw.values() if isinstance(actors_raw, dict) else actors_raw
    for entry in iterable:
        actor_id = str(entry.get("actorId") or "").strip()
        if not actor_id:
            continue
        actors[actor_id] = entry
        alias_map[actor_id.lower()] = actor_id
        for alias in entry.get("aliases") or []:
            alias_map[str(alias).strip().lower()] = actor_id

    return raw, actors, alias_map


def _resolve_actor(line: dict[str, Any], actors: dict[str, dict[str, Any]], alias_map: dict[str, str]) -> dict[str, Any] | None:
    candidates = [
        line.get("actorId"),
        line.get("actor"),
        line.get("speakerId"),
    ]
    for cand in candidates:
        if not cand:
            continue
        key = alias_map.get(str(cand).strip().lower())
        if key and key in actors:
            return actors[key]
    return None


def _format_voxcpm_text(text: str, directive: str | None) -> str:
    body = str(text or "").strip()
    if body.startswith("(") and ")" in body[:300]:
        return body
    if directive:
        clean_dir = str(directive).strip().strip("()")
        if clean_dir:
            return f"({clean_dir}){body}"
    return body


def _load_model_cpu(model_id: str):
    from voxcpm import VoxCPM

    return VoxCPM.from_pretrained(
        model_id,
        load_denoiser=False,
        optimize=False,
        device="cpu",
    )


def _split_csv_arg(values: list[str] | None) -> list[str]:
    if not values:
        return []
    out: list[str] = []
    for item in values:
        for part in str(item).split(","):
            cleaned = part.strip()
            if cleaned:
                out.append(cleaned)
    return out


def _resolve_repo_or_abs(raw_path: str | None, base_dir: Path | None = None) -> Path | None:
    if not raw_path:
        return None
    p = Path(raw_path)
    if p.is_absolute():
        return p
    if base_dir is not None:
        cand = (base_dir / p).resolve()
        if cand.exists():
            return cand
    return (REPO_ROOT / p).resolve()


def _run_casting(args: argparse.Namespace, catalog: dict[str, Any], actors: dict[str, dict[str, Any]]) -> dict[str, Any]:
    requested = _split_csv_arg(args.casting)
    if len(requested) == 1 and requested[0].lower() == "all":
        target_ids = list(actors.keys())
    else:
        target_ids = requested

    missing = [aid for aid in target_ids if aid not in actors]
    if missing:
        raise ValueError(f"Unknown actorId(s) in voices_catalog.json: {', '.join(missing)}")

    defaults = catalog.get("defaultParams") or {}
    eff_mode = args.mode or "final"
    timesteps = args.timesteps if args.timesteps is not None else (
        int(defaults.get("finalTimesteps", 10))
        if eff_mode == "final"
        else int(defaults.get("draftTimesteps", 6))
    )

    plan_items: list[dict[str, Any]] = []
    for aid in target_ids:
        entry = actors[aid]
        ref_rel = entry.get("referenceWav") or f"assets/voices/{aid}/ref.wav"
        ref_path = (REPO_ROOT / ref_rel).resolve()
        meta_path = ref_path.parent / "ref_meta.json"
        voice_prompt = str(entry.get("voiceDesignPrompt") or "").strip()
        sample_text = str(entry.get("castingSampleText") or "").strip()
        if not voice_prompt or not sample_text:
            raise ValueError(f"Actor '{aid}' is missing voiceDesignPrompt or castingSampleText in voices_catalog.json")

        formatted_text = _format_voxcpm_text(sample_text, voice_prompt)
        seed = int(entry.get("defaultSeed", 42))
        cfg = float(entry.get("defaultCfg", defaults.get("defaultCfg", 2.0)))

        cache_key = _sha256_json(
            {
                "kind": "casting",
                "model": args.model,
                "actorId": aid,
                "formattedText": formatted_text,
                "seed": seed,
                "cfg": cfg,
                "timesteps": timesteps,
            }
        )

        cached = False
        if not args.force and ref_path.is_file() and meta_path.is_file():
            try:
                old_meta = json.loads(meta_path.read_text(encoding="utf-8"))
                cached = old_meta.get("cacheHash") == cache_key
            except Exception:
                cached = False

        plan_items.append(
            {
                "actorId": aid,
                "outWav": ref_path,
                "metaPath": meta_path,
                "formattedText": formatted_text,
                "sampleText": sample_text,
                "seed": seed,
                "cfg": cfg,
                "timesteps": timesteps,
                "cacheHash": cache_key,
                "cached": cached,
            }
        )

    if args.dry_run:
        return {
            "status": "dry_run",
            "mode": eff_mode,
            "timesteps": timesteps,
            "model": args.model,
            "loadDenoiser": False,
            "optimize": False,
            "sampleRate": TARGET_SAMPLE_RATE,
            "casting": [
                {
                    "actorId": item["actorId"],
                    "outWav": item["outWav"].relative_to(REPO_ROOT).as_posix(),
                    "cached": item["cached"],
                    "seed": item["seed"],
                    "cfg": item["cfg"],
                    "cacheHash": item["cacheHash"][:12],
                }
                for item in plan_items
            ],
        }

    to_generate = [it for it in plan_items if not it["cached"]]
    model = _load_model_cpu(args.model) if to_generate else None
    results: list[dict[str, Any]] = []

    for item in plan_items:
        if item["cached"]:
            results.append({"actorId": item["actorId"], "status": "cache_hit", "outWav": item["outWav"].as_posix()})
            continue

        assert model is not None
        wav = model.generate(
            text=item["formattedText"],
            cfg_value=item["cfg"],
            inference_timesteps=item["timesteps"],
            normalize=False,
            denoise=False,
            retry_badcase=True,
            seed=item["seed"],
        )
        _save_wav_48k_mono_pcm16(wav, int(model.tts_model.sample_rate), item["outWav"])
        ls_doc, _ = timing_mod.extract_wav_lipsync(
            wav_path=item["outWav"],
            line_id=f"casting_{item['actorId']}",
            actor=item["actorId"],
            text=item["sampleText"],
            fps=30,
        )
        meta = {
            "actorId": item["actorId"],
            "model": args.model,
            "cacheHash": item["cacheHash"],
            "seed": item["seed"],
            "cfg": item["cfg"],
            "timesteps": item["timesteps"],
            "sampleRate": TARGET_SAMPLE_RATE,
            "durationSec": ls_doc["durationSec"],
            "rmsDb": ls_doc["rmsDb"],
            "peakDb": ls_doc["peakDb"],
            "trimStartSec": ls_doc["trimStartSec"],
            "trimEndSec": ls_doc["trimEndSec"],
            "refSha256": _sha256_file(item["outWav"]),
        }
        item["metaPath"].write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
        results.append(
            {
                "actorId": item["actorId"],
                "status": "generated",
                "outWav": item["outWav"].as_posix(),
                "durationSec": ls_doc["durationSec"],
                "peakDb": ls_doc["peakDb"],
            }
        )

    return {
        "status": "ok",
        "mode": eff_mode,
        "timesteps": timesteps,
        "results": results,
    }


def _resolve_line_output_wav(ep_dir: Path, line: dict[str, Any], line_id: str) -> Path:
    audio_rel = str(line.get("audio") or "").strip()
    if audio_rel and audio_rel.lower().endswith(".wav"):
        candidate = (ep_dir / audio_rel).resolve()
        try:
            candidate.relative_to(ep_dir)
            return candidate
        except ValueError:
            pass
    return (ep_dir / "audio" / "lines" / f"{line_id}.wav").resolve()


def _run_episode(
    args: argparse.Namespace,
    catalog: dict[str, Any],
    actors: dict[str, dict[str, Any]],
    alias_map: dict[str, str],
) -> dict[str, Any]:
    ep_dir = Path(args.episode).resolve()
    if not ep_dir.is_dir():
        raise FileNotFoundError(f"Episode directory not found: {ep_dir}")

    dialogue_path = ep_dir / "dialogue.json"
    if not dialogue_path.is_file():
        raise FileNotFoundError(f"dialogue.json not found in {ep_dir}")

    dialogue = json.loads(dialogue_path.read_text(encoding="utf-8"))
    raw_lines = dialogue.get("lines") or []
    only_ids = set(_split_csv_arg(args.only))

    defaults = catalog.get("defaultParams") or {}
    eff_mode = args.mode or "draft"
    base_timesteps = args.timesteps if args.timesteps is not None else (
        int(defaults.get("finalTimesteps", 10))
        if eff_mode == "final"
        else int(defaults.get("draftTimesteps", 6))
    )

    cache_path = ep_dir / "audio" / "voxcpm_cache.json"
    cache_doc: dict[str, Any] = {}
    if cache_path.is_file():
        try:
            cache_doc = json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            cache_doc = {}
    cache_lines: dict[str, str] = cache_doc.setdefault("lines", {})

    plan_items: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []

    for line in raw_lines:
        if not isinstance(line, dict):
            continue
        line_id = str(line.get("id") or "").strip()
        if not line_id:
            continue
        if only_ids and line_id not in only_ids:
            continue
        if line.get("type") == "animal" or line.get("tts") is False:
            skipped.append({"lineId": line_id, "reason": "non_tts"})
            continue
        raw_text = str(line.get("text") or "").strip()
        if not raw_text:
            skipped.append({"lineId": line_id, "reason": "empty_text"})
            continue

        actor_entry = _resolve_actor(line, actors, alias_map)
        actor_id = actor_entry["actorId"] if actor_entry else str(line.get("actorId") or line.get("speakerId") or "")

        directive = line.get("voiceStyle") or line.get("actingDirective")
        if not directive and actor_entry and args.allow_voice_design_fallback:
            directive = actor_entry.get("voiceDesignPrompt")
        formatted_text = _format_voxcpm_text(raw_text, directive)

        seed = int(line.get("seed", actor_entry.get("defaultSeed", 42) if actor_entry else 42))
        cfg = float(line.get("cfgValue", actor_entry.get("defaultCfg", defaults.get("defaultCfg", 2.0)) if actor_entry else 2.0))
        timesteps = int(line.get("inferenceTimesteps", base_timesteps))

        ref_raw = line.get("referenceWav") or (actor_entry.get("referenceWav") if actor_entry else None)
        ref_path = _resolve_repo_or_abs(ref_raw, ep_dir)
        has_ref = ref_path is not None and ref_path.is_file()

        if not has_ref and not args.allow_voice_design_fallback and not args.dry_run:
            raise FileNotFoundError(
                f"Reference WAV missing for line '{line_id}' (actor '{actor_id}'): {ref_path}. "
                f"Run casting first (--casting {actor_id}) or pass --allow-voice-design-fallback explicitly."
            )

        # prompt_wav_path and prompt_text MUST always be provided as a pair in VoxCPM2
        prompt_wav_raw = line.get("promptWav") or (actor_entry.get("promptWav") if actor_entry else None)
        prompt_text_raw = line.get("promptText") or (actor_entry.get("promptText") if actor_entry else None)
        prompt_wav_path = _resolve_repo_or_abs(prompt_wav_raw, ep_dir)
        if prompt_wav_path is not None and prompt_wav_path.is_file() and prompt_text_raw:
            prompt_wav_eff: Path | None = prompt_wav_path
            prompt_text_eff: str | None = str(prompt_text_raw).strip()
        else:
            prompt_wav_eff = None
            prompt_text_eff = None

        out_wav = _resolve_line_output_wav(ep_dir, line, line_id)
        cache_key = _sha256_json(
            {
                "kind": "episode_line",
                "model": args.model,
                "lineId": line_id,
                "actorId": actor_id,
                "formattedText": formatted_text,
                "refSha256": _sha256_file(ref_path) if has_ref else "",
                "promptSha256": _sha256_file(prompt_wav_eff),
                "promptText": prompt_text_eff or "",
                "seed": seed,
                "cfg": cfg,
                "timesteps": timesteps,
            }
        )
        cached = (not args.force) and out_wav.is_file() and (cache_lines.get(line_id) == cache_key)

        plan_items.append(
            {
                "lineId": line_id,
                "actorId": actor_id,
                "formattedText": formatted_text,
                "outWav": out_wav,
                "refPath": ref_path if has_ref else None,
                "promptWavPath": prompt_wav_eff,
                "promptText": prompt_text_eff,
                "seed": seed,
                "cfg": cfg,
                "timesteps": timesteps,
                "cacheHash": cache_key,
                "cached": cached,
                "missingRef": not has_ref,
            }
        )

    if args.dry_run:
        return {
            "status": "dry_run",
            "episode": ep_dir.as_posix(),
            "mode": eff_mode,
            "timesteps": base_timesteps,
            "lines": [
                {
                    "lineId": it["lineId"],
                    "actorId": it["actorId"],
                    "outWav": it["outWav"].relative_to(ep_dir).as_posix() if it["outWav"].is_relative_to(ep_dir) else it["outWav"].as_posix(),
                    "cached": it["cached"],
                    "missingRef": it["missingRef"],
                    "seed": it["seed"],
                    "cfg": it["cfg"],
                    "cacheHash": it["cacheHash"][:12],
                }
                for it in plan_items
            ],
            "skipped": skipped,
        }

    to_generate = [it for it in plan_items if not it["cached"]]
    model = _load_model_cpu(args.model) if to_generate else None
    results: list[dict[str, Any]] = []

    for item in plan_items:
        if item["cached"]:
            results.append({"lineId": item["lineId"], "status": "cache_hit", "outWav": item["outWav"].as_posix()})
            continue

        assert model is not None
        gen_kwargs: dict[str, Any] = {
            "text": item["formattedText"],
            "cfg_value": item["cfg"],
            "inference_timesteps": item["timesteps"],
            "normalize": False,
            "denoise": False,
            "retry_badcase": True,
            "seed": item["seed"],
        }
        if item["refPath"] is not None:
            gen_kwargs["reference_wav_path"] = str(item["refPath"])
        if item["promptWavPath"] is not None and item["promptText"] is not None:
            gen_kwargs["prompt_wav_path"] = str(item["promptWavPath"])
            gen_kwargs["prompt_text"] = item["promptText"]

        wav = model.generate(**gen_kwargs)
        _save_wav_48k_mono_pcm16(wav, int(model.tts_model.sample_rate), item["outWav"])
        cache_lines[item["lineId"]] = item["cacheHash"]
        results.append({"lineId": item["lineId"], "status": "generated", "outWav": item["outWav"].as_posix()})

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(cache_doc, indent=2, ensure_ascii=False), encoding="utf-8")

    timing_report = timing_mod.measure_episode(
        episode_dir=ep_dir,
        fps=int(args.fps),
        rhubarb_path=args.rhubarb,
        catalog_path=args.catalog,
    )

    return {
        "status": "ok",
        "episode": ep_dir.as_posix(),
        "mode": eff_mode,
        "timesteps": base_timesteps,
        "results": results,
        "skipped": skipped,
        "timing": timing_report,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate deterministic 48 kHz WAV casting & dialogue via local VoxCPM2 (CPU)."
    )
    parser.add_argument("--episode", help="Episode folder (e.g. episodes/ep01_bomba04).")
    parser.add_argument("--casting", action="append", help="Generate ref.wav for actorId(s), comma-separated or 'all'.")
    parser.add_argument("--only", action="append", help="Regenerate only specific line_id(s), comma-separated.")
    parser.add_argument(
        "--mode",
        choices=["draft", "final"],
        default=None,
        help="draft (6 steps) or final (10 steps). Defaults to 'final' for --casting and 'draft' for --episode.",
    )
    parser.add_argument("--timesteps", type=int, default=None, help="Override inference_timesteps explicitly.")
    parser.add_argument("--catalog", default=str(DEFAULT_CATALOG_PATH), help="Path to voices_catalog.json.")
    parser.add_argument("--model", default=DEFAULT_MODEL_ID, help="VoxCPM2 HuggingFace model ID or local path.")
    parser.add_argument("--fps", type=int, default=30, help="FPS for dialogue_timing.json / lipsync curves.")
    parser.add_argument("--rhubarb", default=str(timing_mod.DEFAULT_RHUBARB_PATH), help="Optional path to rhubarb.exe.")
    parser.add_argument("--force", action="store_true", help="Ignore SHA-256 cache and regenerate.")
    parser.add_argument(
        "--allow-voice-design-fallback",
        action="store_true",
        help="Allow episode lines without ref.wav to fall back to actor voiceDesignPrompt.",
    )
    parser.add_argument("--dry-run", action="store_true", help="Print cache plan without loading VoxCPM2.")
    parser.add_argument("--json", action="store_true", help="Emit JSON output.")
    args = parser.parse_args()

    if not args.episode and not args.casting:
        parser.error("Provide --episode <dir> and/or --casting <actor_id|all>.")

    catalog_path = Path(args.catalog).resolve()
    catalog, actors, alias_map = _load_catalog(catalog_path)

    output: dict[str, Any] = {}
    if args.casting:
        output["casting"] = _run_casting(args, catalog, actors)
    if args.episode:
        output["episode"] = _run_episode(args, catalog, actors, alias_map)

    if len(output) == 1:
        output = next(iter(output.values()))

    print(json.dumps(output, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
