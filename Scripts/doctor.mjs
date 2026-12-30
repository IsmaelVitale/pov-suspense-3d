#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { startProjectStaticServer } from "./preview-server.mjs";

function runCmd(cmd, args) {
  try {
    const res = spawnSync(cmd, args, { encoding: "utf8", shell: false, timeout: 15000 });
    if (res.error) {
      return { ok: false, status: "missing", error: res.error.message, stdout: "", stderr: "" };
    }
    return {
      ok: res.status === 0,
      status: res.status === 0 ? "available" : "unknown",
      stdout: (res.stdout || "").trim(),
      stderr: (res.stderr || "").trim(),
    };
  } catch (err) {
    return { ok: false, status: "unknown", error: err.message, stdout: "", stderr: "" };
  }
}

function checkPythonWhisper() {
  const candidates = ["python", "python3"];
  for (const bin of candidates) {
    const res = runCmd(bin, ["-c", "import faster_whisper; print(faster_whisper.__version__)"]);
    if (res.ok) {
      return { status: "available", binary: bin, version: res.stdout };
    }
  }
  return {
    status: "missing",
    note: "faster-whisper not found; audio-pipeline.mjs will fall back to proportional word timings.",
  };
}

async function launchBrowserWithMode({ useFullChromium, hardwareGpu, enableWebGPU }) {
  const args = [];
  if (hardwareGpu) {
    args.push(
      "--use-gl=angle",
      "--use-angle=d3d11",
      "--ignore-gpu-blocklist",
      "--enable-gpu-rasterization"
    );
  }
  if (enableWebGPU) {
    args.push("--enable-unsafe-webgpu");
  }

  const options = {
    headless: true,
    args,
  };
  if (useFullChromium) {
    options.channel = "chromium";
  }

  return await chromium.launch(options);
}

async function benchmarkProfile(
  projectRoot,
  { label, useFullChromium, hardwareGpu, forceWebGL, framesToTest = 12 }
) {
  const server = await startProjectStaticServer(projectRoot, 0);
  const { port } = server.address();
  let browser = null;

  try {
    browser = await launchBrowserWithMode({
      useFullChromium,
      hardwareGpu,
      enableWebGPU: !forceWebGL,
    });
    const page = await browser.newPage({
      viewport: { width: 1080, height: 1920 },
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

    const url = `http://127.0.0.1:${port}/lab/preview.html?episode=episodes/ep00_teste&render=1&width=1080&height=1920&forceWebGL=${forceWebGL ? 1 : 0}`;
    const tLoad0 = Date.now();
    await page.goto(url, { waitUntil: "networkidle", timeout: 45000 });
    await page.waitForFunction(() => window.__THREE_VIDEO__?.ready === true, { timeout: 30000 });
    const loadMs = Date.now() - tLoad0;

    const meta = await page.evaluate(() => window.__THREE_VIDEO__.getMetadata());
    const gpuInfo = await page.evaluate(async () => {
      const info = { webglVendor: null, webglRenderer: null, webgpuAdapter: null };
      try {
        const probeCanvas = document.createElement("canvas");
        const gl = probeCanvas.getContext("webgl2") || probeCanvas.getContext("webgl");
        if (gl) {
          const ext = gl.getExtension("WEBGL_debug_renderer_info");
          info.webglVendor = ext
            ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)
            : gl.getParameter(gl.VENDOR);
          info.webglRenderer = ext
            ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
            : gl.getParameter(gl.RENDERER);
        }
      } catch {
        // ignore probe error
      }
      try {
        if (navigator.gpu) {
          const adapter = await navigator.gpu.requestAdapter();
          if (adapter) {
            const ai = adapter.info || null;
            info.webgpuAdapter = ai
              ? `${ai.vendor || ""} ${ai.architecture || ""} ${ai.device || ""} ${ai.description || ""}`.trim() ||
                "adapter-present"
              : "adapter-present";
          }
        }
      } catch {
        // ignore probe error
      }
      return info;
    });

    // Warm up 2 frames before timing
    await page.evaluate(() => window.__THREE_VIDEO__.seek(0));
    await page.evaluate(() => window.__THREE_VIDEO__.seek(1));

    // Measure pure Three.js seek/render time
    let seekTotalMs = 0;
    for (let f = 2; f < 2 + framesToTest; f++) {
      const t0 = Date.now();
      await page.evaluate((idx) => window.__THREE_VIDEO__.seek(idx), f);
      seekTotalMs += Date.now() - t0;
    }

    // Measure screenshot PNG overhead
    let pngTotalMs = 0;
    for (let f = 2; f < 2 + framesToTest; f++) {
      await page.evaluate((idx) => window.__THREE_VIDEO__.seek(idx), f);
      const t0 = Date.now();
      await page.screenshot({ type: "png" });
      pngTotalMs += Date.now() - t0;
    }

    // Measure screenshot JPEG q95 overhead
    let jpegTotalMs = 0;
    for (let f = 2; f < 2 + framesToTest; f++) {
      await page.evaluate((idx) => window.__THREE_VIDEO__.seek(idx), f);
      const t0 = Date.now();
      await page.screenshot({ type: "jpeg", quality: 95 });
      jpegTotalMs += Date.now() - t0;
    }

    const seekMs = Math.round(seekTotalMs / framesToTest);
    const pngMs = Math.round(pngTotalMs / framesToTest);
    const jpegMs = Math.round(jpegTotalMs / framesToTest);
    const combinedPngMs = seekMs + pngMs;
    const combinedJpegMs = seekMs + jpegMs;

    return {
      label,
      status: "ok",
      useFullChromium,
      hardwareGpu,
      requestedForceWebGL: forceWebGL,
      actualBackend: meta.isWebGPU ? "webgpu" : "webgl2",
      gpuInfo,
      loadMs,
      framesTested: framesToTest,
      perFrameMs: {
        seekRenderOnly: seekMs,
        capturePngOnly: pngMs,
        captureJpeg95Only: jpegMs,
        totalWithPng: combinedPngMs,
        totalWithJpeg95: combinedJpegMs,
      },
      estimatedMinPer60sVideo: {
        withPng: Math.round(((combinedPngMs * 1800) / 60000) * 100) / 100,
        withJpeg95: Math.round(((combinedJpegMs * 1800) / 60000) * 100) / 100,
      },
    };
  } catch (err) {
    return {
      label,
      status: "failed",
      useFullChromium,
      hardwareGpu,
      requestedForceWebGL: forceWebGL,
      error: err.message,
    };
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      "skip-bench": { type: "boolean", default: false },
      json: { type: "boolean", default: true },
    },
  });

  const projectRoot = process.cwd();
  const nodeMajor = Number(process.versions.node.split(".")[0]);

  const ffmpegVer = runCmd("ffmpeg", ["-version"]);
  const ffprobeVer = runCmd("ffprobe", ["-version"]);
  const ffmpegFilters = runCmd("ffmpeg", ["-hide_banner", "-filters"]);
  const ffmpegEncoders = runCmd("ffmpeg", ["-hide_banner", "-encoders"]);
  const blenderVer = runCmd("blender", ["--version"]);
  const whisperInfo = checkPythonWhisper();

  const hasZscale = ffmpegFilters.ok ? /\bzscale\b/.test(ffmpegFilters.stdout) : "unknown";
  const hasAss = ffmpegFilters.ok ? /\bass\b/.test(ffmpegFilters.stdout) : "unknown";
  const hasLoudnorm = ffmpegFilters.ok ? /\bloudnorm\b/.test(ffmpegFilters.stdout) : "unknown";
  const hasLibx264 = ffmpegEncoders.ok ? /\blibx264\b/.test(ffmpegEncoders.stdout) : "unknown";

  const epExists = fs.existsSync(
    path.join(projectRoot, "episodes", "ep00_teste", "storyboard.json")
  );
  const threeInstalled = fs.existsSync(
    path.join(projectRoot, "node_modules", "three", "build", "three.webgpu.js")
  );

  let benchmarks = [];
  let fastestProfile = null;

  if (!values["skip-bench"] && epExists && threeInstalled) {
    const profiles = [
      {
        label: "full-chromium-hw-webgl2",
        useFullChromium: true,
        hardwareGpu: true,
        forceWebGL: true,
      },
      {
        label: "full-chromium-hw-webgpu",
        useFullChromium: true,
        hardwareGpu: true,
        forceWebGL: false,
      },
    ];

    for (const prof of profiles) {
      benchmarks.push(await benchmarkProfile(projectRoot, { ...prof, framesToTest: 10 }));
    }

    const okProfiles = benchmarks.filter((b) => b.status === "ok");
    if (okProfiles.length > 0) {
      okProfiles.sort(
        (a, b) => a.perFrameMs.totalWithJpeg95 - b.perFrameMs.totalWithJpeg95
      );
      fastestProfile = {
        label: okProfiles[0].label,
        actualBackend: okProfiles[0].actualBackend,
        totalWithPngMs: okProfiles[0].perFrameMs.totalWithPng,
        totalWithJpeg95Ms: okProfiles[0].perFrameMs.totalWithJpeg95,
      };
    }
  }

  const report = {
    node: {
      version: process.versions.node,
      ok: nodeMajor >= 22,
    },
    threeJsInstalled: threeInstalled,
    ffmpeg: {
      status: ffmpegVer.status,
      versionLine: ffmpegVer.stdout.split("\n")[0] || null,
      zscale: hasZscale,
      assSubtitles: hasAss,
      loudnorm: hasLoudnorm,
      libx264: hasLibx264,
    },
    ffprobe: {
      status: ffprobeVer.status,
      versionLine: ffprobeVer.stdout.split("\n")[0] || null,
    },
    blenderOffline: {
      status: blenderVer.status,
      versionLine: blenderVer.stdout.split("\n")[0] || null,
    },
    fasterWhisper: whisperInfo,
    benchmarks,
    fastestProfile,
  };

  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(JSON.stringify({ status: "error", message: err.message }));
  process.exit(1);
});