#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { startProjectStaticServer } from "./preview-server.mjs";

function runCmd(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: "utf8", shell: false });
  return { status: res.status, stdout: res.stdout || "", stderr: res.stderr || "" };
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

function probeVideo(videoPath) {
  const res = runCmd("ffprobe", [
    "-v", "error",
    "-protocol_whitelist", "file",
    "-select_streams", "v:0",
    "-show_entries", "stream=codec_name,width,height,pix_fmt,r_frame_rate,nb_frames,color_range,color_space,color_primaries,color_transfer:format=duration",
    "-of", "json",
    videoPath,
  ]);
  if (res.status !== 0) {
    throw new Error(`ffprobe failed: ${res.stderr.trim()}`);
  }
  const parsed = JSON.parse(res.stdout);
  return { stream: parsed.streams?.[0] || {}, format: parsed.format || {} };
}

function detectAnomalies(videoPath) {
  const res = runCmd("ffmpeg", [
    "-hide_banner",
    "-protocol_whitelist", "file",
    "-i", videoPath,
    "-vf", "blackdetect=d=0.1:pix_th=0.05,freezedetect=n=0.001:d=0.6",
    "-f", "null", "-",
  ]);
  return {
    blackEvents: (res.stderr.match(/black_start:/g) || []).length,
    freezeEvents: (res.stderr.match(/freeze_start:/g) || []).length,
  };
}

function generateVideoContactSheet(videoPath, sheetPath, durationSec) {
  const interval = Math.max(durationSec / 6, 0.2);
  const res = runCmd("ffmpeg", [
    "-y",
    "-hide_banner",
    "-loglevel", "error",
    "-protocol_whitelist", "file",
    "-i", videoPath,
    "-vf", `fps=1/${interval.toFixed(4)},scale=360:-1,tile=3x2`,
    "-frames:v", "1",
    sheetPath,
  ]);
  if (res.status !== 0) {
    throw new Error(`Contact sheet failed: ${res.stderr.trim()}`);
  }
}

const ENGINE_MATRIX_LIGHTING = [
  { id: "day_harsh", label: "13h DIA CLARO", moodId: "day_harsh", timeOfDay: null },
  { id: "dusk_golden", label: "18h FIM TARDE", moodId: "dusk_golden", timeOfDay: null },
  { id: "night_suspense", label: "02h MADRUGADA", moodId: "night_suspense", timeOfDay: null },
];

const ENGINE_MATRIX_FOG = [
  { id: "none", label: "SEM NEBLINA", fogMode: "none", fogDensityOverride: 0 },
  { id: "subtle", label: "NEB LEVE", fogMode: "subtle", fogDensityOverride: null },
  { id: "heavy", label: "NEB DENSA", fogMode: "heavy", fogDensityOverride: null },
];

const ENGINE_WEATHER_MODES = [
  { id: "dry", label: "SECO (F2F)" },
  { id: "mist", label: "UMIDO (MIST)" },
  { id: "rain", label: "CHUVA (9:16)" },
];

function escapeDrawtext(text) {
  return String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'")
    .replace(/%/g, "\\%");
}

function buildLabeledMatrixSheet(cells, outSheetPath, cols = 3, rows = 3, { fontSize = 17, barHeight = 34 } = {}) {
  const fontPath = "C\\:/Windows/Fonts/arialbd.ttf";
  const inputs = [];
  const filterParts = [];
  const stackInputs = [];

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    inputs.push("-i", cell.file);
    const labelText = escapeDrawtext(cell.label);
    const textY = Math.max(4, Math.round((barHeight - fontSize) / 2));
    filterParts.push(
      `[${i}:v]scale=360:-1,drawbox=x=0:y=0:w=iw:h=${barHeight}:color=black@0.78:t=fill,drawtext=fontfile='${fontPath}':text='${labelText}':fontcolor=white:fontsize=${fontSize}:x=(w-text_w)/2:y=${textY}[v${i}]`
    );
    stackInputs.push(`[v${i}]`);
  }

  const layoutParts = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (idx >= cells.length) break;
      const xExpr = c === 0 ? "0" : Array.from({ length: c }, (_, k) => `w${k}`).join("+");
      const yExpr = r === 0 ? "0" : Array.from({ length: r }, (_, k) => `h${k * cols}`).join("+");
      layoutParts.push(`${xExpr}_${yExpr}`);
    }
  }

  const filterComplex = `${filterParts.join(";")};${stackInputs.join("")}xstack=inputs=${cells.length}:layout=${layoutParts.join("|")}[out]`;

  const res = runCmd("ffmpeg", [
    "-y",
    "-hide_banner",
    "-loglevel", "error",
    "-protocol_whitelist", "file",
    ...inputs,
    "-filter_complex", filterComplex,
    "-map", "[out]",
    "-frames:v", "1",
    outSheetPath,
  ]);
  if (res.status !== 0) {
    throw new Error(`Engine matrix sheet failed: ${res.stderr.trim()}`);
  }
}

function tileLookCheckStills(stillsDir, outSheetPath, count) {
  const cols = Math.min(3, Math.max(1, count));
  const rows = Math.ceil(count / cols);
  const res = runCmd("ffmpeg", [
    "-y",
    "-hide_banner",
    "-loglevel", "error",
    "-protocol_whitelist", "file",
    "-framerate", "1",
    "-i", path.join(stillsDir, "lc_%02d.png"),
    "-vf", `scale=360:-1,tile=${cols}x${rows}`,
    "-frames:v", "1",
    outSheetPath,
  ]);
  if (res.status !== 0) {
    throw new Error(`Look-check sheet tiling failed: ${res.stderr.trim()}`);
  }
}

const RAD2DEG = 180 / Math.PI;

function shortestAngleDiffRad(a, b) {
  let d = (Number(b) || 0) - (Number(a) || 0);
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function wrapPositiveMod(val, mod) {
  if (!(mod > 0)) return 0;
  let r = val % mod;
  if (r < 0) r += mod;
  return r;
}

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function round3(n) {
  return Math.round(Number(n || 0) * 1000) / 1000;
}

function vecDist3(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return 0;
  return Math.hypot(
    (b[0] || 0) - (a[0] || 0),
    (b[1] || 0) - (a[1] || 0),
    (b[2] || 0) - (a[2] || 0)
  );
}

function hasStoryboardEventInInterval(storyboard, t0, t1) {
  const phoneEvents = Array.isArray(storyboard?.phoneEvents) ? storyboard.phoneEvents : [];
  for (const ev of phoneEvents) {
    const evT = Number(ev?.t ?? ev?.start ?? NaN);
    if (Number.isFinite(evT) && evT >= t0 && evT <= t1) return true;
  }
  const overlays = Array.isArray(storyboard?.overlays) ? storyboard.overlays : [];
  for (const ov of overlays) {
    const s = Number(ov?.start ?? ov?.t ?? NaN);
    if (Number.isFinite(s) && s >= t0 && s <= t1) return true;
  }
  const msgs = Array.isArray(storyboard?.phone?.messages) ? storyboard.phone.messages : [];
  for (const m of msgs) {
    const mt = Number(m?.t ?? m?.start ?? NaN);
    if (Number.isFinite(mt) && mt >= t0 && mt <= t1) return true;
  }
  return false;
}

function getActorsList(actors) {
  if (Array.isArray(actors)) return actors;
  if (actors && typeof actors === "object") return Object.values(actors);
  return [];
}

function analyzeMotionTelemetry(samples, storyboard, stepSec) {
  const issues = [];
  if (!Array.isArray(samples) || samples.length < 2) {
    return {
      passed: false,
      sampleCount: Array.isArray(samples) ? samples.length : 0,
      stepSec,
      summary: { totalIssues: 0, high: 0, medium: 0, countsByType: {} },
      issues: [],
      perSampleStats: [],
    };
  }

  const perSampleStats = new Array(samples.length);
  perSampleStats[0] = {
    t: samples[0].t,
    frame: samples[0].frame,
    camSpeedMps: 0,
    camAngDegPerSec: 0,
    maxActorSpeedMps: 0,
    activeActors: getActorsList(samples[0].actors).filter((a) => a.visible).length,
    mode: samples[0].camera?.mode || "pov",
    active: true,
  };

  // Compute per-interval kinematics
  const intervals = [];
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const cur = samples[i];
    const dt = Math.max(1e-4, Number(cur.t) - Number(prev.t));

    const camDisp = vecDist3(prev.camera?.position, cur.camera?.position);
    const camSpeed = camDisp / dt;

    const pE = prev.camera?.eulerYXZ || [0, 0, 0];
    const cE = cur.camera?.eulerYXZ || [0, 0, 0];
    const dPitch = shortestAngleDiffRad(pE[0], cE[0]) * RAD2DEG;
    const dYaw = shortestAngleDiffRad(pE[1], cE[1]) * RAD2DEG;
    const dRoll = shortestAngleDiffRad(pE[2], cE[2]) * RAD2DEG;
    const camAngDeltaDeg = Math.hypot(dPitch, dYaw, dRoll);
    const camAngVel = camAngDeltaDeg / dt;

    const modeChanged = prev.camera?.mode !== cur.camera?.mode;
    const phoneFocusDelta = Math.abs(
      Number(cur.camera?.phoneFocus || 0) - Number(prev.camera?.phoneFocus || 0)
    );

    let maxActorSpeed = 0;
    let actorActive = false;
    const prevActorsById = new Map(getActorsList(prev.actors).map((a) => [a.id, a]));
    for (const curA of getActorsList(cur.actors)) {
      const prevA = prevActorsById.get(curA.id);
      if (!prevA) continue;
      if (curA.visible) {
        const aDist = vecDist3(prevA.position, curA.position);
        const aSpeed = curA.isTeleport ? 0 : aDist / dt;
        if (aSpeed > maxActorSpeed) maxActorSpeed = aSpeed;
        if (aDist >= 0.025 && !curA.isTeleport) actorActive = true;
        if (curA.activeClip !== prevA.activeClip) actorActive = true;
        if (curA.isSpeaking) actorActive = true;
      }
    }

    let vehicleActive = false;
    const prevVeh = prev.vehicles || {};
    const curVeh = cur.vehicles || {};
    for (const [vid, cv] of Object.entries(curVeh)) {
      const pv = prevVeh[vid];
      if (!pv) continue;
      if (vecDist3(pv.position, cv.position) >= 0.04) vehicleActive = true;
      if (Math.abs(Number(cv.doorFL || 0) - Number(pv.doorFL || 0)) >= 0.03) {
        vehicleActive = true;
      }
      if (Math.abs(Number(cv.doorFR || 0) - Number(pv.doorFR || 0)) >= 0.03) {
        vehicleActive = true;
      }
    }

    let doorActive = false;
    const prevDoors = prev.doors || {};
    const curDoors = cur.doors || {};
    for (const [did, cAng] of Object.entries(curDoors)) {
      const pAng = prevDoors[did];
      if (pAng !== undefined && Math.abs(Number(cAng) - Number(pAng)) >= 0.03) {
        doorActive = true;
      }
    }

    const sbEvent = hasStoryboardEventInInterval(storyboard, prev.t, cur.t);
    const active =
      camAngDeltaDeg >= 1.2 ||
      camDisp >= 0.03 ||
      modeChanged ||
      phoneFocusDelta >= 0.05 ||
      actorActive ||
      vehicleActive ||
      doorActive ||
      sbEvent;

    intervals.push({
      i,
      t0: prev.t,
      t1: cur.t,
      dt,
      camDisp,
      camSpeed,
      camAngDeltaDeg,
      camAngVel,
      modeChanged,
      active,
    });

    perSampleStats[i] = {
      t: cur.t,
      frame: cur.frame,
      camSpeedMps: round2(camSpeed),
      camAngDegPerSec: round2(camAngVel),
      maxActorSpeedMps: round2(maxActorSpeed),
      activeActors: getActorsList(cur.actors).filter((a) => a.visible).length,
      mode: cur.camera?.mode || "pov",
      active,
    };
  }

  // 1. rail_camera detector: abrupt starts/stops, constant-velocity long moves, dead-still stretches
  let frozenStart = null;
  let constRunStart = null;
  let constRunSpeeds = [];
  for (let k = 0; k < intervals.length; k++) {
    const iv = intervals[k];
    const prevIv = k > 0 ? intervals[k - 1] : null;
    const skipCut = iv.modeChanged || prevIv?.modeChanged || iv.camSpeed > 18;

    // Abrupt linear or angular start/stop (no ease-in/out)
    if (prevIv && !skipCut) {
      const linJumpUp = prevIv.camSpeed < 0.05 && iv.camSpeed > 0.45;
      const linJumpDown = prevIv.camSpeed > 0.45 && iv.camSpeed < 0.05;
      const angJumpUp = prevIv.camAngVel < 2.0 && iv.camAngVel > 28.0;
      const angJumpDown = prevIv.camAngVel > 28.0 && iv.camAngVel < 2.0;
      if (linJumpUp || linJumpDown || angJumpUp || angJumpDown) {
        const prevIssue = issues[issues.length - 1];
        if (
          !prevIssue ||
          prevIssue.type !== "rail_camera" ||
          prevIssue.subtype !== "abrupt_step" ||
          iv.t0 - prevIssue.endT > 0.6
        ) {
          const reason = linJumpUp
            ? `arranque linear seco (${round2(prevIv.camSpeed)} -> ${round2(iv.camSpeed)} m/s em ${round2(iv.dt)}s)`
            : linJumpDown
            ? `parada linear seca (${round2(prevIv.camSpeed)} -> ${round2(iv.camSpeed)} m/s em ${round2(iv.dt)}s)`
            : angJumpUp
            ? `virada angular seca (${round2(prevIv.camAngVel)} -> ${round2(iv.camAngVel)} °/s em ${round2(iv.dt)}s)`
            : `parada angular seca (${round2(prevIv.camAngVel)} -> ${round2(iv.camAngVel)} °/s em ${round2(iv.dt)}s)`;
          issues.push({
            type: "rail_camera",
            subtype: "abrupt_step",
            severity: linJumpUp || linJumpDown ? "high" : "medium",
            startT: round2(iv.t0),
            endT: round2(iv.t1),
            detail: `Camera sem ease-in/out: ${reason}.`,
          });
        } else {
          prevIssue.endT = round2(iv.t1);
        }
      }
    }

    // Constant-velocity rail motion (>= 1.2s with stdDev/mean < 0.03)
    const isMovingRail = !skipCut && (iv.camSpeed > 0.35 || iv.camAngVel > 8.0);
    if (isMovingRail) {
      if (constRunStart === null) {
        constRunStart = iv.t0;
        constRunSpeeds = [];
      }
      constRunSpeeds.push(iv.camSpeed > 0.35 ? iv.camSpeed : iv.camAngVel);
    }
    const flushConst = !isMovingRail || k === intervals.length - 1;
    if (flushConst && constRunStart !== null) {
      const endT = isMovingRail ? iv.t1 : iv.t0;
      const dur = endT - constRunStart;
      if (dur >= 1.2 && constRunSpeeds.length >= 6) {
        const mean = constRunSpeeds.reduce((a, b) => a + b, 0) / constRunSpeeds.length;
        const variance =
          constRunSpeeds.reduce((a, b) => a + (b - mean) * (b - mean), 0) /
          constRunSpeeds.length;
        const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
        if (cv < 0.03) {
          issues.push({
            type: "rail_camera",
            subtype: "constant_velocity",
            severity: "medium",
            startT: round2(constRunStart),
            endT: round2(endT),
            detail: `Movimento de trilho com velocidade constante por ${round2(dur)}s (CV=${round3(cv)}).`,
          });
        }
      }
      constRunStart = null;
      constRunSpeeds = [];
    }

    // Dead-still camera without breathing (>= 1.5s)
    const isFrozen = iv.camDisp < 0.002 && iv.camAngDeltaDeg < 0.08;
    if (isFrozen) {
      if (frozenStart === null) frozenStart = iv.t0;
    }
    const flushFrozen = !isFrozen || k === intervals.length - 1;
    if (flushFrozen && frozenStart !== null) {
      const endT = isFrozen ? iv.t1 : iv.t0;
      const dur = endT - frozenStart;
      if (dur >= 1.5) {
        issues.push({
          type: "rail_camera",
          subtype: "dead_still",
          severity: dur >= 3.0 ? "high" : "medium",
          startT: round2(frozenStart),
          endT: round2(endT),
          detail: `Camera 100% congelada sem respiracao/sway por ${round2(dur)}s.`,
        });
      }
      frozenStart = null;
    }
  }

  // 2. dead_air detector: >= 2.5s without meaningful camera, actor, vehicle, door, or storyboard event
  let deadStart = null;
  for (let k = 0; k < intervals.length; k++) {
    const iv = intervals[k];
    if (!iv.active) {
      if (deadStart === null) deadStart = iv.t0;
    }
    const flushDead = iv.active || k === intervals.length - 1;
    if (flushDead && deadStart !== null) {
      const endT = iv.active ? iv.t0 : iv.t1;
      const dur = endT - deadStart;
      if (dur >= 2.5) {
        issues.push({
          type: "dead_air",
          severity: dur >= 4.0 ? "high" : "medium",
          startT: round2(deadStart),
          endT: round2(endT),
          detail: `Janela sem mudanca relevante de enquadramento, acao ou evento por ${round2(dur)}s.`,
        });
      }
      deadStart = null;
    }
  }

  // 3. head_framing detector: visible actor head clipped or outside usable 9:16 region
  const activeHeadIssues = new Map();
  const flushHeadIssue = (actorId) => {
    const cur = activeHeadIssues.get(actorId);
    if (!cur) return;
    if (cur.endT - cur.startT >= 0.3) {
      issues.push({
        type: "head_framing",
        actorId,
        severity: cur.worstClip > 0.15 || cur.isSpeaking || cur.isHeroClip ? "high" : "medium",
        startT: round2(cur.startT),
        endT: round2(cur.endT),
        worstHeadNdc: cur.worstNdc,
        distToCamera: round2(cur.dist),
        detail: `Cabeca de '${actorId}' fora da zona util 9:16 (${cur.reason}, ndc=[${cur.worstNdc.join(", ")}], dist=${round2(cur.dist)}m).`,
      });
    }
    activeHeadIssues.delete(actorId);
  };

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const flaggedNow = new Set();
    for (const a of getActorsList(s.actors)) {
      if (!a.visible || !a.inFrontOfCamera) continue;
      const dist = Number(a.distToCamera ?? 999);
      if (dist < 0.45 || dist > 10.0) continue;
      const hNdc = a.headNdc;
      const tNdc = a.torsoNdc;
      if (!Array.isArray(hNdc) || !Array.isArray(tNdc)) continue;

      const torsoOnScreen = Math.abs(tNdc[0]) <= 0.95 && Math.abs(tNdc[1]) <= 0.95;
      const shouldCheck = a.isSpeaking || a.isHeroClip || (dist <= 4.5 && torsoOnScreen);
      if (!shouldCheck) continue;

      let reason = null;
      let clipAmt = 0;
      if (hNdc[1] > 0.86) {
        reason = "topo cortado";
        clipAmt = hNdc[1] - 0.86;
      } else if (hNdc[1] < -0.60) {
        reason = "afundado na zona de legendas";
        clipAmt = -0.60 - hNdc[1];
      } else if (Math.abs(hNdc[0]) > 0.88) {
        reason = "borda lateral cortada";
        clipAmt = Math.abs(hNdc[0]) - 0.88;
      }

      if (reason) {
        flaggedNow.add(a.id);
        const existing = activeHeadIssues.get(a.id);
        if (!existing) {
          activeHeadIssues.set(a.id, {
            startT: s.t,
            endT: s.t,
            worstClip: clipAmt,
            worstNdc: hNdc.map(round2),
            dist,
            reason,
            isSpeaking: Boolean(a.isSpeaking),
            isHeroClip: Boolean(a.isHeroClip),
          });
        } else {
          existing.endT = s.t;
          existing.isSpeaking = existing.isSpeaking || Boolean(a.isSpeaking);
          existing.isHeroClip = existing.isHeroClip || Boolean(a.isHeroClip);
          if (clipAmt > existing.worstClip) {
            existing.worstClip = clipAmt;
            existing.worstNdc = hNdc.map(round2);
            existing.dist = dist;
            existing.reason = reason;
          }
        }
      }
    }
    for (const actorId of [...activeHeadIssues.keys()]) {
      if (!flaggedNow.has(actorId)) flushHeadIssue(actorId);
    }
  }
  for (const actorId of [...activeHeadIssues.keys()]) flushHeadIssue(actorId);

  // 4. foot_sliding detector: actual XZ displacement vs expected stride distance
  const activeSlideIssues = new Map();
  const flushSlideIssue = (actorId) => {
    const cur = activeSlideIssues.get(actorId);
    if (!cur) return;
    if (cur.endT - cur.startT >= 0.3) {
      issues.push({
        type: cur.kind,
        actorId,
        severity: cur.kind === "foot_sliding" ? "high" : "medium",
        startT: round2(cur.startT),
        endT: round2(cur.endT),
        maxErrorPct: Math.round(cur.maxErr * 100),
        avgSpeedMps: round2(cur.speedSum / cur.count),
        detail:
          cur.kind === "foot_sliding"
            ? `Patinacao de '${actorId}' (${Math.round(cur.maxErr * 100)}% erro de passada; vel=${round2(cur.speedSum / cur.count)} m/s; ${cur.reason}).`
            : `Cadencia fora do natural em '${actorId}' (desvio=${Math.round(cur.maxErr * 100)}%; vel=${round2(cur.speedSum / cur.count)} m/s).`,
      });
    }
    activeSlideIssues.delete(actorId);
  };

  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const cur = samples[i];
    const dt = Math.max(1e-4, Number(cur.t) - Number(prev.t));
    const prevById = new Map(getActorsList(prev.actors).map((a) => [a.id, a]));
    const flaggedNow = new Set();

    for (const curA of getActorsList(cur.actors)) {
      const prevA = prevById.get(curA.id);
      if (!prevA || !curA.visible || !prevA.visible || curA.isTeleport || curA.isHeroClip) {
        continue;
      }
      const dx = (curA.position?.[0] || 0) - (prevA.position?.[0] || 0);
      const dz = (curA.position?.[2] || 0) - (prevA.position?.[2] || 0);
      const actualDist = Math.hypot(dx, dz);
      const groundSpeed = actualDist / dt;

      let kind = null;
      let err = 0;
      let reason = "";

      if (groundSpeed > 0.25 && !curA.isLocomotionClip && Number(curA.locoWeight || 0) < 0.35) {
        kind = "foot_sliding";
        err = 1.0;
        reason = `deslizando sem clipe de locomocao (clip=${curA.activeClip || "none"})`;
      } else if (
        curA.isLocomotionClip &&
        prevA.isLocomotionClip &&
        curA.activeClip === prevA.activeClip &&
        Number(curA.strideMeters) > 0 &&
        Number(curA.clipDuration) > 0 &&
        curA.clipTime !== null &&
        prevA.clipTime !== null
      ) {
        const dPhase =
          wrapPositiveMod(curA.clipTime - prevA.clipTime, curA.clipDuration) /
          curA.clipDuration;
        const expectedDist = dPhase * curA.strideMeters;
        if (expectedDist > 0.01) {
          const slideErr =
            Math.abs(actualDist - expectedDist) / Math.max(actualDist, expectedDist);
          if (slideErr > 0.15) {
            kind = "foot_sliding";
            err = slideErr;
            reason = `actual=${round3(actualDist)}m vs stride=${round3(expectedDist)}m`;
          }
        }
        if (!kind && groundSpeed > 0.25) {
          const naturalSpeed = curA.strideMeters / curA.clipDuration;
          const cadenceErr = Math.abs(groundSpeed - naturalSpeed) / naturalSpeed;
          if (cadenceErr > 0.45) {
            kind = "foot_sliding_cadence";
            err = cadenceErr;
            reason = `vel=${round2(groundSpeed)} vs natural=${round2(naturalSpeed)} m/s`;
          }
        }
      }

      if (kind) {
        flaggedNow.add(curA.id);
        const existing = activeSlideIssues.get(curA.id);
        if (!existing || existing.kind !== kind) {
          if (existing) flushSlideIssue(curA.id);
          activeSlideIssues.set(curA.id, {
            kind,
            startT: prev.t,
            endT: cur.t,
            maxErr: err,
            speedSum: groundSpeed,
            count: 1,
            reason,
          });
        } else {
          existing.endT = cur.t;
          existing.speedSum += groundSpeed;
          existing.count += 1;
          if (err > existing.maxErr) {
            existing.maxErr = err;
            existing.reason = reason;
          }
        }
      }
    }

    for (const actorId of [...activeSlideIssues.keys()]) {
      if (!flaggedNow.has(actorId)) flushSlideIssue(actorId);
    }
  }
  for (const actorId of [...activeSlideIssues.keys()]) flushSlideIssue(actorId);

  issues.sort((a, b) => {
    const sevA = a.severity === "high" ? 0 : 1;
    const sevB = b.severity === "high" ? 0 : 1;
    if (sevA !== sevB) return sevA - sevB;
    return a.startT - b.startT;
  });

  const countsByType = {};
  let high = 0;
  let medium = 0;
  for (const iss of issues) {
    countsByType[iss.type] = (countsByType[iss.type] || 0) + 1;
    if (iss.severity === "high") high += 1;
    else medium += 1;
  }

  return {
    passed: high === 0,
    sampleCount: samples.length,
    stepSec,
    durationSec: round2(samples[samples.length - 1].t - samples[0].t),
    summary: {
      totalIssues: issues.length,
      high,
      medium,
      countsByType,
    },
    issues,
    perSampleStats,
  };
}

function selectFilmstripWindows({
  duration,
  explicitTimes,
  storyboard,
  motionQa,
  stepSec,
}) {
  const spanSec = stepSec * 7;
  const maxStart = Math.max(0, duration - spanSec);
  const clampStart = (t) => Math.max(0, Math.min(maxStart, round2(t)));

  if (Array.isArray(explicitTimes) && explicitTimes.length > 0) {
    return explicitTimes.slice(0, 4).map((t, idx) => ({
      id: `strip_${idx + 1}`,
      startT: clampStart(t),
      reason: "manual",
    }));
  }

  if (Array.isArray(storyboard?.filmstripWindows) && storyboard.filmstripWindows.length > 0) {
    return storyboard.filmstripWindows.slice(0, 4).map((w, idx) => ({
      id: w.id || `strip_${idx + 1}`,
      startT: clampStart(Number(w.start ?? w.t ?? 0)),
      reason: w.label || "storyboard",
    }));
  }

  const chosen = [];
  const isFarEnough = (cand) => chosen.every((c) => Math.abs(c.startT - cand) >= 3.0);

  // Pick worst motion-QA issues first
  for (const iss of motionQa?.issues || []) {
    if (chosen.length >= 3) break;
    const center = Math.max(0, Number(iss.startT) - stepSec * 2);
    const startT = clampStart(center);
    if (isFarEnough(startT)) {
      chosen.push({
        id: `strip_${chosen.length + 1}`,
        startT,
        reason: `${iss.type}@${round2(iss.startT)}s`,
      });
    }
  }

  // Fallback anchors so we always get useful continuity strips
  const fallbacks = [
    { t: Math.min(0.5, maxStart), reason: "abertura" },
    { t: Math.max(0, duration * 0.45 - spanSec * 0.5), reason: "meio" },
    { t: Math.max(0, duration - spanSec - 0.5), reason: "final" },
  ];
  for (const fb of fallbacks) {
    if (chosen.length >= 3) break;
    const startT = clampStart(fb.t);
    if (isFarEnough(startT)) {
      chosen.push({
        id: `strip_${chosen.length + 1}`,
        startT,
        reason: fb.reason,
      });
    }
  }

  return chosen.sort((a, b) => a.startT - b.startT);
}

async function runBrowserChecks({
  projectRoot,
  episodeRel,
  storyboard,
  width,
  height,
  lookCheckOnly,
  lookCheckTimes,
  stillsDir,
  engineMatrix,
  matrixTimes,
  motionQaEnabled,
  motionStepSec,
  filmstripEnabled,
  filmstripTimes,
  filmstripStepSec,
  sceneAuditEnabled,
  sceneFromSec,
  sceneToSec,
  sceneFps,
  sceneName,
  exactStripTimes,
  stripOutName,
  freeCamPose,
  outDir,
  forceWebGL,
  swiftshader,
}) {
  const server = await startProjectStaticServer(projectRoot, 0);
  const { port } = server.address();

  const launchOptions = buildChromiumLaunchOptions({
    forceWebGL: Boolean(forceWebGL),
    swiftshader: Boolean(swiftshader),
  });

  const browser = await chromium.launch(launchOptions);
  try {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    const consoleErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" || msg.type() === "warning") {
        consoleErrors.push(`[${msg.type()}] ${msg.text()}`);
      }
    });
    page.on("pageerror", (err) => {
      consoleErrors.push(`[pageerror] ${err?.message || String(err)}`);
    });
    await page.route("**/*", (route) => {
      const reqUrl = route.request().url();
      return reqUrl.startsWith(`http://127.0.0.1:${port}/`) ||
        reqUrl.startsWith("data:") ||
        reqUrl.startsWith("blob:")
        ? route.continue()
        : route.abort("blockedbyclient");
    });

    const url = `http://127.0.0.1:${port}/lab/preview.html?episode=${encodeURIComponent(episodeRel)}&render=1&width=${width}&height=${height}&forceWebGL=${forceWebGL ? 1 : 0}`;
    await page.goto(url, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForFunction(() => window.__THREE_VIDEO__?.ready === true, {
      timeout: 30000,
    });

    const meta = await page.evaluate(() => window.__THREE_VIDEO__.getMetadata());
    const fps = meta.fps || 30;
    const lastFrame = Math.max(0, (meta.totalFrames || 30) - 1);
    const midFrame = Math.floor(lastFrame / 2);

    // Always verify out-of-order determinism
    await page.evaluate(() => window.__THREE_VIDEO__.seek(0));
    await page.evaluate((f) => window.__THREE_VIDEO__.seek(f), midFrame);
    const midPass1 = await page.screenshot({ type: "png" });
    await page.evaluate((f) => window.__THREE_VIDEO__.seek(f), lastFrame);
    await page.evaluate((f) => window.__THREE_VIDEO__.seek(f), midFrame);
    const midPass2 = await page.screenshot({ type: "png" });

    const exactMatch = Buffer.compare(midPass1, midPass2) === 0;
    const determinism = {
      checked: true,
      backend: meta.isWebGPU ? "webgpu" : "webgl2",
      framesTested: [0, midFrame, lastFrame, midFrame],
      max_diff: exactMatch ? 0 : 1,
      exactMatch,
    };

    const capturedStills = [];
    const seekDurationsMs = [];
    let renderStats = null;
    if (lookCheckOnly && stillsDir) {
      fs.mkdirSync(stillsDir, { recursive: true });
      const times =
        Array.isArray(lookCheckTimes) && lookCheckTimes.length > 0
          ? lookCheckTimes
          : [
              0.5,
              meta.duration * 0.25,
              meta.duration * 0.5,
              meta.duration * 0.75,
              Math.max(0, meta.duration - 1),
            ];

      for (let i = 0; i < times.length; i++) {
        const frameIdx = Math.max(
          0,
          Math.min(lastFrame, Math.round(times[i] * fps))
        );
        const t0 = performance.now();
        await page.evaluate((f) => window.__THREE_VIDEO__.seek(f), frameIdx);
        seekDurationsMs.push(performance.now() - t0);
        if (!renderStats) {
          renderStats = await page.evaluate(() =>
            window.__THREE_VIDEO__.getRenderStats?.() || null
          );
        }
        const stillPath = path.join(
          stillsDir,
          `lc_${String(i + 1).padStart(2, "0")}.png`
        );
        await page.screenshot({ path: stillPath, type: "png" });
        capturedStills.push({
          index: i + 1,
          t: times[i],
          frame: frameIdx,
          file: stillPath,
        });
      }
    } else {
      renderStats = await page.evaluate(() =>
        window.__THREE_VIDEO__.getRenderStats?.() || null
      );
    }

    const matrixSheets = [];
    let weatherSheet = null;
    if (engineMatrix && outDir) {
      const resolvedMatrixTimes =
        Array.isArray(matrixTimes) && matrixTimes.length > 0
          ? matrixTimes
          : Array.isArray(lookCheckTimes) && lookCheckTimes.length >= 4
            ? [lookCheckTimes[1], lookCheckTimes[3]]
            : [meta.duration * 0.15, meta.duration * 0.35];

      for (let mIdx = 0; mIdx < resolvedMatrixTimes.length; mIdx++) {
        const tSec = resolvedMatrixTimes[mIdx];
        const frameIdx = Math.max(0, Math.min(lastFrame, Math.round(tSec * fps)));
        const mDir = path.join(outDir, `look_check_matrix_${String(mIdx + 1).padStart(2, "0")}_stills`);
        fs.mkdirSync(mDir, { recursive: true });

        const cells = [];
        let cellCounter = 0;
        for (const light of ENGINE_MATRIX_LIGHTING) {
          for (const fog of ENGINE_MATRIX_FOG) {
            cellCounter += 1;
            await page.evaluate(
              async ({ moodId, timeOfDay, fogMode, fogDensityOverride }) => {
                await window.__THREE_VIDEO__.setEnvironment({
                  moodId,
                  timeOfDay,
                  fogMode,
                  fogDensityOverride,
                  weather: "dry",
                  render: false,
                });
              },
              {
                moodId: light.moodId,
                timeOfDay: light.timeOfDay,
                fogMode: fog.fogMode,
                fogDensityOverride: fog.fogDensityOverride,
              }
            );
            const t0 = performance.now();
            await page.evaluate((f) => window.__THREE_VIDEO__.seek(f), frameIdx);
            seekDurationsMs.push(performance.now() - t0);
            const stillPath = path.join(mDir, `m_${String(cellCounter).padStart(2, "0")}.png`);
            await page.screenshot({ path: stillPath, type: "png" });
            cells.push({
              index: cellCounter,
              t: tSec,
              frame: frameIdx,
              lighting: light.id,
              fog: fog.id,
              label: `${light.label} | ${fog.label}`,
              file: stillPath,
            });
          }
        }

        const sheetPath = path.join(
          outDir,
          `look_check_matrix_${String(mIdx + 1).padStart(2, "0")}.png`
        );
        buildLabeledMatrixSheet(cells, sheetPath, ENGINE_MATRIX_FOG.length, ENGINE_MATRIX_LIGHTING.length);
        matrixSheets.push({
          index: mIdx + 1,
          t: tSec,
          frame: frameIdx,
          sheet: sheetPath,
          grid: `${ENGINE_MATRIX_LIGHTING.length}x${ENGINE_MATRIX_FOG.length}`,
          cells,
        });
      }

      // Weather validation sheet (3x2): Posto (exterior) + Cockpit (windshield drops) across dry | mist | rain
      const weatherViews = [
        {
          id: "posto",
          tag: "POSTO",
          tSec: Array.isArray(lookCheckTimes) && lookCheckTimes.length >= 4 ? lookCheckTimes[3] : 6.6,
        },
        {
          id: "cockpit",
          tag: "CARRO",
          tSec:
            Array.isArray(lookCheckTimes) && lookCheckTimes.length >= 6
              ? lookCheckTimes[5]
              : Math.max(0, meta.duration - 0.8),
        },
      ];
      const wDir = path.join(outDir, "look_check_weather_stills");
      fs.mkdirSync(wDir, { recursive: true });
      const wCells = [];
      let wCounter = 0;
      for (const view of weatherViews) {
        const frameIdx = Math.max(0, Math.min(lastFrame, Math.round(view.tSec * fps)));
        for (const wMode of ENGINE_WEATHER_MODES) {
          wCounter += 1;
          await page.evaluate(
            async ({ weather }) => {
              await window.__THREE_VIDEO__.setEnvironment({
                moodId: "night_suspense",
                timeOfDay: null,
                fogMode: "medium",
                fogDensityOverride: 0.036,
                weather,
                render: false,
              });
            },
            { weather: wMode.id }
          );
          const t0 = performance.now();
          await page.evaluate((f) => window.__THREE_VIDEO__.seek(f), frameIdx);
          seekDurationsMs.push(performance.now() - t0);
          const stillPath = path.join(wDir, `w_${String(wCounter).padStart(2, "0")}.png`);
          await page.screenshot({ path: stillPath, type: "png" });
          wCells.push({
            index: wCounter,
            t: view.tSec,
            frame: frameIdx,
            view: view.id,
            weather: wMode.id,
            label: `${view.tag} | ${wMode.label}`,
            file: stillPath,
          });
        }
      }
      const wSheetPath = path.join(outDir, "look_check_weather.png");
      buildLabeledMatrixSheet(wCells, wSheetPath, ENGINE_WEATHER_MODES.length, weatherViews.length);
      weatherSheet = {
        grid: `${weatherViews.length}x${ENGINE_WEATHER_MODES.length}`,
        sheet: wSheetPath,
      };

      // Restore episode defaults and re-verify exact determinism after live env + weather switches
      await page.evaluate(async () => {
        await window.__THREE_VIDEO__.resetEnvironment({ render: false });
      });
      await page.evaluate((f) => window.__THREE_VIDEO__.seek(f), midFrame);
      const midAfterMatrix = await page.screenshot({ type: "png" });
      const postMatrixMatch = Buffer.compare(midPass1, midAfterMatrix) === 0;
      if (!postMatrixMatch) {
        determinism.exactMatch = false;
        determinism.max_diff = 1;
      }
      determinism.postMatrixResetMatch = postMatrixMatch;
    }

    let motionQa = null;
    const filmstrips = [];
    if ((motionQaEnabled || filmstripEnabled) && outDir) {
      const hasTelemetryApi = await page.evaluate(
        () => typeof window.__THREE_VIDEO__.sampleMotionTelemetry === "function"
      );
      if (!hasTelemetryApi) {
        throw new Error(
          "window.__THREE_VIDEO__.sampleMotionTelemetry is missing. Update engine/scene-runner.mjs first."
        );
      }

      const stepFrames = Math.max(1, Math.round(motionStepSec * fps));
      const frameIndices = [];
      for (let f = 0; f <= lastFrame; f += stepFrames) {
        frameIndices.push(f);
      }
      if (frameIndices[frameIndices.length - 1] !== lastFrame) {
        frameIndices.push(lastFrame);
      }

      const sweepStart = performance.now();
      const samples = await page.evaluate(
        (frames) => frames.map((f) => window.__THREE_VIDEO__.sampleMotionTelemetry(f)),
        frameIndices
      );
      const sweepMs = Math.round((performance.now() - sweepStart) * 10) / 10;

      motionQa = analyzeMotionTelemetry(samples, storyboard, stepFrames / fps);
      motionQa.sweepMs = sweepMs;

      if (motionQaEnabled) {
        const motionQaPath = path.join(outDir, "motion_qa.json");
        const { perSampleStats, ...persisted } = motionQa;
        fs.writeFileSync(motionQaPath, JSON.stringify(persisted, null, 2), "utf8");
        motionQa.file = motionQaPath;
      }

      if (filmstripEnabled) {
        const windows = selectFilmstripWindows({
          duration: meta.duration,
          explicitTimes: filmstripTimes,
          storyboard,
          motionQa,
          stepSec: filmstripStepSec,
        });

        for (let wIdx = 0; wIdx < windows.length; wIdx++) {
          const win = windows[wIdx];
          const stripDir = path.join(
            outDir,
            `filmstrip_${String(wIdx + 1).padStart(2, "0")}_stills`
          );
          fs.mkdirSync(stripDir, { recursive: true });
          const cells = [];
          for (let fIdx = 0; fIdx < 8; fIdx++) {
            const tSec = win.startT + fIdx * filmstripStepSec;
            const frameIdx = clamp(Math.round(tSec * fps), 0, lastFrame);
            const tel = await page.evaluate((idx) => {
              const s = window.__THREE_VIDEO__.sampleMotionTelemetry(idx);
              return s;
            }, frameIdx);
            await page.evaluate((idx) => window.__THREE_VIDEO__.seek(idx), frameIdx);
            const stillPath = path.join(
              stripDir,
              `f_${String(fIdx + 1).padStart(2, "0")}.png`
            );
            await page.screenshot({ path: stillPath, type: "png" });

            // Find closest prior sample for velocity readout
            let camV = 0;
            let actV = 0;
            if (Array.isArray(motionQa.perSampleStats) && motionQa.perSampleStats.length > 0) {
              let best = motionQa.perSampleStats[0];
              let bestDiff = Math.abs(best.t - tel.t);
              for (let sIdx = 1; sIdx < motionQa.perSampleStats.length; sIdx++) {
                const diff = Math.abs(motionQa.perSampleStats[sIdx].t - tel.t);
                if (diff < bestDiff) {
                  best = motionQa.perSampleStats[sIdx];
                  bestDiff = diff;
                }
              }
              camV = best.camSpeedMps;
              actV = best.maxActorSpeedMps;
            }
            const modeTag = String(tel.camera?.mode || "POV").toUpperCase().slice(0, 8);
            const label = `t=${Number(tel.t).toFixed(2)}s | ${modeTag} | c${camV} a${actV}`;
            cells.push({
              index: fIdx + 1,
              t: tel.t,
              frame: frameIdx,
              label,
              file: stillPath,
            });
          }
          const stripSheetPath = path.join(
            outDir,
            `filmstrip_${String(wIdx + 1).padStart(2, "0")}.png`
          );
          buildLabeledMatrixSheet(cells, stripSheetPath, 4, 2, {
            fontSize: 14,
            barHeight: 28,
          });
          filmstrips.push({
            index: wIdx + 1,
            startT: win.startT,
            endT: round2(win.startT + 7 * filmstripStepSec),
            stepSec: filmstripStepSec,
            reason: win.reason,
            sheet: stripSheetPath,
          });
        }
      }
    }

    const sceneAuditSheets = [];
    if (sceneAuditEnabled && outDir) {
      const hasTelemetryApi = await page.evaluate(
        () => typeof window.__THREE_VIDEO__.sampleMotionTelemetry === "function"
      );
      const safeSlug = String(sceneName || "scene").replace(/[^a-zA-Z0-9_-]/g, "_");
      const safeFrom = clamp(Number(sceneFromSec ?? 0), 0, meta.duration);
      const safeTo = clamp(
        Number(sceneToSec ?? Math.min(meta.duration, safeFrom + 6)),
        safeFrom,
        meta.duration
      );
      const stepSec = 1 / Math.max(1, Math.min(15, Number(sceneFps || 5)));
      const auditDir = path.join(outDir, `audit_${safeSlug}_stills`);
      fs.mkdirSync(auditDir, { recursive: true });

      const allCells = [];
      let prevTel = null;
      let idx = 0;
      for (let tSec = safeFrom; tSec <= safeTo + 1e-4; tSec += stepSec) {
        idx += 1;
        const clampedT = Math.min(safeTo, tSec);
        const frameIdx = clamp(Math.round(clampedT * fps), 0, lastFrame);
        const tel = hasTelemetryApi
          ? await page.evaluate((f) => window.__THREE_VIDEO__.sampleMotionTelemetry(f), frameIdx)
          : null;
        await page.evaluate((f) => window.__THREE_VIDEO__.seek(f), frameIdx);
        const stillPath = path.join(auditDir, `s_${String(idx).padStart(3, "0")}.png`);
        await page.screenshot({ path: stillPath, type: "png" });

        let camV = 0;
        let actV = 0;
        if (tel && prevTel) {
          const dt = Math.max(1e-4, Number(tel.t) - Number(prevTel.t));
          camV = round2(vecDist3(prevTel.camera?.position, tel.camera?.position) / dt);
          const prevActors = new Map(getActorsList(prevTel.actors).map((a) => [a.id, a]));
          for (const a of getActorsList(tel.actors)) {
            const pa = prevActors.get(a.id);
            if (!pa || !a.visible || a.isTeleport) continue;
            const v = round2(vecDist3(pa.position, a.position) / dt);
            if (v > actV) actV = v;
          }
        }
        prevTel = tel;
        const modeTag = String(tel?.camera?.mode || "POV").toUpperCase().slice(0, 8);
        const label = `t=${(tel ? Number(tel.t) : clampedT).toFixed(2)}s | ${modeTag} | c${camV} a${actV}`;
        allCells.push({
          index: idx,
          t: tel ? tel.t : round2(clampedT),
          frame: frameIdx,
          label,
          file: stillPath,
        });
      }

      const perSheet = 20;
      const pageCount = Math.max(1, Math.ceil(allCells.length / perSheet));
      for (let p = 0; p < pageCount; p++) {
        const chunk = allCells.slice(p * perSheet, (p + 1) * perSheet);
        const cols = Math.min(5, Math.max(1, chunk.length));
        const rows = Math.ceil(chunk.length / cols);
        const sheetPath = path.join(
          outDir,
          `audit_${safeSlug}_p${String(p + 1).padStart(2, "0")}.png`
        );
        buildLabeledMatrixSheet(chunk, sheetPath, cols, rows, {
          fontSize: 13,
          barHeight: 26,
        });
        sceneAuditSheets.push({
          page: p + 1,
          frames: chunk.length,
          startT: chunk[0]?.t ?? safeFrom,
          endT: chunk[chunk.length - 1]?.t ?? safeTo,
          grid: `${cols}x${rows}`,
          sheet: sheetPath,
        });
      }
    }

    let exactStripSheet = null;
    if (Array.isArray(exactStripTimes) && exactStripTimes.length > 0 && outDir) {
      const hasTelemetryApi = await page.evaluate(
        () => typeof window.__THREE_VIDEO__.sampleMotionTelemetry === "function"
      );
      const outFile = stripOutName
        ? path.isAbsolute(stripOutName)
          ? stripOutName
          : path.join(outDir, stripOutName)
        : path.join(outDir, "exact_strip.png");
      const stripDir = path.join(outDir, "exact_strip_stills");
      fs.mkdirSync(stripDir, { recursive: true });
      if (freeCamPose) {
        await page.evaluate((pose) => {
          window.__THREE_VIDEO__.setFreeCamEnabled(true, { spawnBehindPov: false });
          window.__THREE_VIDEO__.setFreeCamPose(pose);
        }, freeCamPose);
      }
      const cells = [];
      let prevTel = null;
      for (let i = 0; i < exactStripTimes.length; i++) {
        const clampedT = clamp(Number(exactStripTimes[i]), 0, meta.duration);
        const frameIdx = clamp(Math.round(clampedT * fps), 0, lastFrame);
        const tel = hasTelemetryApi
          ? await page.evaluate((f) => window.__THREE_VIDEO__.sampleMotionTelemetry(f), frameIdx)
          : null;
        await page.evaluate((f) => window.__THREE_VIDEO__.seek(f), frameIdx);
        if (!renderStats) {
          renderStats = await page.evaluate(() =>
            window.__THREE_VIDEO__.getRenderStats?.() || null
          );
        }
        const stillPath = path.join(stripDir, `e_${String(i + 1).padStart(2, "0")}.png`);
        await page.screenshot({ path: stillPath, type: "png" });

        let camV = 0;
        let actV = 0;
        if (tel && prevTel) {
          const dt = Math.max(1e-4, Number(tel.t) - Number(prevTel.t));
          camV = round2(vecDist3(prevTel.camera?.position, tel.camera?.position) / dt);
          const prevActors = new Map(getActorsList(prevTel.actors).map((a) => [a.id, a]));
          for (const a of getActorsList(tel.actors)) {
            const pa = prevActors.get(a.id);
            if (!pa || !a.visible || a.isTeleport) continue;
            const v = round2(vecDist3(pa.position, a.position) / dt);
            if (v > actV) actV = v;
          }
        }
        prevTel = tel;
        const modeTag = String(tel?.camera?.mode || "POV").toUpperCase().slice(0, 8);
        const label = `t=${(tel ? Number(tel.t) : clampedT).toFixed(2)}s | ${modeTag} | c${camV} a${actV}`;
        cells.push({
          index: i + 1,
          t: tel ? tel.t : round2(clampedT),
          frame: frameIdx,
          label,
          file: stillPath,
        });
      }
      const cols = Math.min(4, Math.max(1, cells.length));
      const rows = Math.ceil(cells.length / cols);
      buildLabeledMatrixSheet(cells, outFile, cols, rows, {
        fontSize: 14,
        barHeight: 28,
      });
      exactStripSheet = {
        frames: cells.length,
        times: cells.map((c) => c.t),
        grid: `${cols}x${rows}`,
        sheet: outFile,
      };
    }

    const avgSeekMs =
      seekDurationsMs.length > 0
        ? Math.round(
            (seekDurationsMs.reduce((a, b) => a + b, 0) / seekDurationsMs.length) * 10
          ) / 10
        : null;

    const telemetry = {
      backend: renderStats?.backend || (meta.isWebGPU ? "WebGPU" : "WebGL2"),
      calls: renderStats?.calls ?? null,
      triangles: renderStats?.triangles ?? null,
      avgSeekMs,
    };

    return {
      determinism,
      capturedStills,
      matrixSheets,
      weatherSheet,
      motionQa,
      filmstrips,
      sceneAuditSheets,
      exactStripSheet,
      telemetry,
      consoleErrors,
    };
  } finally {
    await browser.close();
    server.close();
  }
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

async function main() {
  const { values } = parseArgs({
    options: {
      episode: { type: "string" },
      entry: { type: "string", default: "lab/preview.html" },
      video: { type: "string" },
      "look-check": { type: "boolean", default: false },
      "engine-matrix": { type: "boolean", default: false },
      "matrix-times": { type: "string" },
      "motion-qa": { type: "boolean", default: false },
      "motion-step": { type: "string", default: "0.1" },
      filmstrip: { type: "boolean", default: false },
      "filmstrip-times": { type: "string" },
      "filmstrip-step": { type: "string", default: "0.25" },
      "scene-audit": { type: "boolean", default: false },
      from: { type: "string", default: "0" },
      to: { type: "string" },
      "scene-fps": { type: "string", default: "5" },
      "scene-name": { type: "string", default: "scene" },
      "exact-strip": { type: "string" },
      "strip-out": { type: "string" },
      freecam: { type: "string" },
      "force-webgl": { type: "boolean", default: false },
      swiftshader: { type: "boolean", default: false },
      json: { type: "boolean", default: true },
    },
  });

  if (!values.episode) {
    console.error(
      "Usage: node scripts/qa-gate.mjs --episode <episodes/ep00_teste> [--look-check] [--engine-matrix] [--motion-qa] [--motion-step 0.1] [--filmstrip] [--filmstrip-times 4.0,10.5] [--filmstrip-step 0.25] [--matrix-times 3.05,6.6] [--video <out/final.mp4>] [--force-webgl] [--swiftshader] [--json]"
    );
    process.exit(2);
  }

  const projectRoot = process.cwd();
  const episodeDir = path.resolve(values.episode);
  const episodeRel = path.relative(projectRoot, episodeDir).replace(/\\/g, "/");
  const storyboard = JSON.parse(
    fs.readFileSync(path.join(episodeDir, "storyboard.json"), "utf8")
  );
  const width = Number(storyboard.width || 1080);
  const height = Number(storyboard.height || 1920);
  const outDir = path.join(episodeDir, "out");
  fs.mkdirSync(outDir, { recursive: true });

  const parsedMatrixTimes = values["matrix-times"]
    ? values["matrix-times"]
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n))
    : [];

  const parsedFilmstripTimes = values["filmstrip-times"]
    ? values["filmstrip-times"]
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n))
    : [];

  const motionStepSec = Math.max(0.05, Number(values["motion-step"]) || 0.1);
  const filmstripStepSec = Math.max(0.1, Number(values["filmstrip-step"]) || 0.25);
  const sceneFps = Math.max(1, Math.min(15, Number(values["scene-fps"]) || 5));
  const sceneFromSec = Math.max(0, Number(values.from) || 0);
  const sceneToSec =
    values.to !== undefined ? Math.max(sceneFromSec, Number(values.to)) : sceneFromSec + 6;

  const parsedExactStripTimes = values["exact-strip"]
    ? values["exact-strip"]
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n))
    : [];

  let freeCamPose = null;
  if (values.freecam) {
    const parts = values.freecam
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    if (parts.length >= 5) {
      freeCamPose = {
        position: [parts[0], parts[1], parts[2]],
        yaw: parts[3],
        pitch: parts[4],
        fov: parts[5] ?? 70,
      };
    }
  }

  const anyPreRenderMode =
    Boolean(values["look-check"]) ||
    Boolean(values["engine-matrix"]) ||
    Boolean(values["motion-qa"]) ||
    Boolean(values.filmstrip) ||
    Boolean(values["scene-audit"]) ||
    parsedExactStripTimes.length > 0;

  if (anyPreRenderMode) {
    const stillsDir = values["look-check"] ? path.join(outDir, "look_check_stills") : null;
    const {
      determinism,
      capturedStills,
      matrixSheets,
      weatherSheet,
      motionQa,
      filmstrips,
      sceneAuditSheets,
      exactStripSheet,
      telemetry,
      consoleErrors,
    } = await runBrowserChecks({
      projectRoot,
      episodeRel,
      storyboard,
      width,
      height,
      lookCheckOnly: Boolean(values["look-check"]),
      lookCheckTimes: storyboard.lookCheckTimes,
      stillsDir,
      engineMatrix: Boolean(values["engine-matrix"]),
      matrixTimes: parsedMatrixTimes,
      motionQaEnabled: Boolean(values["motion-qa"]),
      motionStepSec,
      filmstripEnabled: Boolean(values.filmstrip),
      filmstripTimes: parsedFilmstripTimes,
      filmstripStepSec,
      sceneAuditEnabled: Boolean(values["scene-audit"]),
      sceneFromSec,
      sceneToSec,
      sceneFps,
      sceneName: values["scene-name"],
      exactStripTimes: parsedExactStripTimes,
      stripOutName: values["strip-out"] || null,
      freeCamPose,
      outDir,
      forceWebGL: values["force-webgl"],
      swiftshader: values.swiftshader,
    });

    let lookSheetPath = null;
    if (values["look-check"] && capturedStills.length > 0) {
      lookSheetPath = path.join(outDir, "look_check.png");
      tileLookCheckStills(stillsDir, lookSheetPath, capturedStills.length);
    }

    const motionQaOut = motionQa
      ? {
          passed: motionQa.passed,
          file: motionQa.file || null,
          sampleCount: motionQa.sampleCount,
          stepSec: motionQa.stepSec,
          sweepMs: motionQa.sweepMs,
          summary: motionQa.summary,
          issues: motionQa.issues,
        }
      : null;

    const activeModes = [];
    if (values["look-check"]) activeModes.push("look-check");
    if (values["engine-matrix"]) activeModes.push("engine-matrix");
    if (values["motion-qa"]) activeModes.push("motion-qa");
    if (values.filmstrip) activeModes.push("filmstrip");
    if (values["scene-audit"]) activeModes.push("scene-audit");
    if (parsedExactStripTimes.length > 0) activeModes.push("exact-strip");

    const passed = determinism.exactMatch && (!values["motion-qa"] || Boolean(motionQa?.passed));
    console.log(
      JSON.stringify(
        {
          mode: activeModes.join("+"),
          passed,
          motionQaPassed: motionQa ? motionQa.passed : null,
          lookSheet: lookSheetPath,
          matrixSheets: matrixSheets.map((m) => ({
            index: m.index,
            t: m.t,
            frame: m.frame,
            grid: m.grid,
            sheet: m.sheet,
          })),
          weatherSheet,
          filmstrips,
          sceneAuditSheets,
          exactStripSheet,
          motionQa: motionQaOut,
          determinism,
          telemetry,
          consoleErrors,
          stills: capturedStills,
        },
        null,
        2
      )
    );
    process.exit(passed ? 0 : 1);
  }

  if (!values.video) {
    console.error("Provide either --look-check or --video <path>.");
    process.exit(2);
  }

  const videoPath = path.resolve(values.video);
  const { stream, format } = probeVideo(videoPath);
  const anomalies = detectAnomalies(videoPath);
  const sheetPath = path.join(outDir, "contact_sheet.png");
  generateVideoContactSheet(videoPath, sheetPath, Number(format.duration || 5));

  const { determinism, telemetry } = await runBrowserChecks({
    projectRoot,
    episodeRel,
    width: Number(stream.width || width),
    height: Number(stream.height || height),
    lookCheckOnly: false,
    lookCheckTimes: [],
    stillsDir: null,
    forceWebGL: values["force-webgl"],
    swiftshader: values.swiftshader,
  });

  const failures = [];
  if (!determinism.exactMatch) {
    failures.push(
      "Nondeterministic render: out-of-order seek produced different PNG bytes (max_diff !== 0)."
    );
  }
  if (stream.pix_fmt !== "yuv420p") {
    failures.push(`Expected pix_fmt=yuv420p; got ${stream.pix_fmt}`);
  }
  if (stream.color_primaries !== "bt709") {
    failures.push(`Expected color_primaries=bt709; got ${stream.color_primaries}`);
  }
  if (stream.color_space !== "bt709") {
    failures.push(`Expected color_space=bt709; got ${stream.color_space}`);
  }
  if (stream.color_transfer !== "iec61966-2-1") {
    failures.push(
      `Expected color_transfer=iec61966-2-1; got ${stream.color_transfer}`
    );
  }
  if (stream.color_range !== "tv") {
    failures.push(`Expected color_range=tv; got ${stream.color_range}`);
  }
  if (anomalies.blackEvents > 0) {
    failures.push(`Detected ${anomalies.blackEvents} unexpected black interval(s).`);
  }

  const report = {
    mode: "final-qa",
    passed: failures.length === 0,
    video: videoPath,
    contactSheet: sheetPath,
    determinism,
    probe: {
      codec: stream.codec_name,
      resolution: `${stream.width}x${stream.height}`,
      fps: stream.r_frame_rate,
      pix_fmt: stream.pix_fmt,
      color_primaries: stream.color_primaries,
      color_space: stream.color_space,
      color_transfer: stream.color_transfer,
      color_range: stream.color_range,
      duration: Number(format.duration || 0),
    },
    anomalies,
    failures,
  };

  console.log(JSON.stringify(report, null, 2));
  process.exit(report.passed ? 0 : 1);
}

main().catch((err) => {
  console.error(JSON.stringify({ passed: false, error: err.message }));
  process.exit(1);
});