#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const ACOUSTICS_FILTERS = {
  close_whisper: "highpass=f=90,lowpass=f=9500,volume=1.05",
  room: "highpass=f=85,aecho=0.8:0.5:22:0.16,volume=1.0",
  behind_door: "highpass=f=120,lowpass=f=820,aecho=0.8:0.5:35:0.22,volume=0.82",
  cabin_muffled: "highpass=f=80,lowpass=f=1200,volume=0.95",
  phone_call: "highpass=f=320,lowpass=f=3100,acompressor=threshold=-18dB:ratio=4,volume=0.92",
  outdoor_far: "highpass=f=140,lowpass=f=4200,aecho=0.8:0.4:55:0.18,volume=0.72",
  bgm_bed: "highpass=f=35,lowpass=f=12000,volume=0.55",
  sfx_raw: "volume=1.0",
};

// ASS colors use &H00BBGGRR format
const SPEAKER_COLORS_ASS = {
  protagonist: { primary: "&H00FFFFFF", secondary: "&H0094A3B8", outline: "&H00000000" },
  npc: { primary: "&H0044E2FF", secondary: "&H00B4C2CC", outline: "&H00000000" },
  phone: { primary: "&H0078F088", secondary: "&H00A3B8A8", outline: "&H00000000" },
  animal: { primary: "&H006688FF", secondary: "&H009999AA", outline: "&H00000000" },
};

function assertSafePath(p, label) {
  if (!p || p.startsWith("-")) {
    throw new Error(`Invalid ${label}: path cannot be empty or start with '-'.`);
  }
  return path.resolve(p);
}

function runFfmpeg(args) {
  const res = spawnSync("ffmpeg", args, { encoding: "utf8", shell: false });
  if (res.status !== 0) {
    throw new Error(`FFmpeg failed: ${(res.stderr || res.stdout || "").trim()}`);
  }
  return res;
}

function convertToMonoPcm16Wav(inputPath, outWavPath) {
  runFfmpeg([
    "-y",
    "-hide_banner",
    "-loglevel", "error",
    "-protocol_whitelist", "file",
    "-i", inputPath,
    "-ar", "44100",
    "-ac", "1",
    "-c:a", "pcm_s16le",
    outWavPath,
  ]);
}

function readWavPcm16Mono(wavPath) {
  const buf = fs.readFileSync(wavPath);
  if (buf.length < 44) throw new Error(`WAV file too small: ${wavPath}`);

  let offset = 12;
  let sampleRate = 44100;
  let numChannels = 1;
  let dataStart = null;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const dataOffset = offset + 8;

    if (chunkId === "fmt ") {
      numChannels = buf.readUInt16LE(dataOffset + 2);
      sampleRate = buf.readUInt32LE(dataOffset + 4);
    } else if (chunkId === "data") {
      dataStart = dataOffset;
      dataSize = Math.min(chunkSize, buf.length - dataOffset);
      break;
    }
    offset = dataOffset + chunkSize + (chunkSize % 2);
  }

  if (dataStart === null) {
    throw new Error(`Could not locate PCM data chunk in ${wavPath}`);
  }

  const bytesPerFrame = numChannels * 2;
  const totalSamples = Math.floor(dataSize / bytesPerFrame);
  const samples = new Float32Array(totalSamples);

  for (let i = 0; i < totalSamples; i++) {
    const base = dataStart + i * bytesPerFrame;
    samples[i] = buf.readInt16LE(base) / 32768;
  }

  return {
    sampleRate,
    durationSec: totalSamples / sampleRate,
    samples,
  };
}

function computeFrameEnvelopes(wavData, fps, noiseFloor = 0.015, gain = 4.4) {
  const { sampleRate, samples } = wavData;
  const samplesPerFrame = sampleRate / fps;
  const frameCount = Math.ceil(samples.length / samplesPerFrame);
  const raw = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const startIdx = Math.floor(f * samplesPerFrame);
    const endIdx = Math.min(samples.length, Math.floor((f + 1) * samplesPerFrame));
    if (endIdx <= startIdx) continue;

    let sumSq = 0;
    for (let s = startIdx; s < endIdx; s++) {
      const v = samples[s];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / (endIdx - startIdx));
    const gated = Math.max(0, rms - noiseFloor);
    raw[f] = Math.min(1, Math.pow(gated * gain, 0.78));
  }

  const smoothed = new Float32Array(frameCount);
  let prev = 0;
  for (let f = 0; f < frameCount; f++) {
    const current = raw[f];
    const alpha = current > prev ? 0.68 : 0.34;
    prev = prev + (current - prev) * alpha;
    smoothed[f] = Math.round(prev * 1000) / 1000;
  }
  return smoothed;
}

function tryWhisperWordTimestamps(wavPath, language = "pt") {
  const pyCode = [
    "import json, sys",
    "from faster_whisper import WhisperModel",
    "model = WhisperModel('small', device='cpu', compute_type='int8')",
    "segments, _ = model.transcribe(sys.argv[1], language=sys.argv[2], word_timestamps=True, vad_filter=False)",
    "words = []",
    "for seg in segments:",
    "  for w in (seg.words or []):",
    "    words.append({'word': w.word.strip(), 'start': round(float(w.start), 3), 'end': round(float(w.end), 3)})",
    "print(json.dumps(words, ensure_ascii=False))",
  ].join("\n");

  for (const bin of ["python", "python3"]) {
    const res = spawnSync(bin, ["-c", pyCode, wavPath, language], {
      encoding: "utf8",
      shell: false,
      timeout: 120000,
    });
    if (res.status === 0 && res.stdout.trim()) {
      try {
        const parsed = JSON.parse(res.stdout.trim());
        if (Array.isArray(parsed) && parsed.length > 0) {
          return { mode: "faster_whisper", words: parsed };
        }
      } catch {
        // ignore and fall through
      }
    }
  }
  return null;
}

function buildProportionalWordTimings(text, durationSec) {
  const tokens = String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [];

  const weights = tokens.map((w) => Math.max(2, w.replace(/[^a-zA-ZÀ-ÿ0-9]/g, "").length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  let cursor = 0;

  return tokens.map((word, idx) => {
    const slice = (weights[idx] / totalWeight) * durationSec;
    const start = cursor;
    const end = idx === tokens.length - 1 ? durationSec : cursor + slice;
    cursor = end;
    return {
      word,
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
    };
  });
}

function formatAssTime(sec) {
  const clamped = Math.max(0, Number(sec) || 0);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const cs = Math.min(99, Math.round((clamped - Math.floor(clamped)) * 100));
  return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function escapeAssText(text) {
  return String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}");
}

function chunkWordsIntoLines(words, maxWordsPerChunk = 5) {
  const chunks = [];
  for (let i = 0; i < words.length; i += maxWordsPerChunk) {
    chunks.push(words.slice(i, i + maxWordsPerChunk));
  }
  return chunks;
}

function generateKaraokeAss(subtitleLines) {
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "ScaledBorderAndShadow: yes",
    "YCbCr Matrix: TV.709",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Protagonist,Arial,62,${SPEAKER_COLORS_ASS.protagonist.primary},${SPEAKER_COLORS_ASS.protagonist.secondary},${SPEAKER_COLORS_ASS.protagonist.outline},&H96000000,-1,0,0,0,100,100,0,0,1,5,2,2,90,170,450,1`,
    `Style: NPC,Arial,64,${SPEAKER_COLORS_ASS.npc.primary},${SPEAKER_COLORS_ASS.npc.secondary},${SPEAKER_COLORS_ASS.npc.outline},&H96000000,-1,0,0,0,100,100,0,0,1,5,2,2,90,170,450,1`,
    `Style: Phone,Arial,62,${SPEAKER_COLORS_ASS.phone.primary},${SPEAKER_COLORS_ASS.phone.secondary},${SPEAKER_COLORS_ASS.phone.outline},&H96000000,-1,0,0,0,100,100,0,0,1,5,2,2,90,170,450,1`,
    `Style: Animal,Arial,56,${SPEAKER_COLORS_ASS.animal.primary},${SPEAKER_COLORS_ASS.animal.secondary},${SPEAKER_COLORS_ASS.animal.outline},&H96000000,-1,-1,0,0,100,100,0,0,1,4,2,2,90,170,450,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const events = [];
  for (const line of subtitleLines) {
    if (line.subtitle === false || !line.words || line.words.length === 0) {
      continue;
    }

    let styleName = "NPC";
    if (line.type === "protagonist") styleName = "Protagonist";
    else if (line.acoustics === "phone_call") styleName = "Phone";
    else if (line.type === "animal") styleName = "Animal";

    const chunks = chunkWordsIntoLines(line.words, 5);
    for (const chunk of chunks) {
      const chunkStartAbs = line.startSec + chunk[0].start;
      const chunkEndAbs = line.startSec + chunk[chunk.length - 1].end;

      const karaokeParts = chunk.map((w) => {
        const durCs = Math.max(5, Math.round((w.end - w.start) * 100));
        return `{\\kf${durCs}}${escapeAssText(w.word)}`;
      });

      const prefix =
        line.speakerLabel && line.type !== "protagonist"
          ? `{\\fs40\\c&H00CBD5E1&}${escapeAssText(line.speakerLabel)}:\\N{\\r}`
          : "";

      events.push(
        `Dialogue: 0,${formatAssTime(chunkStartAbs)},${formatAssTime(chunkEndAbs)},${styleName},${escapeAssText(line.speakerId || "")},0,0,0,,${prefix}${karaokeParts.join(" ")}`
      );
    }
  }

  return [...header, ...events, ""].join("\n");
}

function buildSpatialMix(processedItems, totalDurationSec, outMasterWavPath) {
  if (processedItems.length === 0) {
    runFfmpeg([
      "-y",
      "-hide_banner",
      "-loglevel", "error",
      "-f", "lavfi",
      "-i", `anullsrc=r=48000:cl=stereo:d=${totalDurationSec.toFixed(3)}`,
      "-c:a", "pcm_s16le",
      outMasterWavPath,
    ]);
    return { mixedInputs: 0, loudnessNormalized: false };
  }

  const inputArgs = [
    "-y",
    "-hide_banner",
    "-loglevel", "error",
    "-protocol_whitelist", "file,lavfi",
    "-f", "lavfi",
    "-i", `anullsrc=r=48000:cl=stereo:d=${totalDurationSec.toFixed(3)}`,
  ];

  const filterChains = [];
  const mixInputs = ["[0:a]"];

  processedItems.forEach((item, idx) => {
    const inputIndex = idx + 1;
    if (item.loop) {
      inputArgs.push("-stream_loop", "-1");
    }
    inputArgs.push("-i", item.pcmWavPath);

    const acousticsKey = item.acoustics || (item.type === "protagonist" ? "close_whisper" : "room");
    const fx = ACOUSTICS_FILTERS[acousticsKey] || ACOUSTICS_FILTERS.room;
    const panVal = Math.max(-1, Math.min(1, Number(item.pan || 0)));
    const leftGain = Math.cos(((panVal + 1) * Math.PI) / 4).toFixed(3);
    const rightGain = Math.sin(((panVal + 1) * Math.PI) / 4).toFixed(3);
    const delayMs = Math.max(0, Math.round(item.startSec * 1000));

    const chainParts = ["aresample=48000"];
    const clipDur = Number(item.duration || 0);
    if (clipDur > 0) {
      chainParts.push(`atrim=0:${clipDur.toFixed(3)},asetpts=PTS-STARTPTS`);
    } else if (item.loop) {
      const remDur = Math.max(0.2, totalDurationSec - item.startSec);
      chainParts.push(`atrim=0:${remDur.toFixed(3)},asetpts=PTS-STARTPTS`);
    }
    chainParts.push(fx);
    if (Number.isFinite(Number(item.volume)) && Number(item.volume) !== 1) {
      chainParts.push(`volume=${Number(item.volume).toFixed(3)}`);
    }
    const fadeIn = Number(item.fadeIn || 0);
    if (fadeIn > 0) {
      chainParts.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
    }
    const fadeOut = Number(item.fadeOut || 0);
    if (fadeOut > 0) {
      const effDur = clipDur > 0 ? clipDur : Math.max(fadeOut, totalDurationSec - item.startSec);
      const fadeStart = Math.max(0, effDur - fadeOut);
      chainParts.push(`afade=t=out:st=${fadeStart.toFixed(3)}:d=${fadeOut.toFixed(3)}`);
    }
    chainParts.push(`pan=stereo|c0=${leftGain}*c0|c1=${rightGain}*c0`);
    chainParts.push(`adelay=${delayMs}|${delayMs}`);

    filterChains.push(`[${inputIndex}:a]${chainParts.join(",")}[s${inputIndex}]`);
    mixInputs.push(`[s${inputIndex}]`);
  });

  const filterGraph = [
    ...filterChains,
    `${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[aout]`,
  ].join(";");

  runFfmpeg([
    ...inputArgs,
    "-filter_complex", filterGraph,
    "-map", "[aout]",
    "-ar", "48000",
    "-ac", "2",
    "-c:a", "pcm_s16le",
    outMasterWavPath,
  ]);

  return { mixedInputs: processedItems.length, loudnessNormalized: true, targetLufs: -14 };
}

function main() {
  const { values } = parseArgs({
    options: {
      episode: { type: "string" },
      fps: { type: "string", default: "30" },
      "skip-whisper": { type: "boolean", default: false },
      json: { type: "boolean", default: true },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help || !values.episode) {
    console.error(
      "Usage: node scripts/audio-pipeline.mjs --episode <episodes/ep00_teste> [--fps 30] [--skip-whisper] [--json]"
    );
    process.exit(values.help ? 0 : 2);
  }

  const episodeDir = assertSafePath(values.episode, "episode directory");
  const dialoguePath = path.join(episodeDir, "dialogue.json");
  const storyboardPath = path.join(episodeDir, "storyboard.json");
  const outDir = path.join(episodeDir, "out");
  const tmpWavDir = path.join(outDir, "tmp_wav");
  fs.mkdirSync(tmpWavDir, { recursive: true });

  const storyboard = fs.existsSync(storyboardPath)
    ? JSON.parse(fs.readFileSync(storyboardPath, "utf8"))
    : {};
  const dialogueDoc = fs.existsSync(dialoguePath)
    ? JSON.parse(fs.readFileSync(dialoguePath, "utf8"))
    : { lines: [] };

  const fps = Number(storyboard.fps || values.fps || 30);
  const language = dialogueDoc.language || "pt";
  let totalDuration = Number(storyboard.duration || dialogueDoc.duration || 42);

  const lines = Array.isArray(dialogueDoc.lines) ? dialogueDoc.lines : [];
  const sfxItems = Array.isArray(dialogueDoc.sfx) ? dialogueDoc.sfx : [];

  const missingFiles = [];
  const processedLines = [];
  const whisperModes = new Set();

  for (const line of lines) {
    const startSec = Number(line.start || 0);
    const srcAudioAbs = line.audio ? path.resolve(episodeDir, line.audio) : null;
    const hasAudioFile = Boolean(srcAudioAbs && fs.existsSync(srcAudioAbs));

    if (!hasAudioFile) {
      missingFiles.push(line.audio || `(missing audio path for ${line.id})`);
      const estDur = Number(line.estimatedDuration || Math.max(1.2, (line.text || "").split(/\s+/).length * 0.36));
      if (startSec + estDur > totalDuration) totalDuration = startSec + estDur;
      const fallbackWords = buildProportionalWordTimings(line.text || "", estDur);
      whisperModes.add("text_only_preview");
      processedLines.push({
        ...line,
        hasAudioFile: false,
        startSec,
        durationSec: estDur,
        endSec: startSec + estDur,
        wavData: null,
        pcmWavPath: null,
        words: fallbackWords,
      });
      continue;
    }

    const pcmWavPath = path.join(tmpWavDir, `${line.id || "line"}_pcm16.wav`);
    convertToMonoPcm16Wav(srcAudioAbs, pcmWavPath);
    const wavData = readWavPcm16Mono(pcmWavPath);
    const endSec = startSec + wavData.durationSec;
    if (endSec > totalDuration) totalDuration = endSec;

    let words = null;
    if (!values["skip-whisper"] && line.subtitle !== false && line.type !== "animal") {
      const whisperRes = tryWhisperWordTimestamps(pcmWavPath, language);
      if (whisperRes) {
        words = whisperRes.words;
        whisperModes.add(whisperRes.mode);
      }
    }
    if (!words) {
      words = buildProportionalWordTimings(line.text || "", wavData.durationSec);
      whisperModes.add("fallback_proportional");
    }

    processedLines.push({
      ...line,
      hasAudioFile: true,
      startSec,
      durationSec: wavData.durationSec,
      endSec,
      wavData,
      pcmWavPath,
      words,
    });
  }

  // Optional SFX stems
  const processedSfx = [];
  for (const sfx of sfxItems) {
    const srcAbs = sfx.audio ? path.resolve(episodeDir, sfx.audio) : null;
    if (!srcAbs || !fs.existsSync(srcAbs)) {
      missingFiles.push(sfx.audio || `(missing sfx path for ${sfx.id})`);
      continue;
    }
    const pcmWavPath = path.join(tmpWavDir, `sfx_${sfx.id || "fx"}_pcm16.wav`);
    convertToMonoPcm16Wav(srcAbs, pcmWavPath);
    processedSfx.push({
      ...sfx,
      type: "sfx",
      acoustics: sfx.acoustics || "sfx_raw",
      startSec: Number(sfx.start || 0),
      pcmWavPath,
    });
  }

  // Build deterministic per-frame lip-sync JSON
  const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));
  const actors = {};

  for (const item of processedLines) {
    if (!item.speakerId || item.type === "protagonist") continue;
    if (!actors[item.speakerId]) {
      actors[item.speakerId] = {
        mouthOpen: new Array(totalFrames).fill(0),
        speaking: new Array(totalFrames).fill(false),
      };
    }

    const startFrame = Math.max(0, Math.round(item.startSec * fps));
    if (item.wavData) {
      const env = computeFrameEnvelopes(item.wavData, fps);
      for (let i = 0; i < env.length; i++) {
        const f = startFrame + i;
        if (f >= totalFrames) break;
        if (env[i] > actors[item.speakerId].mouthOpen[f]) {
          actors[item.speakerId].mouthOpen[f] = env[i];
        }
        if (env[i] >= 0.08) {
          actors[item.speakerId].speaking[f] = true;
        }
      }
    } else {
      // Synthetic deterministic mouth cadence for audio-less preview tests
      const durFrames = Math.round(item.durationSec * fps);
      for (let i = 0; i < durFrames; i++) {
        const f = startFrame + i;
        if (f >= totalFrames) break;
        const val = Math.round((0.35 + 0.35 * Math.abs(Math.sin(i * 0.45))) * 1000) / 1000;
        actors[item.speakerId].mouthOpen[f] = Math.max(actors[item.speakerId].mouthOpen[f], val);
        actors[item.speakerId].speaking[f] = true;
      }
    }
  }

  const lipsyncPath = path.join(episodeDir, "lipsync.json");
  fs.writeFileSync(
    lipsyncPath,
    JSON.stringify(
      {
        fps,
        durationSec: Math.round(totalDuration * 1000) / 1000,
        totalFrames,
        actors,
      },
      null,
      2
    ),
    "utf8"
  );

  // Build karaoke .ass subtitles
  const assContent = generateKaraokeAss(processedLines);
  const assPath = path.join(outDir, "subtitles_karaoke.ass");
  fs.writeFileSync(assPath, assContent, "utf8");

  // Build spatial -14 LUFS master WAV
  const mixableItems = [
    ...processedLines.filter((l) => l.hasAudioFile),
    ...processedSfx,
  ];
  const masterWavPath = path.join(outDir, "audio_master.wav");
  const mixReport = buildSpatialMix(mixableItems, totalDuration, masterWavPath);

  console.log(
    JSON.stringify(
      {
        status: missingFiles.length > 0 ? "ok_with_missing_audio" : "ok",
        episode: episodeDir,
        fps,
        totalFrames,
        durationSec: Math.round(totalDuration * 1000) / 1000,
        lipsyncOut: lipsyncPath,
        subtitlesOut: assPath,
        audioMasterOut: masterWavPath,
        whisperModesUsed: [...whisperModes],
        mixReport,
        missingAudioFiles: missingFiles,
      },
      null,
      2
    )
  );
}

main();