#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { startProjectStaticServer } from "./preview-server.mjs";

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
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

function formatSecTag(sec) {
  const rounded = Math.round(sec * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}s` : `${rounded.toFixed(1)}s`;
}

async function main() {
  const { values } = parseArgs({
    options: {
      episode: { type: "string" },
      from: { type: "string", default: "0" },
      to: { type: "string", default: "6" },
      fps: { type: "string", default: "15" },
      width: { type: "string", default: "360" },
      height: { type: "string", default: "640" },
      out: { type: "string" },
      "force-webgl": { type: "boolean", default: false },
      swiftshader: { type: "boolean", default: false },
      json: { type: "boolean", default: true },
    },
  });

  if (!values.episode) {
    console.error(
      "Usage: node scripts/render-draft.mjs --episode <episodes/ep00_teste> [--from 0] [--to 6] [--fps 15] [--width 360] [--height 640] [--out <path>] [--force-webgl] [--swiftshader] [--json]"
    );
    process.exit(2);
  }

  const projectRoot = process.cwd();
  const episodeDir = path.resolve(values.episode);
  const episodeRel = path.relative(projectRoot, episodeDir).replace(/\\/g, "/");
  const fromSec = Math.max(0, Number(values.from));
  const toSec = Math.max(fromSec + 0.1, Number(values.to));
  const draftFps = Math.max(1, Math.min(30, Math.round(Number(values.fps) || 15)));
  const width = Math.max(160, Math.round(Number(values.width) || 360));
  const height = Math.max(160, Math.round(Number(values.height) || 640));

  const outDir = path.join(episodeDir, "out");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = values.out
    ? path.resolve(values.out)
    : path.join(outDir, `draft_${formatSecTag(fromSec)}_${formatSecTag(toSec)}.mp4`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const server = await startProjectStaticServer(projectRoot, 0);
  const { port } = server.address();
  const launchOptions = buildChromiumLaunchOptions({
    forceWebGL: Boolean(values["force-webgl"]),
    swiftshader: Boolean(values.swiftshader),
  });

  const startedAt = Date.now();
  let browser;
  try {
    browser = await chromium.launch(launchOptions);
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

    const url = `http://127.0.0.1:${port}/lab/preview.html?episode=${encodeURIComponent(episodeRel)}&render=1&width=${width}&height=${height}&forceWebGL=${values["force-webgl"] ? 1 : 0}`;
    await page.goto(url, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForFunction(() => window.__THREE_VIDEO__?.ready === true, {
      timeout: 30000,
    });

    const meta = await page.evaluate(() => window.__THREE_VIDEO__.getMetadata());
    const sourceFps = Number(meta.fps || 30);
    const totalFrames = Math.max(1, Number(meta.totalFrames || 30));
    const lastFrame = totalFrames - 1;
    const startFrame = clamp(Math.round(fromSec * sourceFps), 0, lastFrame);
    const endFrame = clamp(Math.round(toSec * sourceFps), startFrame, lastFrame);
    const step = Math.max(1, Math.round(sourceFps / draftFps));

    const frames = [];
    for (let f = startFrame; f <= endFrame; f += step) {
      frames.push(f);
    }
    if (frames.length === 0) {
      frames.push(startFrame);
    }

    const ffmpegArgs = [
      "-y",
      "-hide_banner",
      "-loglevel", "error",
      "-protocol_whitelist", "file,pipe,fd",
      "-f", "image2pipe",
      "-framerate", String(draftFps),
      "-vcodec", "mjpeg",
      "-i", "-",
      "-vf", "scale=in_color_matrix=bt601:in_range=full:out_color_matrix=bt709:out_range=tv,format=yuv420p",
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-crf", "24",
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      outPath,
    ];

    const ffmpeg = spawn("ffmpeg", ffmpegArgs, {
      stdio: ["pipe", "ignore", "pipe"],
      shell: false,
    });

    let stderr = "";
    ffmpeg.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    const exitPromise = new Promise((resolve, reject) => {
      ffmpeg.on("error", reject);
      ffmpeg.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.trim()}`));
      });
    });

    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      await page.evaluate((idx) => window.__THREE_VIDEO__.seek(idx), f);
      const buf = await page.screenshot({ type: "jpeg", quality: 80 });
      if (!ffmpeg.stdin.write(buf)) {
        await waitForDrainOrExit(ffmpeg);
      }
    }
    ffmpeg.stdin.end();
    await exitPromise;

    const elapsedMs = Date.now() - startedAt;
    const msPerFrame = Math.round((elapsedMs / Math.max(1, frames.length)) * 10) / 10;
    const report = {
      passed: true,
      episode: episodeRel,
      output: outPath,
      width,
      height,
      fps: draftFps,
      sourceFps,
      stepFrames: step,
      fromSec: Math.round((startFrame / sourceFps) * 100) / 100,
      toSec: Math.round((endFrame / sourceFps) * 100) / 100,
      framesRendered: frames.length,
      backend: meta.isWebGPU ? "webgpu" : "webgl2",
      elapsedMs,
      msPerFrame,
    };
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ passed: false, error: err.message }));
  process.exit(1);
});
