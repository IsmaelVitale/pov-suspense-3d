#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { startProjectStaticServer } from "./preview-server.mjs";

function assertSafePath(p, label) {
  if (!p || p.startsWith("-")) {
    throw new Error(`Invalid ${label}: path cannot be empty or start with '-'.`);
  }
  return path.resolve(p);
}

function hasZscaleFilter() {
  const res = spawnSync("ffmpeg", ["-hide_banner", "-filters"], {
    encoding: "utf8",
    shell: false,
  });
  return res.status === 0 && /\bzscale\b/.test(res.stdout);
}

function buildChromiumLaunchOptions({ forceWebGL, swiftshader }) {
  if (swiftshader) {
    return {
      headless: true,
      channel: "chromium",
      args: forceWebGL
        ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        : [
            "--enable-unsafe-webgpu",
            "--enable-unsafe-swiftshader",
            "--use-webgpu-adapter=swiftshader",
          ],
    };
  }

  const args = ["--ignore-gpu-blocklist", "--enable-gpu-rasterization"];
  if (process.platform === "win32") {
    args.push("--use-gl=angle", "--use-angle=d3d11");
  }
  if (!forceWebGL) {
    args.push("--enable-unsafe-webgpu");
  }

  return {
    headless: true,
    channel: "chromium",
    args,
  };
}

function buildSegmentFfmpegArgs({ fps, outPath, useZscale, captureFormat }) {
  const isJpeg = captureFormat === "jpeg";
  const inputCodec = isJpeg ? "mjpeg" : "png";

  let vf;
  if (isJpeg) {
    // MJPEG decodes to 8-bit yuvj420p (BT.601 full-range).
    // Use libswscale here to avoid FFmpeg's yuvj420p + zscale filter negotiation failure.
    vf =
      "scale=in_color_matrix=bt601:in_range=full:out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709:range=tv";
  } else {
    vf = useZscale
      ? "zscale=matrix=709:range=limited:filter=lanczos:dither=random,format=yuv420p,setparams=color_primaries=bt709:color_trc=iec61966-2-1"
      : "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709:range=tv";
  }

  return [
    "-y",
    "-hide_banner",
    "-loglevel", "error",
    "-protocol_whitelist", "file,pipe,fd",
    "-f", "image2pipe",
    "-framerate", String(fps),
    "-vcodec", inputCodec,
    "-i", "-",
    "-vf", vf,
    "-c:v", "libx264",
    "-preset", "fast",
    "-crf", "12",
    "-g", String(fps),
    "-pix_fmt", "yuv420p",
    "-color_range", "tv",
    "-colorspace", "bt709",
    "-color_primaries", "bt709",
    "-color_trc", "iec61966-2-1",
    outPath,
  ];
}

function waitForDrainOrExit(ffmpeg) {
  return new Promise((resolve) => {
    const onDone = () => {
      ffmpeg.stdin.off("drain", onDone);
      ffmpeg.stdin.off("error", onDone);
      ffmpeg.off("close", onDone);
      resolve();
    };
    ffmpeg.stdin.once("drain", onDone);
    ffmpeg.stdin.once("error", onDone);
    ffmpeg.once("close", onDone);
  });
}

function hashFileList(projectRoot, relPaths) {
  const hash = crypto.createHash("sha256");
  for (const rel of relPaths.sort()) {
    const abs = path.resolve(projectRoot, rel);
    hash.update(rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      hash.update(fs.readFileSync(abs));
    } else {
      hash.update("MISSING");
    }
  }
  return hash.digest("hex");
}

function computeEngineCodeHash(projectRoot) {
  const files = ["lab/preview.html", "assets/catalog.json"];
  const engineDir = path.join(projectRoot, "engine");
  if (fs.existsSync(engineDir)) {
    for (const entry of fs.readdirSync(engineDir, { withFileTypes: true })) {
      if (entry.isFile() && (entry.name.endsWith(".mjs") || entry.name.endsWith(".js"))) {
        files.push(`engine/${entry.name}`);
      }
    }
  }
  return hashFileList(projectRoot, files);
}

function collectReferencedAssetStats(projectRoot, catalog, storyboard) {
  const assetFiles = new Set();

  const setEntry = catalog?.sets?.[storyboard.set];
  if (setEntry?.file) assetFiles.add(setEntry.file);

  for (const v of storyboard.vehicles || []) {
    const vEntry = catalog?.vehicles?.[v.asset];
    if (vEntry?.file) assetFiles.add(vEntry.file);
  }

  for (const actor of storyboard.actors || []) {
    const cEntry = catalog?.characters?.[actor.asset];
    if (cEntry?.file) assetFiles.add(cEntry.file);
    if (cEntry?.clips) {
      for (const clipPath of Object.values(cEntry.clips)) {
        if (clipPath) assetFiles.add(clipPath);
      }
    }
  }

  if (catalog?.props) {
    for (const propEntry of Object.values(catalog.props)) {
      if (propEntry?.file) assetFiles.add(propEntry.file);
    }
  }

  const stats = {};
  for (const rel of [...assetFiles].sort()) {
    const abs = path.resolve(projectRoot, rel);
    if (fs.existsSync(abs)) {
      const st = fs.statSync(abs);
      stats[rel] = { exists: true, size: st.size, mtimeMs: Math.round(st.mtimeMs) };
    } else {
      stats[rel] = { exists: false };
    }
  }
  return stats;
}

function sliceKeyframesForWindow(keyframes, startSec, endSec, { includeAllBefore = false } = {}) {
  if (!Array.isArray(keyframes) || keyframes.length === 0) return [];
  const sorted = [...keyframes].sort((a, b) => (a.t ?? 0) - (b.t ?? 0));

  let firstIdx = 0;
  if (!includeAllBefore) {
    for (let i = 0; i < sorted.length; i++) {
      if ((sorted[i].t ?? 0) <= startSec) {
        firstIdx = i;
      } else {
        break;
      }
    }
  }

  let lastIdx = sorted.length - 1;
  for (let i = 0; i < sorted.length; i++) {
    if ((sorted[i].t ?? 0) >= endSec) {
      lastIdx = i;
      break;
    }
  }

  return sorted.slice(firstIdx, lastIdx + 1);
}

function sliceLipsyncForSegment(lipsync, startFrame, endFrame) {
  if (!lipsync?.actors) return null;
  const sliced = { fps: lipsync.fps || 30, actors: {} };
  for (const [actorId, data] of Object.entries(lipsync.actors)) {
    sliced.actors[actorId] = {
      mouthOpen: Array.isArray(data.mouthOpen)
        ? data.mouthOpen.slice(startFrame, endFrame)
        : [],
    };
  }
  return sliced;
}

function computeSegmentCacheHash({
  segment,
  storyboard,
  lipsync,
  engineHash,
  assetStats,
  renderConfig,
  startFrame,
  endFrame,
}) {
  const startSec = Number(segment.start || 0);
  const endSec = Number(segment.end || 0);

  // Include 0.1s margin before startSec to cover camera/hand deterministic 0.08s sway lag
  const povKeyframes = sliceKeyframesForWindow(
    storyboard.pov?.keyframes,
    Math.max(0, startSec - 0.1),
    endSec
  );

  // Hand windows have a 0.35s blend margin
  const handWindows = (storyboard.pov?.hands || []).filter(
    (w) => (w.end ?? 0) >= startSec - 0.4 && (w.start ?? 0) <= endSec + 0.4
  );

  const phoneScreens = (storyboard.pov?.phoneScreens || []).filter(
    (s) => (s.t ?? 0) <= endSec
  );

  // Vehicle wheel rotation integrates total distance from t=0, so include keyframes up to endSec
  const vehicles = (storyboard.vehicles || []).map((v) => ({
    id: v.id,
    asset: v.asset,
    keyframes: sliceKeyframesForWindow(v.keyframes, startSec, endSec, {
      includeAllBefore: true,
    }),
  }));

  const actors = (storyboard.actors || []).map((a) => ({
    id: a.id,
    asset: a.asset,
    keyframes: sliceKeyframesForWindow(a.keyframes, startSec, endSec),
  }));

  const payload = {
    cacheSchemaVersion: 1,
    engineHash,
    assetStats,
    renderConfig,
    segmentBounds: {
      id: segment.id,
      start: startSec,
      end: endSec,
      startFrame,
      endFrame,
    },
    sceneGlobals: {
      fps: storyboard.fps,
      width: storyboard.width,
      height: storyboard.height,
      duration: storyboard.duration,
      set: storyboard.set,
      mood: storyboard.mood,
      timeOfDay: storyboard.timeOfDay ?? null,
      fog: storyboard.fog,
      fogDensity: storyboard.fogDensity ?? null,
      baseFov: storyboard.pov?.baseFov ?? 105,
    },
    povKeyframes,
    handWindows,
    phoneScreens,
    vehicles,
    actors,
    lipsync: sliceLipsyncForSegment(lipsync, startFrame, endFrame),
  };

  return crypto
    .createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");
}

function loadRenderCache(cachePath) {
  if (!fs.existsSync(cachePath)) {
    return { version: 1, segments: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    if (parsed && typeof parsed === "object" && parsed.segments) {
      return parsed;
    }
  } catch {
    // Corrupted cache file; start fresh
  }
  return { version: 1, segments: {} };
}

function saveRenderCache(cachePath, cacheObj) {
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, JSON.stringify(cacheObj, null, 2), "utf8");
}

function isNonEmptyFile(filePath) {
  return fs.existsSync(filePath) && fs.statSync(filePath).size > 0;
}

async function renderOneSegment({
  page,
  segment,
  fps,
  totalFrames,
  outPath,
  useZscale,
  captureFormat,
  jpegQuality,
}) {
  const startFrame = Math.max(0, Math.round(segment.start * fps));
  const endFrame = Math.min(totalFrames, Math.round(segment.end * fps));
  const frameCount = Math.max(0, endFrame - startFrame);

  if (frameCount === 0) {
    throw new Error(
      `Segment ${segment.id} has 0 frames (${segment.start}s to ${segment.end}s).`
    );
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const ffmpegArgs = buildSegmentFfmpegArgs({
    fps,
    outPath,
    useZscale,
    captureFormat,
  });
  const ffmpeg = spawn("ffmpeg", ffmpegArgs, {
    stdio: ["pipe", "ignore", "pipe"],
    shell: false,
  });

  let stderrBuf = "";
  let stdinError = null;
  let ffmpegClosed = false;

  ffmpeg.stderr.on("data", (chunk) => {
    stderrBuf += chunk.toString();
  });

  ffmpeg.stdin.on("error", (err) => {
    stdinError = err;
  });

  const closePromise = new Promise((resolve) => {
    ffmpeg.once("close", (code, signal) => {
      ffmpegClosed = true;
      resolve({ code, signal });
    });
  });

  const screenshotOpts =
    captureFormat === "jpeg"
      ? { type: "jpeg", quality: jpegQuality }
      : { type: "png" };

  const t0 = Date.now();
  for (let f = startFrame; f < endFrame; f++) {
    if (ffmpegClosed || stdinError) {
      break;
    }

    await page.evaluate((idx) => window.__THREE_VIDEO__.seek(idx), f);
    const frameBuffer = await page.screenshot(screenshotOpts);

    if (ffmpegClosed || stdinError) {
      break;
    }

    const canContinue = ffmpeg.stdin.write(frameBuffer);
    if (!canContinue && !ffmpegClosed && !stdinError) {
      await waitForDrainOrExit(ffmpeg);
    }

    if ((f - startFrame + 1) % 30 === 0 || f === endFrame - 1) {
      console.error(`[${segment.id}] frame ${f - startFrame + 1}/${frameCount}`);
    }
  }

  if (!ffmpegClosed && !ffmpeg.stdin.writableEnded) {
    ffmpeg.stdin.end();
  }

  const { code: exitCode } = await closePromise;
  if (exitCode !== 0 || stdinError) {
    const details = stderrBuf.trim() || stdinError?.message || "unknown ffmpeg error";
    throw new Error(
      `FFmpeg failed on ${segment.id} (code ${exitCode}): ${details}`
    );
  }

  const elapsedMs = Date.now() - t0;
  return {
    id: segment.id,
    startFrame,
    endFrame: endFrame - 1,
    framesRendered: frameCount,
    captureFormat,
    out: outPath,
    elapsedMs,
    msPerFrame: Math.round(elapsedMs / frameCount),
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      episode: { type: "string" },
      segment: { type: "string", default: "all" },
      capture: { type: "string", default: "jpeg" },
      quality: { type: "string", default: "96" },
      "force-webgl": { type: "boolean", default: false },
      swiftshader: { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      "skip-existing": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      json: { type: "boolean", default: true },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help || !values.episode) {
    console.error(
      "Usage: node scripts/render-segment.mjs --episode <episodes/ep00_teste> [--segment seg_01|seg_02,seg_03|all] [--capture jpeg|png] [--quality 96] [--force-webgl] [--swiftshader] [--force] [--skip-existing] [--dry-run] [--json]"
    );
    process.exit(values.help ? 0 : 2);
  }

  const captureFormat = values.capture === "png" ? "png" : "jpeg";
  const jpegQuality = Math.max(80, Math.min(100, Number(values.quality) || 96));

  const projectRoot = process.cwd();
  const episodeDir = assertSafePath(values.episode, "episode directory");
  const episodeRel = path.relative(projectRoot, episodeDir).replace(/\\/g, "/");
  const storyboardPath = path.join(episodeDir, "storyboard.json");

  if (!fs.existsSync(storyboardPath)) {
    throw new Error(`storyboard.json not found at ${storyboardPath}`);
  }

  const storyboard = JSON.parse(fs.readFileSync(storyboardPath, "utf8"));
  const catalogPath = path.join(projectRoot, "assets", "catalog.json");
  const catalog = fs.existsSync(catalogPath)
    ? JSON.parse(fs.readFileSync(catalogPath, "utf8"))
    : {};
  const lipsyncPath = path.join(episodeDir, "lipsync.json");
  const lipsync = fs.existsSync(lipsyncPath)
    ? JSON.parse(fs.readFileSync(lipsyncPath, "utf8"))
    : null;

  const fps = Number(storyboard.fps || 30);
  const width = Number(storyboard.width || 1080);
  const height = Number(storyboard.height || 1920);
  const duration = Number(storyboard.duration || 42);
  const totalFrames = Math.max(1, Math.round(fps * duration));

  if (width % 2 !== 0 || height % 2 !== 0) {
    throw new Error(`Resolution must be even for yuv420p; got ${width}x${height}`);
  }

  const allSegments =
    Array.isArray(storyboard.segments) && storyboard.segments.length > 0
      ? storyboard.segments
      : [{ id: "seg_01", start: 0, end: duration }];

  let targetSegments;
  if (values.segment === "all") {
    targetSegments = allSegments;
  } else {
    const requestedIds = new Set(
      values.segment
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    );
    targetSegments = allSegments.filter((s) => requestedIds.has(s.id));
  }

  if (targetSegments.length === 0) {
    throw new Error(
      `Segment '${values.segment}' not found. Available: ${allSegments.map((s) => s.id).join(", ")}`
    );
  }

  const useZscale = hasZscaleFilter();
  const colorFilter =
    captureFormat === "jpeg"
      ? "libswscale-mjpeg-bt709"
      : useZscale
        ? "zscale"
        : "libswscale-fallback";

  const segmentsDir = path.join(episodeDir, "out", "segments");
  const cachePath = path.join(segmentsDir, "render-cache.json");
  const renderCache = loadRenderCache(cachePath);
  const engineHash = computeEngineCodeHash(projectRoot);
  const assetStats = collectReferencedAssetStats(projectRoot, catalog, storyboard);
  const renderConfig = {
    captureFormat,
    jpegQuality: captureFormat === "jpeg" ? jpegQuality : null,
    colorFilter,
    forceWebGL: Boolean(values["force-webgl"]),
    swiftshader: Boolean(values.swiftshader),
  };

  const segmentDecisions = targetSegments.map((s) => {
    const startFrame = Math.max(0, Math.round(s.start * fps));
    const endFrame = Math.min(totalFrames, Math.round(s.end * fps));
    const outPath = path.join(segmentsDir, `${s.id}.mp4`);
    const hash = computeSegmentCacheHash({
      segment: s,
      storyboard,
      lipsync,
      engineHash,
      assetStats,
      renderConfig,
      startFrame,
      endFrame,
    });

    const fileExists = isNonEmptyFile(outPath);
    const cachedHash = renderCache.segments?.[s.id]?.hash || null;

    let action = "render";
    let reason = "not_rendered";
    if (values.force) {
      action = "render";
      reason = "forced";
    } else if (values["skip-existing"] && fileExists) {
      action = "skip";
      reason = "skip_existing_flag";
    } else if (fileExists && cachedHash === hash) {
      action = "skip";
      reason = "cache_hit_up_to_date";
    } else if (fileExists && !cachedHash) {
      action = "render";
      reason = "no_cache_metadata";
    } else if (fileExists && cachedHash !== hash) {
      action = "render";
      reason = "inputs_changed";
    }

    return {
      segment: s,
      id: s.id,
      start: s.start,
      end: s.end,
      startFrame,
      endFrame: endFrame - 1,
      out: outPath,
      hash,
      action,
      reason,
    };
  });

  const lastSegmentId = allSegments[allSegments.length - 1].id;
  const endingStatePath = path.join(episodeDir, "ending-state.json");
  const includesLastSegment = targetSegments.some((s) => s.id === lastSegmentId);
  const needsEndingStateExport = includesLastSegment && !isNonEmptyFile(endingStatePath);

  const segmentsToRender = segmentDecisions.filter((d) => d.action === "render");
  const skippedSegments = segmentDecisions
    .filter((d) => d.action === "skip")
    .map((d) => ({ id: d.id, out: d.out, reason: d.reason }));

  const plan = {
    status: "planned",
    episode: episodeRel,
    width,
    height,
    fps,
    duration,
    totalFrames,
    captureFormat,
    jpegQuality: captureFormat === "jpeg" ? jpegQuality : null,
    colorFilter,
    forceWebGL: Boolean(values["force-webgl"]),
    segments: segmentDecisions.map((d) => ({
      id: d.id,
      start: d.start,
      end: d.end,
      startFrame: d.startFrame,
      endFrame: d.endFrame,
      action: d.action,
      reason: d.reason,
      out: d.out,
    })),
  };

  if (values["dry-run"]) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  // If every requested segment is already up to date and ending-state exists, skip browser launch entirely
  if (segmentsToRender.length === 0 && !needsEndingStateExport) {
    console.log(
      JSON.stringify(
        {
          status: "ok",
          episode: episodeRel,
          backend: "skipped_all_cached",
          captureFormat,
          colorFilter,
          rendered: [],
          skipped: skippedSegments,
          endingStatePath: isNonEmptyFile(endingStatePath) ? endingStatePath : null,
          consoleErrors: [],
        },
        null,
        2
      )
    );
    return;
  }

  const server = await startProjectStaticServer(projectRoot, 0);
  const { port } = server.address();

  const launchOptions = buildChromiumLaunchOptions({
    forceWebGL: Boolean(values["force-webgl"]),
    swiftshader: Boolean(values.swiftshader),
  });

  const browser = await chromium.launch(launchOptions);
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1,
  });

  await page.route("**/*", (route) => {
    const reqUrl = route.request().url();
    return reqUrl.startsWith(`http://127.0.0.1:${port}/`) ||
      reqUrl.startsWith("data:") ||
      reqUrl.startsWith("blob:")
      ? route.continue()
      : route.abort("blockedbyclient");
  });

  const consoleErrors = [];
  page.on("pageerror", (err) => consoleErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  const url = `http://127.0.0.1:${port}/lab/preview.html?episode=${encodeURIComponent(episodeRel)}&render=1&width=${width}&height=${height}&forceWebGL=${values["force-webgl"] ? 1 : 0}`;

  const renderedResults = [];
  let exportedEndingStatePath = isNonEmptyFile(endingStatePath) ? endingStatePath : null;
  let actualBackend = "unknown";

  try {
    await page.goto(url, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForFunction(() => window.__THREE_VIDEO__?.ready === true, {
      timeout: 30000,
    });

    const meta = await page.evaluate(() => window.__THREE_VIDEO__.getMetadata());
    actualBackend = meta.isWebGPU ? "webgpu" : "webgl2";

    for (const item of segmentsToRender) {
      const res = await renderOneSegment({
        page,
        segment: item.segment,
        fps,
        totalFrames,
        outPath: item.out,
        useZscale,
        captureFormat,
        jpegQuality,
      });
      renderedResults.push(res);

      renderCache.segments[item.id] = {
        hash: item.hash,
        renderedAt: new Date().toISOString(),
        framesRendered: res.framesRendered,
        backend: actualBackend,
        captureFormat,
      };
      saveRenderCache(cachePath, renderCache);

      if (item.id === lastSegmentId) {
        const endingState = await page.evaluate(() =>
          window.__THREE_VIDEO__.getEndingState()
        );
        fs.writeFileSync(
          endingStatePath,
          JSON.stringify(endingState, null, 2),
          "utf8"
        );
        exportedEndingStatePath = endingStatePath;
      }
    }

    if (needsEndingStateExport && !renderedResults.some((r) => r.id === lastSegmentId)) {
      const endingState = await page.evaluate(() =>
        window.__THREE_VIDEO__.getEndingState()
      );
      fs.writeFileSync(
        endingStatePath,
        JSON.stringify(endingState, null, 2),
        "utf8"
      );
      exportedEndingStatePath = endingStatePath;
    }
  } finally {
    await page.evaluate(() => window.__THREE_VIDEO__?.dispose?.()).catch(() => {});
    await browser.close();
    server.close();
  }

  console.log(
    JSON.stringify(
      {
        status: consoleErrors.length > 0 ? "completed_with_warnings" : "ok",
        episode: episodeRel,
        backend: actualBackend,
        captureFormat,
        colorFilter,
        rendered: renderedResults,
        skipped: skippedSegments,
        endingStatePath: exportedEndingStatePath,
        consoleErrors,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(JSON.stringify({ status: "error", message: err.message }));
  process.exit(1);
});