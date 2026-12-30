#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

function assertSafePath(p, label) {
  if (!p || p.startsWith("-")) {
    throw new Error(`Invalid ${label}: path cannot be empty or start with '-'.`);
  }
  return path.resolve(p);
}

function escapeFfmpegFilterPath(relPath) {
  return relPath
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'");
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

function wrapAssLines(text, maxChars = 36) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { text: "", lineCount: 0 };

  const lines = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  return {
    text: lines.map((l) => escapeAssText(l)).join("\\N"),
    lineCount: lines.length,
  };
}

function hasValidTimeWindow(item) {
  return (
    item &&
    typeof item === "object" &&
    Number.isFinite(Number(item.start)) &&
    Number.isFinite(Number(item.end)) &&
    Number(item.end) > Number(item.start)
  );
}

function hasActiveOverlays(overlays) {
  if (!overlays || typeof overlays !== "object") return false;

  const titleCards = Array.isArray(overlays.titleCard)
    ? overlays.titleCard
    : overlays.titleCard
      ? [overlays.titleCard]
      : [];
  if (titleCards.some((tc) => hasValidTimeWindow(tc) && (tc.line1 || tc.line2))) {
    return true;
  }

  if (
    Array.isArray(overlays.thoughts) &&
    overlays.thoughts.some((th) => hasValidTimeWindow(th) && Boolean(th.text))
  ) {
    return true;
  }

  const c = overlays.choiceAB;
  if (hasValidTimeWindow(c) && (c.prompt || c.optionA || c.optionB || c.cta)) {
    return true;
  }

  return false;
}

function generateF2fOverlaysAss(overlays) {
  // PlayRes 1080x1920 respecting Shorts Safe Zones:
  // Top >= 12% (y >= 230), Bottom <= 78% (y <= 1498), Right margin >= 15% (MarginR >= 162)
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
    "Style: F2FTitle,Arial,54,&H00FCFAF8,&H00FCFAF8,&H00100B08,&H96100B08,-1,0,0,0,100,100,4,0,1,3,2,7,108,175,285,1",
    "Style: F2FThought,Arial,42,&H00F7F2ED,&H00F7F2ED,&H48120C08,&H48120C08,0,-1,0,0,100,100,0,0,3,18,0,2,80,175,620,1",
    "Style: F2FChoicePrompt,Arial,46,&H00FCFAF8,&H00FCFAF8,&H00100B08,&H80100B08,-1,0,0,0,100,100,3,0,1,2,1,8,80,175,490,1",
    "Style: F2FChoiceOpt,Arial,38,&H00F9F5F1,&H00F9F5F1,&H00100B08,&H80100B08,-1,0,0,0,100,100,0,0,1,2,1,7,132,195,560,1",
    "Style: F2FChoiceCTA,Arial,34,&H0024BFFB,&H0024BFFB,&H00100B08,&H80100B08,-1,0,0,0,100,100,4,0,1,2,1,8,80,175,760,1",
    "Style: F2FVector,Arial,10,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const events = [];

  // 1. Title Card(s) — upper third discreet timestamp + location
  const titleCards = Array.isArray(overlays.titleCard)
    ? overlays.titleCard
    : overlays.titleCard
      ? [overlays.titleCard]
      : [];

  for (const tc of titleCards) {
    if (!hasValidTimeWindow(tc) || (!tc.line1 && !tc.line2)) continue;
    const startStr = formatAssTime(tc.start);
    const endStr = formatAssTime(tc.end);
    const line1 = tc.line1 ? escapeAssText(String(tc.line1).toUpperCase()) : "";
    const line2 = tc.line2 ? escapeAssText(String(tc.line2).toUpperCase()) : "";
    const barH = line1 && line2 ? 104 : 56;

    // Subtle vertical accent bar on left
    events.push(
      `Dialogue: 0,${startStr},${endStr},F2FVector,TitleBar,0,0,0,,{\\an7\\pos(86,286)\\fad(250,250)\\p1\\bord0\\shad0\\1c&H00E1D5CB&\\1a&H2E&}m 0 0 l 6 0 l 6 ${barH} l 0 ${barH}{\\p0}`
    );

    const textParts = [];
    if (line1) textParts.push(line1);
    if (line2) textParts.push(`{\\fs34\\b0\\fsp3\\c&H00E1D5CB&}${line2}`);

    events.push(
      `Dialogue: 1,${startStr},${endStr},F2FTitle,TitleCard,0,0,0,,{\\an7\\pos(108,284)\\fad(250,250)}${textParts.join("\\N")}`
    );
  }

  // 2. Thoughts[] — discreet translucent box above karaoke subtitles
  if (Array.isArray(overlays.thoughts)) {
    for (const th of overlays.thoughts) {
      if (!hasValidTimeWindow(th) || !th.text) continue;
      const startStr = formatAssTime(th.start);
      const endStr = formatAssTime(th.end);
      const wrapped = wrapAssLines(th.text, 36);
      if (!wrapped.text) continue;

      events.push(
        `Dialogue: 1,${startStr},${endStr},F2FThought,Thought,0,0,0,,{\\fad(250,250)}${wrapped.text}`
      );
    }
  }

  // 3. Choice A/B Card + single CTA in center-high safe zone
  const choice = overlays.choiceAB;
  if (
    hasValidTimeWindow(choice) &&
    (choice.prompt || choice.optionA || choice.optionB || choice.cta)
  ) {
    const startStr = formatAssTime(choice.start);
    const endStr = formatAssTime(choice.end);

    const cardLeft = 80;
    const cardW = 825; // 80..905 => MarginR = 175 (>= 15% safe zone)
    const cardCx = Math.round(cardLeft + cardW / 2);
    const cardTop = 460; // 24% from top (>= 12% safe zone)

    const optLeft = cardLeft + 26;
    const optW = cardW - 52;
    const optTextX = optLeft + 24;

    const optA = wrapAssLines(choice.optionA || "", 34);
    const optB = wrapAssLines(choice.optionB || "", 34);

    let cursorY = cardTop + 34;
    const promptY = cursorY;
    if (choice.prompt) cursorY += 74;

    const optAY = cursorY;
    const optAH = optA.lineCount > 0 ? optA.lineCount * 46 + 34 : 0;
    if (optAH > 0) cursorY += optAH + 20;

    const optBY = cursorY;
    const optBH = optB.lineCount > 0 ? optB.lineCount * 46 + 34 : 0;
    if (optBH > 0) cursorY += optBH + 26;

    const ctaY = cursorY;
    if (choice.cta) cursorY += 54;

    const cardH = Math.max(120, cursorY - cardTop + 16);

    // Layer 0: Translucent dark card container
    events.push(
      `Dialogue: 0,${startStr},${endStr},F2FVector,ChoiceBg,0,0,0,,{\\an7\\pos(${cardLeft},${cardTop})\\fad(250,250)\\p1\\bord2\\shad0\\3c&H008B7464&\\3a&H80&\\1c&H00110B08&\\1a&H28&}m 0 0 l ${cardW} 0 l ${cardW} ${cardH} l 0 ${cardH}{\\p0}`
    );

    // Layer 1 & 2: Prompt
    if (choice.prompt) {
      events.push(
        `Dialogue: 2,${startStr},${endStr},F2FChoicePrompt,ChoicePrompt,0,0,0,,{\\an8\\pos(${cardCx},${promptY})\\fad(250,250)}${escapeAssText(String(choice.prompt).toUpperCase())}`
      );
    }

    // Option A pill + accent + text
    if (optAH > 0) {
      events.push(
        `Dialogue: 1,${startStr},${endStr},F2FVector,ChoiceABg,0,0,0,,{\\an7\\pos(${optLeft},${optAY})\\fad(250,250)\\p1\\bord1\\shad0\\3c&H008B7464&\\3a&HA0&\\1c&H002A170F&\\1a&H24&}m 0 0 l ${optW} 0 l ${optW} ${optAH} l 0 ${optAH}{\\p0}`
      );
      events.push(
        `Dialogue: 1,${startStr},${endStr},F2FVector,ChoiceABar,0,0,0,,{\\an7\\pos(${optLeft},${optAY})\\fad(250,250)\\p1\\bord0\\shad0\\1c&H00F8BD38&\\1a&H00&}m 0 0 l 8 0 l 8 ${optAH} l 0 ${optAH}{\\p0}`
      );
      events.push(
        `Dialogue: 2,${startStr},${endStr},F2FChoiceOpt,ChoiceA,0,0,0,,{\\an7\\pos(${optTextX},${optAY + 16})\\fad(250,250)}${optA.text}`
      );
    }

    // Option B pill + accent + text
    if (optBH > 0) {
      events.push(
        `Dialogue: 1,${startStr},${endStr},F2FVector,ChoiceBBg,0,0,0,,{\\an7\\pos(${optLeft},${optBY})\\fad(250,250)\\p1\\bord1\\shad0\\3c&H008B7464&\\3a&HA0&\\1c&H002A170F&\\1a&H24&}m 0 0 l ${optW} 0 l ${optW} ${optBH} l 0 ${optBH}{\\p0}`
      );
      events.push(
        `Dialogue: 1,${startStr},${endStr},F2FVector,ChoiceBBar,0,0,0,,{\\an7\\pos(${optLeft},${optBY})\\fad(250,250)\\p1\\bord0\\shad0\\1c&H007171F8&\\1a&H00&}m 0 0 l 8 0 l 8 ${optBH} l 0 ${optBH}{\\p0}`
      );
      events.push(
        `Dialogue: 2,${startStr},${endStr},F2FChoiceOpt,ChoiceB,0,0,0,,{\\an7\\pos(${optTextX},${optBY + 16})\\fad(250,250)}${optB.text}`
      );
    }

    // Single CTA footer
    if (choice.cta) {
      events.push(
        `Dialogue: 2,${startStr},${endStr},F2FChoiceCTA,ChoiceCTA,0,0,0,,{\\an8\\pos(${cardCx},${ctaY})\\fad(250,250)}${escapeAssText(String(choice.cta).toUpperCase())}`
      );
    }
  }

  return [...header, ...events, ""].join("\n");
}

function main() {
  const { values } = parseArgs({
    options: {
      episode: { type: "string" },
      "no-subtitles": { type: "boolean", default: false },
      "no-overlays": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      json: { type: "boolean", default: true },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help || !values.episode) {
    console.error(
      "Usage: node scripts/assemble.mjs --episode <episodes/ep00_teste> [--no-subtitles] [--no-overlays] [--dry-run] [--json]"
    );
    process.exit(values.help ? 0 : 2);
  }

  const projectRoot = process.cwd();
  const episodeDir = assertSafePath(values.episode, "episode directory");
  const storyboardPath = path.join(episodeDir, "storyboard.json");

  if (!fs.existsSync(storyboardPath)) {
    throw new Error(`storyboard.json not found at ${storyboardPath}`);
  }

  const storyboard = JSON.parse(fs.readFileSync(storyboardPath, "utf8"));

  const outDir = path.join(episodeDir, "out");
  const segmentsDir = path.join(outDir, "segments");
  const allSegments =
    Array.isArray(storyboard.segments) && storyboard.segments.length > 0
      ? storyboard.segments
      : [{ id: "seg_01" }];

  const segmentPaths = allSegments.map((s) => path.join(segmentsDir, `${s.id}.mp4`));
  const missingSegments = segmentPaths.filter((p) => !fs.existsSync(p));
  if (missingSegments.length > 0 && !values["dry-run"]) {
    throw new Error(
      `Missing rendered segment file(s): ${missingSegments.join(", ")}. Run scripts/render-segment.mjs first.`
    );
  }

  const concatListPath = path.join(outDir, "segments_concat.txt");
  const concatLines = segmentPaths.map((p) => {
    const normalized = p.replace(/\\/g, "/").replace(/'/g, "'\\''");
    return `file '${normalized}'`;
  });

  const audioMasterPath = path.join(outDir, "audio_master.wav");
  const hasAudio = fs.existsSync(audioMasterPath);

  const assAbsPath = path.join(outDir, "subtitles_karaoke.ass");
  const hasAss = !values["no-subtitles"] && fs.existsSync(assAbsPath);
  const assRelPath = path.relative(projectRoot, assAbsPath).replace(/\\/g, "/");

  const overlaysAssAbsPath = path.join(outDir, "overlays_f2f.ass");
  const hasOverlays = !values["no-overlays"] && hasActiveOverlays(storyboard.overlays);
  const overlaysAssRelPath = path
    .relative(projectRoot, overlaysAssAbsPath)
    .replace(/\\/g, "/");

  const finalOutPath = path.join(outDir, "final.mp4");

  const ffmpegArgs = [
    "-y",
    "-hide_banner",
    "-loglevel", "error",
    "-protocol_whitelist", "file,pipe,fd",
    "-f", "concat",
    "-safe", "0",
    "-i", concatListPath,
  ];

  if (hasAudio) {
    ffmpegArgs.push("-i", audioMasterPath);
  }

  const vfChain = [];
  if (hasAss) {
    vfChain.push(`ass='${escapeFfmpegFilterPath(assRelPath)}'`);
  }
  if (hasOverlays) {
    vfChain.push(`ass='${escapeFfmpegFilterPath(overlaysAssRelPath)}'`);
  }
  vfChain.push(
    "setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709:range=tv"
  );

  ffmpegArgs.push(
    "-vf", vfChain.join(","),
    "-c:v", "libx264",
    "-preset", "medium",
    "-crf", "18",
    "-pix_fmt", "yuv420p",
    "-color_range", "tv",
    "-colorspace", "bt709",
    "-color_primaries", "bt709",
    "-color_trc", "iec61966-2-1",
    "-movflags", "+faststart"
  );

  if (hasAudio) {
    ffmpegArgs.push(
      "-map", "0:v:0",
      "-map", "1:a:0",
      "-c:a", "aac",
      "-b:a", "192k",
      "-shortest"
    );
  }

  ffmpegArgs.push(finalOutPath);

  if (values["dry-run"]) {
    console.log(
      JSON.stringify(
        {
          status: "planned",
          segments: segmentPaths,
          hasAudio,
          hasSubtitles: hasAss,
          hasOverlays,
          overlaysAssPath: hasOverlays ? overlaysAssAbsPath : null,
          out: finalOutPath,
          ffmpegCommand: ["ffmpeg", ...ffmpegArgs],
        },
        null,
        2
      )
    );
    return;
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(concatListPath, concatLines.join("\n") + "\n", "utf8");
  if (hasOverlays) {
    const overlaysAssContent = generateF2fOverlaysAss(storyboard.overlays);
    fs.writeFileSync(overlaysAssAbsPath, overlaysAssContent, "utf8");
  }

  const t0 = Date.now();
  const res = spawnSync("ffmpeg", ffmpegArgs, {
    cwd: projectRoot,
    encoding: "utf8",
    shell: false,
  });

  if (res.status !== 0) {
    throw new Error(
      `FFmpeg assemble failed (code ${res.status}): ${(res.stderr || res.stdout || "").trim()}`
    );
  }

  console.log(
    JSON.stringify(
      {
        status: "ok",
        out: finalOutPath,
        segmentsCount: segmentPaths.length,
        hasAudio,
        hasSubtitles: hasAss,
        hasOverlays,
        overlaysAssPath: hasOverlays ? overlaysAssAbsPath : null,
        elapsedMs: Date.now() - t0,
      },
      null,
      2
    )
  );
}

try {
  main();
} catch (err) {
  console.error(JSON.stringify({ status: "error", message: err.message }));
  process.exit(1);
}