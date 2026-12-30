#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

function assertSafePath(targetPath, label) {
  if (!targetPath || targetPath.startsWith("-")) {
    throw new Error(`Invalid ${label}: path cannot be empty or start with '-'.`);
  }
  return path.resolve(targetPath);
}

function readWavPcm16Mono(wavPath) {
  const buf = fs.readFileSync(wavPath);
  if (buf.length < 44) {
    throw new Error(`WAV file too small: ${wavPath}`);
  }

  const riff = buf.toString("ascii", 0, 4);
  const wave = buf.toString("ascii", 8, 12);
  if (riff !== "RIFF" || wave !== "WAVE") {
    throw new Error(`Unsupported audio format (expected RIFF/WAVE PCM 16-bit): ${wavPath}`);
  }

  let offset = 12;
  let audioFormat = null;
  let numChannels = null;
  let sampleRate = null;
  let bitsPerSample = null;
  let dataStart = null;
  let dataSize = null;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const chunkDataOffset = offset + 8;

    if (chunkId === "fmt ") {
      audioFormat = buf.readUInt16LE(chunkDataOffset);
      numChannels = buf.readUInt16LE(chunkDataOffset + 2);
      sampleRate = buf.readUInt32LE(chunkDataOffset + 4);
      bitsPerSample = buf.readUInt16LE(chunkDataOffset + 14);
    } else if (chunkId === "data") {
      dataStart = chunkDataOffset;
      dataSize = Math.min(chunkSize, buf.length - chunkDataOffset);
      break;
    }

    offset = chunkDataOffset + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || dataStart === null) {
    throw new Error(
      `Expected uncompressed 16-bit PCM WAV in ${wavPath} (got format=${audioFormat}, bits=${bitsPerSample}). Convert with: ffmpeg -i input.mp3 -ar 44100 -ac 1 -c:a pcm_s16le output.wav`
    );
  }

  const bytesPerSampleFrame = numChannels * 2;
  const totalSamples = Math.floor(dataSize / bytesPerSampleFrame);
  const samples = new Float32Array(totalSamples);

  for (let i = 0; i < totalSamples; i++) {
    const base = dataStart + i * bytesPerSampleFrame;
    let sum = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      sum += buf.readInt16LE(base + ch * 2) / 32768;
    }
    samples[i] = sum / numChannels;
  }

  return {
    sampleRate,
    durationSec: totalSamples / sampleRate,
    samples,
  };
}

function computeFrameEnvelopes(wavData, fps, noiseFloor = 0.015, gain = 4.2) {
  const { sampleRate, samples } = wavData;
  const samplesPerFrame = sampleRate / fps;
  const frameCount = Math.ceil(samples.length / samplesPerFrame);
  const raw = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const startIdx = Math.floor(f * samplesPerFrame);
    const endIdx = Math.min(samples.length, Math.floor((f + 1) * samplesPerFrame));
    if (endIdx <= startIdx) {
      raw[f] = 0;
      continue;
    }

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
    const alpha = current > prev ? 0.65 : 0.35;
    prev = prev + (current - prev) * alpha;
    smoothed[f] = Math.round(prev * 1000) / 1000;
  }

  return smoothed;
}

function main() {
  const { values } = parseArgs({
    options: {
      dialogue: { type: "string" },
      out: { type: "string" },
      fps: { type: "string", default: "24" },
      duration: { type: "string" },
      "noise-floor": { type: "string", default: "0.015" },
      gain: { type: "string", default: "4.2" },
      json: { type: "boolean", default: true },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help || !values.dialogue || !values.out) {
    console.error(
      "Usage: node scripts/audio-to-lipsync.mjs --dialogue <dialogue.json> --out <lipsync.json> [--fps 24] [--duration <sec>] [--noise-floor 0.015] [--gain 4.2] [--json]"
    );
    process.exit(values.help ? 0 : 2);
  }

  const dialoguePath = assertSafePath(values.dialogue, "dialogue path");
  const outPath = assertSafePath(values.out, "output path");
  const fps = Number(values.fps);
  const noiseFloor = Number(values["noise-floor"]);
  const gain = Number(values.gain);

  if (!Number.isFinite(fps) || fps <= 0) {
    throw new Error(`Invalid fps: ${values.fps}`);
  }

  const dialogueDir = path.dirname(dialoguePath);
  const dialogueDoc = JSON.parse(fs.readFileSync(dialoguePath, "utf8"));
  const lines = Array.isArray(dialogueDoc.lines) ? dialogueDoc.lines : [];

  let inferredDuration = Number(values.duration || dialogueDoc.duration || 0);
  const parsedLines = lines.map((line) => {
    const audioPath = path.resolve(dialogueDir, line.audio);
    const wavData = readWavPcm16Mono(audioPath);
    const startSec = Number(line.start || 0);
    const endSec = startSec + wavData.durationSec;
    if (endSec > inferredDuration) {
      inferredDuration = endSec;
    }
    return {
      ...line,
      audioPath,
      wavData,
      startSec,
      endSec,
    };
  });

  const totalFrames = Math.max(1, Math.ceil(inferredDuration * fps));
  const actors = {};
  const subtitleCues = [];

  for (const item of parsedLines) {
    subtitleCues.push({
      id: item.id,
      speakerId: item.speakerId,
      speakerLabel: item.speakerLabel || null,
      type: item.type || "npc",
      startSec: Math.round(item.startSec * 1000) / 1000,
      endSec: Math.round(item.endSec * 1000) / 1000,
      text: item.text || "",
      acoustics: item.acoustics || "room",
      pan: Number(item.pan || 0),
    });

    if (item.type === "narrator" || !item.speakerId) {
      continue;
    }

    if (!actors[item.speakerId]) {
      actors[item.speakerId] = {
        mouthOpen: new Array(totalFrames).fill(0),
        speaking: new Array(totalFrames).fill(false),
      };
    }

    const envelopes = computeFrameEnvelopes(item.wavData, fps, noiseFloor, gain);
    const startFrame = Math.max(0, Math.round(item.startSec * fps));

    for (let i = 0; i < envelopes.length; i++) {
      const targetFrame = startFrame + i;
      if (targetFrame >= totalFrames) break;

      const value = envelopes[i];
      if (value > actors[item.speakerId].mouthOpen[targetFrame]) {
        actors[item.speakerId].mouthOpen[targetFrame] = value;
      }
      if (value >= 0.08) {
        actors[item.speakerId].speaking[targetFrame] = true;
      }
    }
  }

  const outputPayload = {
    fps,
    durationSec: Math.round(inferredDuration * 1000) / 1000,
    totalFrames,
    actors,
    subtitles: subtitleCues,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(outputPayload, null, 2), "utf8");

  console.log(
    JSON.stringify(
      {
        status: "ok",
        out: outPath,
        fps,
        totalFrames,
        actorCount: Object.keys(actors).length,
        lineCount: parsedLines.length,
      },
      null,
      2
    )
  );
}

main();