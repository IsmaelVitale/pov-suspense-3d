#!/usr/bin/env python3
"""
Fast deterministic audio timing & 3-layer lip-sync extractor (30 fps, pure CPU).

Does NOT import VoxCPM or PyTorch — runs in < 1 second per WAV file.
Outputs:
  - episodes/<ep>/audio/lipsync/<line_id>.json  (3-layer viseme + spectral + coarticulation)
  - episodes/<ep>/audio/dialogue_timing.json    (index with durationSec, trim, rmsDb, peakDb, rmsEnvelope30fps)
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf


REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_RHUBARB_PATH = REPO_ROOT / "tools" / "bin" / "rhubarb.exe"
DEFAULT_CATALOG_PATH = REPO_ROOT / "assets" / "voices" / "voices_catalog.json"

ACTING_DIRECTIVE_RE = re.compile(r"^\s*\([^)]{1,300}\)\s*")
WHITESPACE_RE = re.compile(r"\s+")


def strip_acting_directive(text: str) -> str:
    """Remove leading VoxCPM2 acting directive '(...)' for phonetic alignment."""
    cleaned = str(text or "").strip()
    cleaned = ACTING_DIRECTIVE_RE.sub("", cleaned)
    return WHITESPACE_RE.sub(" ", cleaned).strip()


def _db_from_amp(value: float) -> float:
    return round(float(20.0 * math.log10(max(value, 1e-12))), 2)


def _load_mono_audio(wav_path: Path) -> tuple[np.ndarray, int]:
    audio, sr = sf.read(str(wav_path), dtype="float32", always_2d=False)
    if audio.ndim == 2:
        audio = np.mean(audio, axis=1, dtype=np.float32)
    else:
        audio = audio.astype(np.float32, copy=False)
    if audio.size == 0:
        audio = np.zeros(1, dtype=np.float32)
    return audio, int(sr)


def _asymmetric_smooth(values: np.ndarray, attack_alpha: float, release_alpha: float) -> np.ndarray:
    out = np.zeros_like(values, dtype=np.float32)
    prev = 0.0
    for i, raw in enumerate(values):
        val = float(raw)
        alpha = attack_alpha if val > prev else release_alpha
        prev = prev + (val - prev) * alpha
        out[i] = prev
    return out


def _char_to_preston_blair(ch: str) -> str | None:
    c = ch.lower()
    if c in ("p", "b", "m"):
        return "A"
    if c in ("f", "v"):
        return "G"
    if c == "l":
        return "H"
    if c in ("a", "á", "à", "â", "ã"):
        return "D"
    if c in ("e", "é", "ê", "i", "í"):
        return "C"
    if c in ("o", "ó", "õ"):
        return "E"
    if c in ("u", "ú", "ô"):
        return "F"
    if c in ("s", "z", "c", "ç", "x", "t", "d", "n", "k", "q", "g", "r", "j", "w", "y"):
        return "B"
    return None


def _build_text_viseme_sequence(text: str) -> list[str]:
    cleaned = strip_acting_directive(text)
    seq: list[str] = []
    for ch in cleaned:
        v = _char_to_preston_blair(ch)
        if v is not None:
            # Avoid collapsing distinct consecutive sounds blindly, but prevent triple duplicates
            if len(seq) >= 2 and seq[-1] == v and seq[-2] == v:
                continue
            seq.append(v)
    return seq


def _run_rhubarb_visemes(
    wav_path: Path,
    text: str,
    fps: int,
    frame_count: int,
    rhubarb_path: Path,
) -> list[str] | None:
    if not rhubarb_path.is_file():
        return None

    clean_text = strip_acting_directive(text)
    tmp_txt: str | None = None
    try:
        cmd = [str(rhubarb_path), "-f", "json"]
        if clean_text:
            with tempfile.NamedTemporaryFile(
                mode="w", suffix=".txt", encoding="utf-8", delete=False
            ) as fh:
                fh.write(clean_text)
                tmp_txt = fh.name
            cmd.extend(["--dialogFile", tmp_txt])
        cmd.append(str(wav_path))

        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            shell=False,
            timeout=60,
        )
        if proc.returncode != 0 or not proc.stdout.strip():
            return None

        payload = json.loads(proc.stdout)
        cues = payload.get("mouthCues") or []
        if not cues:
            return None

        visemes = ["X"] * frame_count
        anticipation = 1.0 / float(fps)
        for cue in cues:
            start_t = max(0.0, float(cue.get("start", 0.0)) - anticipation)
            end_t = max(start_t, float(cue.get("end", 0.0)) - anticipation)
            val = str(cue.get("value", "X")).upper()
            if val not in ("X", "A", "B", "C", "D", "E", "F", "G", "H"):
                val = "X"
            f_start = max(0, int(math.floor(start_t * fps)))
            f_end = min(frame_count, int(math.ceil(end_t * fps)))
            for f in range(f_start, f_end):
                visemes[f] = val
        return visemes
    except Exception:
        return None
    finally:
        if tmp_txt and os.path.exists(tmp_txt):
            try:
                os.unlink(tmp_txt)
            except OSError:
                pass


def _derive_spectral_phonetic_visemes(
    text: str,
    fps: int,
    energy_gate: np.ndarray,
    jaw: np.ndarray,
    wide: np.ndarray,
    round_curve: np.ndarray,
    sibilance: np.ndarray,
    trim_start_frame: int,
    trim_end_frame: int,
) -> list[str]:
    frame_count = len(energy_gate)
    visemes = ["X"] * frame_count
    active_span = max(1, trim_end_frame - trim_start_frame + 1)
    phoneme_seq = _build_text_viseme_sequence(text)

    # First pass: assign raw viseme per active frame using text anchor + spectral cues
    raw_visemes = ["X"] * frame_count
    for f in range(frame_count):
        if energy_gate[f] <= 0.0:
            raw_visemes[f] = "X"
            continue

        hint: str | None = None
        if phoneme_seq and trim_start_frame <= f <= trim_end_frame:
            pos = int(((f - trim_start_frame) / float(active_span)) * len(phoneme_seq))
            pos = max(0, min(len(phoneme_seq) - 1, pos))
            hint = phoneme_seq[pos]

        j = float(jaw[f])
        w = float(wide[f])
        r = float(round_curve[f])
        sib = float(sibilance[f])

        # Enforce strong acoustic cues while respecting bilabials/labiodentals from text
        if hint == "A" and j < 0.55:
            raw_visemes[f] = "A"
        elif hint == "G" and (sib > 0.16 or j < 0.45):
            raw_visemes[f] = "G"
        elif sib > 0.34:
            raw_visemes[f] = "B"
        elif hint == "H" and j < 0.58:
            raw_visemes[f] = "H"
        elif r >= 0.62 and w < 0.42:
            raw_visemes[f] = "F" if j < 0.42 else "E"
        elif j >= 0.62:
            raw_visemes[f] = "D"
        elif w >= 0.52 and r < 0.48:
            raw_visemes[f] = "C"
        elif hint is not None:
            raw_visemes[f] = hint
        elif j >= 0.30:
            raw_visemes[f] = "C"
        else:
            raw_visemes[f] = "B"

    # Coarticulation: 1-frame anticipation lookahead on non-silent transitions
    for f in range(frame_count):
        if f + 1 < frame_count and raw_visemes[f] == "X" and raw_visemes[f + 1] != "X":
            visemes[f] = raw_visemes[f + 1]
        elif (
            f + 1 < frame_count
            and raw_visemes[f + 1] == "A"
            and raw_visemes[f] not in ("X", "A")
        ):
            visemes[f] = "A"
        else:
            visemes[f] = raw_visemes[f]
    return visemes


def extract_wav_lipsync(
    wav_path: Path | str,
    line_id: str,
    actor: str = "",
    text: str = "",
    fps: int = 30,
    rhubarb_path: Path | str | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """
    Analyze a mono/stereo WAV file at 30 fps (CPU-only, deterministic) and return:
      (lipsync_doc, timing_entry)
    """
    path = Path(wav_path).resolve()
    audio, sr = _load_mono_audio(path)
    duration_sec = float(len(audio)) / float(max(1, sr))
    peak_amp = float(np.max(np.abs(audio)))
    rms_amp = float(np.sqrt(np.mean(np.square(audio))))
    peak_db = _db_from_amp(peak_amp)
    rms_db = _db_from_amp(rms_amp)

    frame_count = max(1, int(math.ceil(duration_sec * fps)))
    hop_samples = float(sr) / float(fps)
    win_size = max(256, int(round(sr * 0.045)))  # ~45 ms window for smooth formant overlap
    n_fft = 1
    while n_fft < win_size:
        n_fft *= 2
    window = np.hanning(win_size).astype(np.float32)
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / float(sr))

    mask_voice = (freqs >= 300.0) & (freqs <= 3000.0)
    mask_low_round = (freqs >= 300.0) & (freqs <= 900.0)
    mask_mid_wide = (freqs >= 1200.0) & (freqs <= 3500.0)
    mask_mid_ref = (freqs >= 1200.0) & (freqs <= 3000.0)
    mask_sib = (freqs >= 4000.0) & (freqs <= 8000.0)
    mask_speech_all = (freqs >= 300.0) & (freqs <= 8000.0)
    mask_onset = (freqs >= 300.0) & (freqs <= 3500.0)

    rms_raw = np.zeros(frame_count, dtype=np.float32)
    voice_raw = np.zeros(frame_count, dtype=np.float32)
    round_raw = np.zeros(frame_count, dtype=np.float32)
    wide_raw = np.zeros(frame_count, dtype=np.float32)
    sib_raw = np.zeros(frame_count, dtype=np.float32)
    onset_flux = np.zeros(frame_count, dtype=np.float32)

    half_win = win_size // 2
    prev_mag_onset: np.ndarray | None = None
    eps = 1e-8

    for f in range(frame_count):
        center = int(round((f + 0.5) * hop_samples))
        start = center - half_win
        end = start + win_size

        buf = np.zeros(win_size, dtype=np.float32)
        src_s = max(0, start)
        src_e = min(len(audio), end)
        if src_e > src_s:
            dst_s = src_s - start
            dst_e = dst_s + (src_e - src_s)
            buf[dst_s:dst_e] = audio[src_s:src_e]

        # Full-band RMS for dialogue_timing.json envelope
        rms_raw[f] = float(np.sqrt(np.mean(np.square(buf))))

        spec = np.fft.rfft(buf * window, n=n_fft)
        mag = np.abs(spec)
        power = mag * mag

        e_voice = float(np.sqrt(np.mean(power[mask_voice]))) if np.any(mask_voice) else 0.0
        e_low = float(np.sqrt(np.mean(power[mask_low_round]))) if np.any(mask_low_round) else 0.0
        e_mid_w = float(np.sqrt(np.mean(power[mask_mid_wide]))) if np.any(mask_mid_wide) else 0.0
        e_mid_r = float(np.sqrt(np.mean(power[mask_mid_ref]))) if np.any(mask_mid_ref) else 0.0
        e_sib = float(np.sqrt(np.mean(power[mask_sib]))) if np.any(mask_sib) else 0.0
        e_all = float(np.sqrt(np.mean(power[mask_speech_all]))) if np.any(mask_speech_all) else 0.0

        voice_raw[f] = e_voice
        round_raw[f] = e_low / (e_low + e_mid_r + eps)
        sib_raw[f] = e_sib / (e_all + eps)
        wide_raw[f] = min(1.0, (e_mid_w / (e_low + e_mid_w + eps)) * 0.85 + sib_raw[f] * 0.55)

        cur_onset = np.log1p(mag[mask_onset])
        if prev_mag_onset is not None:
            diff = cur_onset - prev_mag_onset
            onset_flux[f] = float(np.mean(np.maximum(0.0, diff)))
        prev_mag_onset = cur_onset

    # Adaptive noise gate tuned to stay cleanly at 0.0 during breaths/silence
    p15 = float(np.percentile(voice_raw, 15))
    p95 = float(np.percentile(voice_raw, 95))
    gate_floor = max(0.015, p15 * 1.45, p95 * 0.08) if p95 > 0 else 0.015
    denom = max(p95 - gate_floor, 0.08)

    voice_gated = np.clip((voice_raw - gate_floor) / denom, 0.0, 1.0)
    voice_gated = np.power(voice_gated, 0.82).astype(np.float32)

    active_idx = np.where(voice_gated > 0.02)[0]
    if active_idx.size > 0:
        trim_start_frame = int(active_idx[0])
        trim_end_frame = int(active_idx[-1])
        trim_start_sec = round(trim_start_frame / float(fps), 3)
        trim_end_sec = round(min(duration_sec, (trim_end_frame + 1) / float(fps)), 3)
    else:
        trim_start_frame = 0
        trim_end_frame = 0
        trim_start_sec = 0.0
        trim_end_sec = round(duration_sec, 3)

    # Asymmetric envelope (fast attack ~45 ms, slower release ~90 ms) at 30 fps
    jaw_smooth = _asymmetric_smooth(voice_gated, attack_alpha=0.55, release_alpha=0.31)
    # Gate curves cleanly to 0 in true silence
    jaw_smooth[jaw_smooth < 0.01] = 0.0

    # Full-band normalized RMS envelope for backward-compatible tooling
    rms_p95 = float(np.percentile(rms_raw, 95)) if np.any(rms_raw > 0) else 1.0
    rms_floor = max(0.010, float(np.percentile(rms_raw, 15)) * 1.3)
    rms_norm = np.clip((rms_raw - rms_floor) / max(rms_p95 - rms_floor, 0.05), 0.0, 1.0)
    rms_env = _asymmetric_smooth(rms_norm.astype(np.float32), attack_alpha=0.60, release_alpha=0.32)

    # Gate formant ratios by active voice energy so silence never jitters
    activity_mask = np.clip(voice_gated * 2.5, 0.0, 1.0)
    wide_smooth = _asymmetric_smooth(wide_raw * activity_mask, attack_alpha=0.52, release_alpha=0.30)
    round_smooth = _asymmetric_smooth(round_raw * activity_mask, attack_alpha=0.50, release_alpha=0.30)
    sib_smooth = _asymmetric_smooth(sib_raw * activity_mask, attack_alpha=0.58, release_alpha=0.34)

    # Syllabic emphasis (onset strength) for head/eyebrow micro-nods
    onset_p95 = float(np.percentile(onset_flux, 95)) if np.any(onset_flux > 0) else 0.0
    if onset_p95 > 1e-6:
        onset_norm = np.clip(onset_flux / onset_p95, 0.0, 1.0) * activity_mask
    else:
        onset_norm = np.zeros(frame_count, dtype=np.float32)
    emphasis_smooth = _asymmetric_smooth(onset_norm.astype(np.float32), attack_alpha=0.72, release_alpha=0.28)

    # Layer A: Visemes (Rhubarb if present, deterministic PT-BR spectral-phonetic fallback otherwise)
    rhubarb_bin = Path(rhubarb_path) if rhubarb_path else DEFAULT_RHUBARB_PATH
    visemes = _run_rhubarb_visemes(path, text, fps, frame_count, rhubarb_bin)
    if visemes is not None:
        viseme_source = "rhubarb"
    else:
        viseme_source = "spectral_phonetic_ptbr"
        visemes = _derive_spectral_phonetic_visemes(
            text=text,
            fps=fps,
            energy_gate=voice_gated,
            jaw=jaw_smooth,
            wide=wide_smooth,
            round_curve=round_smooth,
            sibilance=sib_smooth,
            trim_start_frame=trim_start_frame,
            trim_end_frame=trim_end_frame,
        )

    frames: list[dict[str, Any]] = []
    for f in range(frame_count):
        v = visemes[f]
        j_val = float(jaw_smooth[f])
        w_val = float(wide_smooth[f])
        r_val = float(round_smooth[f])
        e_val = float(emphasis_smooth[f])

        # Enforce real bilabial closure (P/B/M) & damped jaw on sibilants/silence
        if v == "X":
            j_val = 0.0
            w_val = round(w_val * 0.15, 3)
            r_val = round(r_val * 0.15, 3)
        elif v == "A":
            j_val = min(j_val, 0.04)
        elif v == "B" and sib_smooth[f] > 0.30:
            j_val = min(j_val, 0.24)
            w_val = max(w_val, min(0.85, float(sib_smooth[f]) * 1.15))

        frames.append(
            {
                "f": f,
                "t": round(f / float(fps), 3),
                "viseme": v,
                "jaw": round(max(0.0, min(1.0, j_val)), 3),
                "wide": round(max(0.0, min(1.0, w_val)), 3),
                "round": round(max(0.0, min(1.0, r_val)), 3),
                "emphasis": round(max(0.0, min(1.0, e_val)), 3),
            }
        )

    lipsync_doc: dict[str, Any] = {
        "lineId": line_id,
        "actor": actor,
        "fps": fps,
        "durationSec": round(duration_sec, 3),
        "sampleRate": sr,
        "rmsDb": rms_db,
        "peakDb": peak_db,
        "trimStartSec": trim_start_sec,
        "trimEndSec": trim_end_sec,
        "visemeSource": viseme_source,
        "frames": frames,
    }

    timing_entry: dict[str, Any] = {
        "lineId": line_id,
        "actorId": actor,
        "durationSec": round(duration_sec, 3),
        "sampleRate": sr,
        "rmsDb": rms_db,
        "peakDb": peak_db,
        "trimStartSec": trim_start_sec,
        "trimEndSec": trim_end_sec,
        "visemeSource": viseme_source,
        "rmsEnvelope30fps": [round(float(x), 3) for x in rms_env],
    }

    return lipsync_doc, timing_entry


def _build_alias_map(catalog_path: Path | None) -> dict[str, str]:
    alias_map: dict[str, str] = {}
    if not catalog_path or not catalog_path.is_file():
        return alias_map
    try:
        data = json.loads(catalog_path.read_text(encoding="utf-8"))
        actors = data.get("actors") or {}
        items = actors.values() if isinstance(actors, dict) else actors
        for entry in items:
            actor_id = str(entry.get("actorId", "")).strip()
            if not actor_id:
                continue
            alias_map[actor_id.lower()] = actor_id
            for alias in entry.get("aliases") or []:
                alias_map[str(alias).strip().lower()] = actor_id
    except Exception:
        pass
    return alias_map


def measure_episode(
    episode_dir: Path | str,
    fps: int = 30,
    rhubarb_path: Path | str | None = None,
    catalog_path: Path | str | None = None,
) -> dict[str, Any]:
    """Measure all existing line WAVs for an episode and write timing + 3-layer lipsync JSONs."""
    ep_dir = Path(episode_dir).resolve()
    audio_dir = ep_dir / "audio"
    lines_dir = audio_dir / "lines"
    lipsync_dir = audio_dir / "lipsync"
    lipsync_dir.mkdir(parents=True, exist_ok=True)

    cat_path = Path(catalog_path).resolve() if catalog_path else DEFAULT_CATALOG_PATH
    alias_map = _build_alias_map(cat_path)

    dialogue_path = ep_dir / "dialogue.json"
    candidates: list[dict[str, Any]] = []

    if dialogue_path.is_file():
        dialogue = json.loads(dialogue_path.read_text(encoding="utf-8"))
        for line in dialogue.get("lines") or []:
            if not isinstance(line, dict):
                continue
            if line.get("type") == "animal" or line.get("tts") is False:
                continue
            line_id = str(line.get("id") or "").strip()
            if not line_id:
                continue
            raw_actor = str(line.get("actorId") or line.get("actor") or line.get("speakerId") or "").strip()
            resolved_actor = alias_map.get(raw_actor.lower(), raw_actor)
            audio_rel = line.get("audio")
            wav_path: Path | None = None
            if audio_rel:
                candidate = (ep_dir / str(audio_rel)).resolve()
                if candidate.is_file() and candidate.suffix.lower() == ".wav":
                    wav_path = candidate
            if wav_path is None:
                fallback = (lines_dir / f"{line_id}.wav").resolve()
                if fallback.is_file():
                    wav_path = fallback
            if wav_path is not None:
                candidates.append(
                    {
                        "lineId": line_id,
                        "actorId": resolved_actor,
                        "speakerId": str(line.get("speakerId") or ""),
                        "text": str(line.get("text") or ""),
                        "wavPath": wav_path,
                    }
                )
    elif lines_dir.is_dir():
        for wav_path in sorted(lines_dir.glob("*.wav")):
            candidates.append(
                {
                    "lineId": wav_path.stem,
                    "actorId": "",
                    "speakerId": "",
                    "text": "",
                    "wavPath": wav_path.resolve(),
                }
            )

    measured_lines: dict[str, dict[str, Any]] = {}
    for item in candidates:
        line_id = item["lineId"]
        wav_path = item["wavPath"]
        lipsync_doc, timing_entry = extract_wav_lipsync(
            wav_path=wav_path,
            line_id=line_id,
            actor=item["actorId"],
            text=item["text"],
            fps=fps,
            rhubarb_path=rhubarb_path,
        )

        ls_path = lipsync_dir / f"{line_id}.json"
        ls_path.write_text(json.dumps(lipsync_doc, indent=2, ensure_ascii=False), encoding="utf-8")

        try:
            rel_audio = wav_path.relative_to(ep_dir).as_posix()
        except ValueError:
            rel_audio = wav_path.as_posix()
        try:
            rel_ls = ls_path.relative_to(ep_dir).as_posix()
        except ValueError:
            rel_ls = ls_path.as_posix()

        timing_entry["speakerId"] = item["speakerId"]
        timing_entry["audio"] = rel_audio
        timing_entry["lipsyncFile"] = rel_ls
        measured_lines[line_id] = timing_entry

    timing_doc: dict[str, Any] = {
        "episode": ep_dir.name,
        "fps": fps,
        "lineCount": len(measured_lines),
        "lines": measured_lines,
    }
    timing_out = audio_dir / "dialogue_timing.json"
    audio_dir.mkdir(parents=True, exist_ok=True)
    timing_out.write_text(json.dumps(timing_doc, indent=2, ensure_ascii=False), encoding="utf-8")

    return {
        "status": "ok",
        "episode": ep_dir.as_posix(),
        "lineCount": len(measured_lines),
        "timingFile": timing_out.as_posix(),
        "lipsyncDir": lipsync_dir.as_posix(),
        "lines": {
            lid: {
                "durationSec": info["durationSec"],
                "trimStartSec": info["trimStartSec"],
                "trimEndSec": info["trimEndSec"],
                "peakDb": info["peakDb"],
                "rmsDb": info["rmsDb"],
                "visemeSource": info["visemeSource"],
            }
            for lid, info in measured_lines.items()
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Measure WAV durations, peak/RMS, trim points, and 3-layer 30 fps lip-sync (no VoxCPM load)."
    )
    parser.add_argument("--episode", help="Episode directory (e.g. episodes/ep01_bomba04).")
    parser.add_argument("--wav", help="Measure a single WAV file directly.")
    parser.add_argument("--line-id", default="", help="Optional lineId for --wav mode.")
    parser.add_argument("--actor", default="", help="Optional actorId for --wav mode.")
    parser.add_argument("--text", default="", help="Optional dialogue text for phonetic/Rhubarb alignment.")
    parser.add_argument("--fps", type=int, default=30, help="Frame rate for envelopes/visemes (default: 30).")
    parser.add_argument("--rhubarb", default=str(DEFAULT_RHUBARB_PATH), help="Path to rhubarb.exe (optional).")
    parser.add_argument("--catalog", default=str(DEFAULT_CATALOG_PATH), help="Path to voices_catalog.json.")
    parser.add_argument("--no-write", action="store_true", help="Do not write JSON files (single --wav inspection).")
    parser.add_argument("--json", action="store_true", help="Emit JSON summary to stdout.")
    args = parser.parse_args()

    if args.wav:
        wav_path = Path(args.wav).resolve()
        if not wav_path.is_file():
            print(json.dumps({"status": "error", "error": f"WAV not found: {wav_path}"}, ensure_ascii=False), file=sys.stderr)
            sys.exit(2)
        line_id = args.line_id or wav_path.stem
        lipsync_doc, timing_entry = extract_wav_lipsync(
            wav_path=wav_path,
            line_id=line_id,
            actor=args.actor,
            text=args.text,
            fps=args.fps,
            rhubarb_path=args.rhubarb,
        )
        if not args.no_write:
            out_path = wav_path.with_suffix(".lipsync.json")
            out_path.write_text(json.dumps(lipsync_doc, indent=2, ensure_ascii=False), encoding="utf-8")
        result = {
            "status": "ok",
            "wav": wav_path.as_posix(),
            "lineId": line_id,
            "durationSec": lipsync_doc["durationSec"],
            "sampleRate": lipsync_doc["sampleRate"],
            "rmsDb": lipsync_doc["rmsDb"],
            "peakDb": lipsync_doc["peakDb"],
            "trimStartSec": lipsync_doc["trimStartSec"],
            "trimEndSec": lipsync_doc["trimEndSec"],
            "visemeSource": lipsync_doc["visemeSource"],
            "frameCount": len(lipsync_doc["frames"]),
            "sampleFrames": lipsync_doc["frames"][:5],
            "rmsEnvelopeSample": timing_entry["rmsEnvelope30fps"][:5],
        }
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return

    if not args.episode:
        parser.error("Provide --episode <dir> or --wav <file.wav>.")

    ep_dir = Path(args.episode).resolve()
    if not ep_dir.is_dir():
        print(json.dumps({"status": "error", "error": f"Episode directory not found: {ep_dir}"}, ensure_ascii=False), file=sys.stderr)
        sys.exit(2)

    report = measure_episode(
        episode_dir=ep_dir,
        fps=args.fps,
        rhubarb_path=args.rhubarb,
        catalog_path=args.catalog,
    )
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
