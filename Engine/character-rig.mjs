import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { applyF2FModelStyle } from "./style-preset.mjs";

const EXPRESSION_PRESETS = {
  neutral: { browDown: 0.0, browUp: 0.0, mouthTense: 0.0 },
  tense: { browDown: 0.45, browUp: 0.0, mouthTense: 0.35 },
  suspicious: { browDown: 0.62, browUp: 0.0, mouthTense: 0.2 },
  angry: { browDown: 0.9, browUp: 0.0, mouthTense: 0.55 },
  scared: { browDown: 0.0, browUp: 0.88, mouthTense: 0.4 },
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const u = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return u * u * (3 - 2 * u);
}

function smootherstep(edge0, edge1, x) {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const u = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return u * u * u * (u * (u * 6 - 15) + 10);
}

const DEFAULT_BONE_ALIASES = {
  head: ["mixamorigHead", "mixamorig:Head", "Head", "head"],
  neck: ["mixamorigNeck", "mixamorig:Neck", "Neck", "neck"],
  jaw: ["mixamorigJaw", "mixamorig:Jaw", "Jaw", "jaw", "LowerJaw", "Dog_Jaw"],
};

const DEFAULT_MORPH_ALIASES = {
  mouthOpen: ["mouthOpen", "jawOpen", "viseme_aa", "aa", "mouth_open", "bark"],
  eyeBlinkL: ["eyeBlinkL", "eyeBlinkLeft", "blink_L", "blinkL", "eye_blink_l"],
  eyeBlinkR: ["eyeBlinkR", "eyeBlinkRight", "blink_R", "blinkR", "eye_blink_r"],
  browDown: ["browDown", "browDownLeft", "browDownRight", "frown", "snarl"],
  browUp: ["browUp", "browInnerUp", "browOuterUpLeft", "browOuterUpRight", "surprise", "alert"],
  mouthTense: ["mouthTense", "mouthPressLeft", "mouthPressRight", "tense", "growl"],
};

const HEAD_TRACK_TRANSITION_SEC = 0.35;

/**
 * Analytical asymmetric trapezoid velocity profile over normalized tau in [0, 1]:
 * smooth C2 acceleration in [0, r1], constant cruise in [r1, 1-r2], smooth C2 deceleration in [1-r2, 1].
 * Returns { u: position fraction in [0, 1], du: derivative du/dtau }.
 */
function evalAsymmetricTrapezoid(tau, accelFrac = 0.14, decelFrac = 0.14) {
  const x = clamp(tau, 0, 1);
  let r1 = clamp(accelFrac, 0.01, 0.48);
  let r2 = clamp(decelFrac, 0.01, 0.48);
  if (r1 + r2 > 0.96) {
    const scale = 0.96 / (r1 + r2);
    r1 *= scale;
    r2 *= scale;
  }
  const vMax = 1 / (1 - 0.5 * (r1 + r2));

  if (x < r1) {
    const s = x / r1;
    const u = vMax * r1 * (s * s * s - 0.5 * s * s * s * s);
    const du = vMax * (3 * s * s - 2 * s * s * s);
    return { u, du };
  }
  if (x <= 1 - r2) {
    const areaRamp = 0.5 * vMax * r1;
    const u = areaRamp + vMax * (x - r1);
    return { u, du: vMax };
  }
  const s = (1 - x) / r2;
  const u = 1 - vMax * r2 * (s * s * s - 0.5 * s * s * s * s);
  const du = vMax * (3 * s * s - 2 * s * s * s);
  return { u, du };
}

function evalTrapezoidCurve(tau, rampFrac = 0.14) {
  return evalAsymmetricTrapezoid(tau, rampFrac, rampFrac);
}

/**
 * Deterministic anticipation easing for tense launches / scare reveals:
 * brief preparatory hold (~0.22s, capped at 24% of dt) with subtle restrained weight-shift
 * (<= 4.5cm in world space, zero cartoon overshoot), followed by an incisive launch into cruise/stop.
 */
function evalAnticipationCurve(tau, dt, horizDist = 0) {
  const x = clamp(tau, 0, 1);
  const safeDt = Math.max(0.05, dt);
  const holdFrac = clamp(0.22 / safeDt, 0.06, 0.24);

  if (x < holdFrac) {
    const s = x / holdFrac;
    const sinPi = Math.sin(Math.PI * s);
    const backAmp = horizDist > 0.05 ? Math.min(0.016, 0.045 / horizDist) : 0;
    const u = -backAmp * sinPi * sinPi;
    const du = (-backAmp * Math.PI * Math.sin(2 * Math.PI * s)) / holdFrac;
    return { u, du, holdFrac };
  }

  const w = (x - holdFrac) / Math.max(0.0001, 1 - holdFrac);
  const moveDt = safeDt * (1 - holdFrac);
  const accelFrac = clamp(0.18 / moveDt, 0.08, 0.24);
  const decelFrac = clamp(0.32 / moveDt, 0.14, 0.36);
  const res = evalAsymmetricTrapezoid(w, accelFrac, decelFrac);
  return {
    u: res.u,
    du: res.du / Math.max(0.0001, 1 - holdFrac),
    holdFrac,
  };
}

function evalMotionEasing(tau, dt, easingMode, horizDist = 0) {
  const x = clamp(tau, 0, 1);
  if (easingMode === "linear") {
    return { u: x, du: 1, holdFrac: 0 };
  }
  if (easingMode === "smooth") {
    const u = smootherstep(0, 1, x);
    const du = 30 * x * x * (1 - x) * (1 - x);
    return { u, du, holdFrac: 0 };
  }
  if (easingMode === "anticipation") {
    return evalAnticipationCurve(x, dt, horizDist);
  }
  // Default: "trapezoid" (natural ~0.35s accel/decel + constant cruise speed)
  const rampFrac = dt > 0.05 ? Math.min(0.35, 0.35 / dt) : 0.25;
  const res = evalTrapezoidCurve(x, rampFrac);
  return { u: res.u, du: res.du, holdFrac: 0 };
}

function hashStringToSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

function computeBlinkPulse(localT, duration) {
  if (localT <= 0 || localT >= duration) return 0;
  const u = localT / duration;
  // Natural eyelid asymmetry: quick close (0..0.38), slightly slower open (0.38..1.0)
  if (u < 0.38) {
    return smootherstep(0, 0.38, u);
  }
  return 1 - smootherstep(0.38, 1.0, u);
}

function computeDeterministicBlink(t, seedFraction) {
  const period = 3.1 + seedFraction * 1.4;
  const shifted = t + seedFraction * period;
  const cycleIndex = Math.floor(shifted / period);
  const phase = shifted - cycleIndex * period;
  const primary = computeBlinkPulse(phase, 0.14);

  // Occasional deterministic double-blink (roughly every 4th cycle) for natural facial life
  const doubleSeed = Math.abs(Math.sin((cycleIndex + 1) * 12.9898 + seedFraction * 78.233));
  let secondary = 0;
  if (doubleSeed > 0.76) {
    secondary = computeBlinkPulse(phase - 0.24, 0.12) * 0.85;
  }
  return Math.max(primary, secondary);
}

function sameHeadTrackSpec(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (typeof a === "string" || typeof b === "string") {
    return a === b;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length >= 3 && b.length >= 3) {
    return (
      Math.abs(Number(a[0]) - Number(b[0])) < 1e-4 &&
      Math.abs(Number(a[1]) - Number(b[1])) < 1e-4 &&
      Math.abs(Number(a[2]) - Number(b[2])) < 1e-4
    );
  }
  return false;
}

function findNodeByAliases(root, aliases) {
  if (!Array.isArray(aliases)) return null;
  for (const name of aliases) {
    const exact = root.getObjectByName(name);
    if (exact) return exact;
  }
  const lowerTargets = aliases.map((s) => s.toLowerCase());
  let found = null;
  root.traverse((obj) => {
    if (found) return;
    const objLower = (obj.name || "").toLowerCase();
    for (const target of lowerTargets) {
      if (objLower === target || objLower.endsWith(target)) {
        found = obj;
        break;
      }
    }
  });
  return found;
}

function collectMorphBindings(root, morphMapSpec) {
  const bindings = {};
  const mergedSpec = { ...DEFAULT_MORPH_ALIASES };
  if (morphMapSpec && typeof morphMapSpec === "object") {
    for (const [key, aliases] of Object.entries(morphMapSpec)) {
      if (!Array.isArray(aliases)) continue;
      const base = Array.isArray(mergedSpec[key]) ? mergedSpec[key] : [];
      mergedSpec[key] = [...new Set([...aliases, ...base])];
    }
  }

  for (const [canonicalKey, aliases] of Object.entries(mergedSpec)) {
    const aliasSet = new Set(aliases.map((a) => a.toLowerCase()));
    const matches = [];
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.morphTargetDictionary || !obj.morphTargetInfluences) {
        return;
      }
      for (const [dictName, idx] of Object.entries(obj.morphTargetDictionary)) {
        if (aliasSet.has(dictName.toLowerCase())) {
          matches.push({ mesh: obj, index: idx });
        }
      }
    });
    if (matches.length > 0) {
      bindings[canonicalKey] = matches;
    }
  }

  return bindings;
}

function buildFallbackCharacter(rigType, heightMeters) {
  const root = new THREE.Group();
  root.name = `Fallback_${rigType}`;

  const bodyMat = new THREE.MeshStandardNodeMaterial({
    color: rigType === "quadruped" ? 0x6b533b : 0x5c362c,
    roughness: 0.82,
    metalness: 0.05,
    flatShading: true,
  });
  const accentMat = new THREE.MeshStandardNodeMaterial({
    color: rigType === "quadruped" ? 0x3b2c1e : 0x2a3b4c,
    roughness: 0.85,
    metalness: 0.05,
    flatShading: true,
  });
  const skinMat = new THREE.MeshStandardNodeMaterial({
    color: rigType === "quadruped" ? 0x54402d : 0xd4a482,
    roughness: 0.78,
    metalness: 0.02,
    flatShading: true,
  });
  const eyeMat = new THREE.MeshBasicNodeMaterial({ color: 0x0d0f12 });

  if (rigType === "quadruped") {
    const h = heightMeters || 0.62;
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.26, 0.62), bodyMat);
    torso.position.set(0, h * 0.68, 0);
    root.add(torso);

    const legGeo = new THREE.BoxGeometry(0.08, h * 0.62, 0.08);
    const legOffsets = [
      [-0.1, h * 0.31, 0.22],
      [0.1, h * 0.31, 0.22],
      [-0.1, h * 0.31, -0.22],
      [0.1, h * 0.31, -0.22],
    ];
    for (const [lx, ly, lz] of legOffsets) {
      const leg = new THREE.Mesh(legGeo, accentMat);
      leg.position.set(lx, ly, lz);
      root.add(leg);
    }

    const headPivot = new THREE.Group();
    headPivot.name = "Head";
    headPivot.position.set(0, h * 0.86, 0.32);
    root.add(headPivot);

    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.22), skinMat);
    skull.position.set(0, 0.02, 0.08);
    headPivot.add(skull);

    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.14), accentMat);
    snout.position.set(0, 0.0, 0.22);
    headPivot.add(snout);

    const jawPivot = new THREE.Group();
    jawPivot.name = "Jaw";
    jawPivot.position.set(0, -0.04, 0.14);
    headPivot.add(jawPivot);

    const jawMesh = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.035, 0.12), accentMat);
    jawMesh.position.set(0, -0.01, 0.06);
    jawPivot.add(jawMesh);

    for (const sx of [-0.055, 0.055]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), eyeMat);
      eye.position.set(sx, 0.05, 0.19);
      headPivot.add(eye);
    }
  } else {
    const h = heightMeters || 1.76;
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.34, h * 0.46, 0.2), accentMat);
    legs.position.set(0, h * 0.23, 0);
    root.add(legs);

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, h * 0.34, 0.24), bodyMat);
    torso.position.set(0, h * 0.63, 0);
    root.add(torso);

    const headPivot = new THREE.Group();
    headPivot.name = "Head";
    headPivot.position.set(0, h * 0.83, 0);
    root.add(headPivot);

    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.26, 0.22), skinMat);
    skull.position.set(0, 0.12, 0);
    headPivot.add(skull);

    const jawPivot = new THREE.Group();
    jawPivot.name = "Jaw";
    jawPivot.position.set(0, 0.04, 0.06);
    headPivot.add(jawPivot);

    const mouthMesh = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.022, 0.03), eyeMat);
    mouthMesh.position.set(0, 0, 0.055);
    jawPivot.add(mouthMesh);

    for (const sx of [-0.048, 0.048]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), eyeMat);
      eye.position.set(sx, 0.14, 0.112);
      headPivot.add(eye);
    }
  }

  applyF2FModelStyle(root);
  return root;
}

/**
 * Precompute deterministic segment metadata from keyframes:
 * - Cumulative horizontal distance (for phase-locked zero-slide walk/run)
 * - Clip start times (so gestures always start at frame 0, never mid-clip)
 * - Clean teleport handling
 */
function buildTimelineMeta(rawKeyframes) {
  const keyframes = Array.isArray(rawKeyframes)
    ? [...rawKeyframes].sort((a, b) => Number(a.t ?? 0) - Number(b.t ?? 0))
    : [];

  if (keyframes.length === 0) {
    return {
      keyframes: [
        {
          t: 0,
          position: [0, 0, 0],
          yaw: 0,
          clip: null,
          expression: "neutral",
          headTrack: null,
        },
      ],
      segments: [],
      clipRunStarts: [0],
      totalDist: 0,
    };
  }

  const segments = [];
  let cumDist = 0;
  for (let i = 0; i < keyframes.length - 1; i++) {
    const a = keyframes[i];
    const b = keyframes[i + 1];
    const pA = a.position || [0, 0, 0];
    const pB = b.position || pA;
    const isTeleport = Boolean(b.teleport);
    const dx = pB[0] - pA[0];
    const dy = pB[1] - pA[1];
    const dz = pB[2] - pA[2];
    const horizDist = isTeleport ? 0 : Math.hypot(dx, dz);
    const dt = Math.max(0.0001, Number(b.t ?? 0) - Number(a.t ?? 0));

    segments.push({
      index: i,
      a,
      b,
      t0: Number(a.t ?? 0),
      t1: Number(b.t ?? 0),
      dt,
      pA,
      pB,
      dx,
      dy,
      dz,
      horizDist,
      isMoving: !isTeleport && horizDist > 0.05,
      isTeleport,
      startDist: cumDist,
      endDist: cumDist + horizDist,
      easing: a.easing || (horizDist > 0.05 ? "trapezoid" : "smooth"),
    });

    cumDist += horizDist;
  }

  // Group contiguous moving segments (horizDist > 0.05, no teleport/pause) into continuous
  // centripetal Catmull-Rom spline runs with arc-length tables so NPCs NEVER stop/decel at
  // intermediate waypoints and turn organically along a look-ahead tangent!
  const walkRuns = [];
  const segToRun = new Array(segments.length).fill(null);
  {
    let i = 0;
    while (i < segments.length) {
      if (!segments[i].isMoving) {
        i++;
        continue;
      }
      const startSegIdx = i;
      let endSegIdx = i;
      while (
        endSegIdx + 1 < segments.length &&
        segments[endSegIdx + 1].isMoving &&
        !segments[endSegIdx + 1].a.pause &&
        !segments[endSegIdx + 1].a.teleport
      ) {
        endSegIdx++;
      }

      if (endSegIdx > startSegIdx) {
        const pts = [];
        const times = [];
        for (let k = startSegIdx; k <= endSegIdx + 1; k++) {
          const p = keyframes[k].position || [0, 0, 0];
          pts.push(new THREE.Vector3(Number(p[0]), Number(p[1]), Number(p[2])));
          times.push(Number(keyframes[k].t ?? 0));
        }

        const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal", 0.5);
        const numSegs = pts.length - 1;
        const subPerSeg = 24;
        const sampleS = [0];
        const sampleU = [0];
        const wpArcS = [0];
        let accum = 0;
        let prevPt = pts[0].clone();
        for (let s = 0; s < numSegs; s++) {
          for (let step = 1; step <= subPerSeg; step++) {
            const u = (s + step / subPerSeg) / numSegs;
            const pt = curve.getPoint(u);
            accum += Math.hypot(pt.x - prevPt.x, pt.z - prevPt.z);
            sampleS.push(accum);
            sampleU.push(u);
            prevPt = pt;
          }
          wpArcS.push(accum);
        }
        const totalRunArc = Math.max(0.001, accum);
        const tStart = times[0];
        const tEnd = times[times.length - 1];
        const totalRunDt = Math.max(0.01, tEnd - tStart);

        // Fritsch-Carlson monotone Hermite tangents: 0 at run start/end ONLY, smooth cruise inside!
        const n = times.length;
        const secants = [];
        for (let k = 0; k < n - 1; k++) {
          secants.push((wpArcS[k + 1] - wpArcS[k]) / Math.max(0.0001, times[k + 1] - times[k]));
        }
        const slopes = new Array(n).fill(0);
        for (let k = 1; k < n - 1; k++) {
          const d0 = secants[k - 1];
          const d1 = secants[k];
          if (d0 > 0 && d1 > 0) {
            const dt0 = Math.max(0.0001, times[k] - times[k - 1]);
            const dt1 = Math.max(0.0001, times[k + 1] - times[k]);
            const w1 = 2 * dt1 + dt0;
            const w2 = dt1 + 2 * dt0;
            slopes[k] = (w1 + w2) / (w1 / d0 + w2 / d1);
          }
        }
        for (let k = 0; k < n - 1; k++) {
          const dk = secants[k];
          if (dk <= 1e-6) {
            slopes[k] = 0;
            slopes[k + 1] = 0;
          } else {
            const a = slopes[k] / dk;
            const b = slopes[k + 1] / dk;
            const mag = Math.hypot(a, b);
            if (mag > 3.0) {
              const tau = 3.0 / mag;
              slopes[k] = tau * a * dk;
              slopes[k + 1] = tau * b * dk;
            }
          }
        }

        const run = {
          startSegIdx,
          endSegIdx,
          tStart,
          tEnd,
          totalRunDt,
          times,
          wpArcS,
          slopes,
          curve,
          sampleS,
          sampleU,
          totalRunArc,
          startDist: segments[startSegIdx].startDist,
        };
        walkRuns.push(run);
        for (let s = startSegIdx; s <= endSegIdx; s++) {
          segToRun[s] = run;
        }
      }

      i = endSegIdx + 1;
    }
  }

  // Track when each contiguous clip run began so holding "standing_idle" across 2 stationary keyframes
  // never restarts it, while arriving from locomotion or teleporting starts a fresh arrival pose cleanly.
  const clipRunStarts = [];
  for (let i = 0; i < keyframes.length; i++) {
    const curClip = keyframes[i].clip || null;
    const prevMoved = i > 0 && Boolean(segments[i - 1]?.isMoving);
    const curTeleport = Boolean(keyframes[i].teleport);
    if (
      i === 0 ||
      curClip !== (keyframes[i - 1].clip || null) ||
      keyframes[i].restartClip ||
      curTeleport ||
      (prevMoved && keyframes[i].loop === false)
    ) {
      clipRunStarts.push(Number(keyframes[i].t ?? 0));
    } else {
      clipRunStarts.push(clipRunStarts[i - 1]);
    }
  }

  // Precompute which keyframe boundaries change headTrack for smooth look-at blending
  const headTrackChanges = keyframes.map((kf, i) => {
    if (i === 0) return false;
    if (kf.teleport) return false;
    return !sameHeadTrackSpec(keyframes[i - 1].headTrack, kf.headTrack);
  });

  return {
    keyframes,
    segments,
    walkRuns,
    segToRun,
    clipRunStarts,
    headTrackChanges,
    totalDist: cumDist,
  };
}

function mapRunArcToU(run, targetS) {
  const sClamped = clamp(targetS, 0, run.totalRunArc);
  const arr = run.sampleS;
  let lo = 0;
  let hi = arr.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= sClamped) lo = mid;
    else hi = mid;
  }
  const span = Math.max(1e-6, arr[hi] - arr[lo]);
  return lerp(run.sampleU[lo], run.sampleU[hi], clamp((sClamped - arr[lo]) / span, 0, 1));
}

function evalRunHermite(run, t) {
  const { times, wpArcS, slopes } = run;
  let k = 0;
  for (let i = 0; i < times.length - 1; i++) {
    if (t >= times[i] && t <= times[i + 1]) {
      k = i;
      break;
    }
  }
  const h = Math.max(0.0001, times[k + 1] - times[k]);
  const u = clamp((t - times[k]) / h, 0, 1);
  const u2 = u * u;
  const u3 = u2 * u;
  const s =
    (2 * u3 - 3 * u2 + 1) * wpArcS[k] +
    (u3 - 2 * u2 + u) * h * slopes[k] +
    (-2 * u3 + 3 * u2) * wpArcS[k + 1] +
    (u3 - u2) * h * slopes[k + 1];
  const speed = Math.max(
    0,
    ((6 * u2 - 6 * u) / h) * wpArcS[k] +
      (3 * u2 - 4 * u + 1) * slopes[k] +
      ((-6 * u2 + 6 * u) / h) * wpArcS[k + 1] +
      (3 * u2 - 2 * u) * slopes[k + 1]
  );
  return { s: clamp(s, 0, run.totalRunArc), speed };
}

function evaluateTimeline(meta, t, forwardSign = 1) {
  const { keyframes, segments, clipRunStarts, totalDist } = meta;

  if (keyframes.length === 1 || t <= Number(keyframes[0].t ?? 0)) {
    const kf = keyframes[0];
    return {
      kfIndex: 0,
      prevKf: kf,
      nextKf: kf,
      prevClipStart: clipRunStarts[0],
      curClipStart: clipRunStarts[0],
      destClipStart: clipRunStarts[0],
      timeSinceKf: Math.max(0, t - Number(kf.t ?? 0)),
      timeToNextKf: Infinity,
      segDt: 0,
      isMovingSeg: false,
      prevSegMoving: false,
      nextSegMoving: false,
      anticipationHoldSec: 0,
      position: [...(kf.position || [0, 0, 0])],
      yaw: kf.yaw ?? 0,
      speed: 0,
      cumDist: 0,
      alpha: 0,
      autoLocomotion: kf.autoLocomotion !== false,
      activeClipName: kf.clip || null,
      prevClipName: kf.clip || null,
      destClipName: kf.clip || null,
      activeClipOffset: Number(kf.clipOffset || 0),
      prevClipOffset: Number(kf.clipOffset || 0),
      destClipOffset: Number(kf.clipOffset || 0),
      activeLoop: kf.loop !== false,
      prevLoop: kf.loop !== false,
      destLoop: kf.loop !== false,
      isTeleportFrame: false,
    };
  }

  const lastIdx = keyframes.length - 1;
  const lastKf = keyframes[lastIdx];
  if (t >= Number(lastKf.t ?? 0)) {
    const prevIdx = Math.max(0, lastIdx - 1);
    const prevKf = keyframes[prevIdx];
    return {
      kfIndex: lastIdx,
      prevKf,
      nextKf: lastKf,
      prevClipStart: clipRunStarts[prevIdx],
      curClipStart: clipRunStarts[lastIdx],
      destClipStart: clipRunStarts[lastIdx],
      timeSinceKf: Math.max(0, t - Number(lastKf.t ?? 0)),
      timeToNextKf: Infinity,
      segDt: 0,
      isMovingSeg: false,
      prevSegMoving: segments.length > 0 ? segments[segments.length - 1].isMoving : false,
      nextSegMoving: false,
      anticipationHoldSec: 0,
      position: [...(lastKf.position || [0, 0, 0])],
      yaw: lastKf.yaw ?? 0,
      speed: 0,
      cumDist: totalDist,
      alpha: 1,
      autoLocomotion: lastKf.autoLocomotion !== false,
      activeClipName: lastKf.clip || null,
      prevClipName: prevKf.clip || null,
      destClipName: lastKf.clip || null,
      activeClipOffset: Number(lastKf.clipOffset || 0),
      prevClipOffset: Number(prevKf.clipOffset || 0),
      destClipOffset: Number(lastKf.clipOffset || 0),
      activeLoop: lastKf.loop !== false,
      prevLoop: prevKf.loop !== false,
      destLoop: lastKf.loop !== false,
      isTeleportFrame: Boolean(lastKf.teleport),
    };
  }

  // Locate active segment
  let seg = segments[segments.length - 1];
  for (let i = 0; i < segments.length; i++) {
    if (t >= segments[i].t0 && t <= segments[i].t1) {
      seg = segments[i];
      break;
    }
  }

  const i = seg.index;
  const prevIdx = Math.max(0, i - 1);
  const nextIdx = Math.min(lastIdx, i + 1);
  const priorKf = keyframes[prevIdx];
  const prevSegMoving = i > 0 ? segments[i - 1].isMoving : false;
  const nextSegMoving = i + 1 < segments.length ? segments[i + 1].isMoving : false;
  const tau = clamp((t - seg.t0) / seg.dt, 0, 1);

  if (seg.isTeleport) {
    // Hold at A cleanly until reaching B's exact timestamp (handled on next segment / >= t1)
    return {
      kfIndex: i,
      prevKf: priorKf,
      nextKf: seg.a,
      prevClipStart: clipRunStarts[prevIdx],
      curClipStart: clipRunStarts[i],
      destClipStart: clipRunStarts[i],
      timeSinceKf: Math.max(0, t - seg.t0),
      timeToNextKf: Math.max(0, seg.t1 - t),
      segDt: seg.dt,
      isMovingSeg: false,
      prevSegMoving,
      nextSegMoving: false,
      anticipationHoldSec: 0,
      position: [...seg.pA],
      yaw: seg.a.yaw ?? 0,
      speed: 0,
      cumDist: seg.startDist,
      alpha: 0,
      autoLocomotion: seg.a.autoLocomotion !== false,
      activeClipName: seg.a.clip || null,
      prevClipName: priorKf.clip || null,
      destClipName: seg.a.clip || null,
      activeClipOffset: Number(seg.a.clipOffset || 0),
      prevClipOffset: Number(priorKf.clipOffset || 0),
      destClipOffset: Number(seg.a.clipOffset || 0),
      activeLoop: seg.a.loop !== false,
      prevLoop: priorKf.loop !== false,
      destLoop: seg.a.loop !== false,
      isTeleportFrame: Boolean(seg.a.teleport),
    };
  }

  const activeRun = meta.segToRun ? meta.segToRun[i] : null;
  let pos;
  let speed;
  let cumDist;
  let anticipationHoldSec = 0;
  let yaw = lerpAngle(seg.a.yaw ?? 0, seg.b.yaw ?? seg.a.yaw ?? 0, tau);
  let bankRoll = 0;
  let clampedU = tau;

  if (activeRun) {
    const rh = evalRunHermite(activeRun, t);
    speed = rh.speed;
    const sCur = rh.s;
    const uCur = mapRunArcToU(activeRun, sCur);
    const pCur = activeRun.curve.getPoint(uCur);
    pos = [pCur.x, pCur.y, pCur.z];
    cumDist = activeRun.startDist + sCur;
    clampedU = clamp(sCur / Math.max(0.001, activeRun.totalRunArc), 0, 1);

    // Organic look-ahead tangent (~0.55 m ahead on spline) — ZERO on-spot pivot turns!
    const lookAheadS = Math.min(activeRun.totalRunArc, sCur + 0.55);
    const uAhead = mapRunArcToU(activeRun, lookAheadS);
    const pAhead = activeRun.curve.getPoint(uAhead);
    let tx = pAhead.x - pCur.x;
    let tz = pAhead.z - pCur.z;
    if (Math.hypot(tx, tz) < 0.05) {
      const tan = activeRun.curve.getTangent(uCur);
      tx = tan.x;
      tz = tan.z;
    }
    const rawTravelYaw = Math.atan2(tx, tz);
    const travelYaw = forwardSign < 0 ? rawTravelYaw + Math.PI : rawTravelYaw;
    const turnIn = smoothstep(0, Math.min(0.45, activeRun.totalRunDt * 0.18), t - activeRun.tStart);
    const turnOut = smoothstep(
      Math.max(activeRun.tStart, activeRun.tEnd - Math.min(0.45, activeRun.totalRunDt * 0.18)),
      activeRun.tEnd,
      t
    );
    const runStartYaw = keyframes[activeRun.startSegIdx].yaw ?? travelYaw;
    const runEndYaw = keyframes[activeRun.endSegIdx + 1].yaw ?? travelYaw;
    yaw = lerpAngle(lerpAngle(runStartYaw, travelYaw, turnIn), runEndYaw, turnOut);

    // Subtle lateral lean/bank into curves proportional to speed * curvature
    const dsCurv = 0.35;
    const uPrev = mapRunArcToU(activeRun, Math.max(0, sCur - dsCurv));
    const uNext = mapRunArcToU(activeRun, Math.min(activeRun.totalRunArc, sCur + dsCurv));
    const tPrev = activeRun.curve.getTangent(uPrev);
    const tNext = activeRun.curve.getTangent(uNext);
    const yPrev = Math.atan2(tPrev.x, tPrev.z);
    const yNext = Math.atan2(tNext.x, tNext.z);
    let dY = ((yNext - yPrev + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (dY < -Math.PI) dY += Math.PI * 2;
    const curvature = dY / Math.max(0.1, dsCurv * 2);
    bankRoll = clamp(speed * curvature * 0.04, -0.06, 0.06);
  } else {
    const eased = evalMotionEasing(tau, seg.dt, seg.easing, seg.horizDist);
    clampedU = clamp(eased.u, 0, 1);
    pos = [
      lerp(seg.pA[0], seg.pB[0], eased.u),
      lerp(seg.pA[1], seg.pB[1], clampedU),
      lerp(seg.pA[2], seg.pB[2], eased.u),
    ];
    speed = (seg.horizDist / seg.dt) * Math.max(0, eased.du);
    cumDist = seg.startDist + seg.horizDist * clampedU;
    anticipationHoldSec = eased.holdFrac * seg.dt;

    // Yaw calculation: auto-face travel direction when moving meaningfully, unless disabled
    yaw = lerpAngle(seg.a.yaw ?? 0, seg.b.yaw ?? seg.a.yaw ?? 0, clampedU);
    const allowAutoTurn = seg.a.autoTurn !== false && seg.horizDist > 0.2;
    if (allowAutoTurn) {
      const rawTravelYaw = Math.atan2(seg.dx, seg.dz);
      const travelYaw = forwardSign < 0 ? rawTravelYaw + Math.PI : rawTravelYaw;
      const moveStartT = seg.t0 + anticipationHoldSec;
      const moveSpan = Math.max(0.05, seg.t1 - moveStartT);
      const turnIn = smoothstep(0, Math.min(0.45, moveSpan * 0.25), t - moveStartT);
      const turnOut = smoothstep(
        Math.max(moveStartT, seg.t1 - Math.min(0.45, moveSpan * 0.25)),
        seg.t1,
        t
      );
      const startYaw = seg.a.yaw ?? travelYaw;
      const endYaw = seg.b.yaw ?? travelYaw;
      const midYaw = lerpAngle(startYaw, travelYaw, turnIn);
      yaw = lerpAngle(midYaw, endYaw, turnOut);
    }
  }

  return {
    kfIndex: i,
    prevKf: seg.a,
    nextKf: seg.b,
    prevClipStart: clipRunStarts[prevIdx],
    curClipStart: clipRunStarts[i],
    destClipStart: clipRunStarts[nextIdx],
    timeSinceKf: Math.max(0, t - seg.t0),
    timeToNextKf: Math.max(0, seg.t1 - t),
    segDt: seg.dt,
    isMovingSeg: seg.isMoving,
    prevSegMoving,
    nextSegMoving,
    anticipationHoldSec,
    position: pos,
    yaw,
    bankRoll,
    speed,
    cumDist,
    alpha: clampedU,
    autoLocomotion: seg.a.autoLocomotion !== false,
    activeClipName: seg.a.clip || null,
    prevClipName: priorKf.clip || null,
    destClipName: seg.b.clip || null,
    activeClipOffset: Number(seg.a.clipOffset || 0),
    prevClipOffset: Number(priorKf.clipOffset || 0),
    destClipOffset: Number(seg.b.clipOffset || 0),
    activeLoop: seg.a.loop !== false,
    prevLoop: priorKf.loop !== false,
    destLoop: seg.b.loop !== false,
    isTeleportFrame: Boolean(seg.a.teleport),
  };
}

function evalClipTime(localT, duration, loop) {
  const safeDur = Math.max(0.01, duration);
  if (!loop) {
    return clamp(localT, 0, Math.max(0, safeDur - 0.001));
  }
  const m = localT % safeDur;
  return m < 0 ? m + safeDur : m;
}

export async function createCharacterActor({
  scene,
  actorSpec,
  catalogEntry,
}) {
  const loader = new GLTFLoader();
  const rigType = catalogEntry?.rigType || "humanoid";
  const heightMeters = Number(
    catalogEntry?.heightMeters || (rigType === "quadruped" ? 0.62 : 1.76)
  );
  const forwardSign = catalogEntry?.forwardAxis === "-z" ? -1 : 1;
  const seedFraction = hashStringToSeed(actorSpec.id || "actor");

  let root = null;
  let embeddedAnimations = [];

  if (catalogEntry?.file) {
    try {
      const gltf = await loader.loadAsync(catalogEntry.file);
      root = SkeletonUtils.clone(gltf.scene);
      embeddedAnimations = Array.isArray(gltf.animations) ? gltf.animations : [];
      applyF2FModelStyle(root);
    } catch {
      root = buildFallbackCharacter(rigType, heightMeters);
    }
  } else {
    root = buildFallbackCharacter(rigType, heightMeters);
  }

  root.name = `Actor_${actorSpec.id}`;
  scene.add(root);

  // Snapshot every bone's exact rest pose once at load so out-of-order seek() never leaks
  // previous-frame post-mixer mutations (Look-At / Jaw / partial clips) -> guarantees max_diff === 0.
  const boneRestPoses = [];
  root.traverse((obj) => {
    if (obj.isBone) {
      boneRestPoses.push({
        bone: obj,
        pos: obj.position.clone(),
        quat: obj.quaternion.clone(),
        scale: obj.scale.clone(),
      });
    }
  });

  const mixer = new THREE.AnimationMixer(root);
  const actionsByName = new Map();

  // Map embedded animations
  if (catalogEntry?.embeddedClips && embeddedAnimations.length > 0) {
    for (const [logicalName, aliases] of Object.entries(catalogEntry.embeddedClips)) {
      const aliasLower = aliases.map((a) => a.toLowerCase());
      const clip = embeddedAnimations.find((c) =>
        aliasLower.some((al) => c.name.toLowerCase() === al || c.name.toLowerCase().includes(al))
      );
      if (clip) {
        const action = mixer.clipAction(clip);
        action.play();
        action.enabled = false;
        action.setEffectiveWeight(0);
        actionsByName.set(logicalName, { action, duration: Math.max(0.01, clip.duration) });
      }
    }
  }

  // Load optional external shared clips
  if (catalogEntry?.clips) {
    for (const [logicalName, clipUrl] of Object.entries(catalogEntry.clips)) {
      try {
        const clipGltf = await loader.loadAsync(clipUrl);
        if (clipGltf.animations && clipGltf.animations.length > 0) {
          const clip = clipGltf.animations[0];
          const action = mixer.clipAction(clip);
          action.play();
          action.enabled = false;
          action.setEffectiveWeight(0);
          actionsByName.set(logicalName, { action, duration: Math.max(0.01, clip.duration) });
        }
      } catch {
        // Optional clip not present yet; skip safely
      }
    }
  }

  // Bind any direct heroClips[] animation names from gltf.animations if not already mapped via embeddedClips
  const heroClipsSpec = Array.isArray(actorSpec.heroClips)
    ? actorSpec.heroClips
        .filter((hc) => hc && typeof hc === "object")
        .map((hc) => {
          const start = Number(hc.start ?? 0);
          const end = Math.max(start, Number(hc.end ?? start));
          return {
            start,
            end,
            clip: typeof hc.clip === "string" ? hc.clip : null,
            anchorSocket: typeof hc.anchorSocket === "string" ? hc.anchorSocket : null,
            position:
              Array.isArray(hc.position) && hc.position.length >= 3
                ? [Number(hc.position[0]), Number(hc.position[1]), Number(hc.position[2])]
                : null,
            yaw:
              hc.yaw !== undefined && hc.yaw !== null && Number.isFinite(Number(hc.yaw))
                ? Number(hc.yaw)
                : null,
            offset:
              Array.isArray(hc.offset) && hc.offset.length >= 3
                ? [Number(hc.offset[0]), Number(hc.offset[1]), Number(hc.offset[2])]
                : null,
            yawOffset: Number(hc.yawOffset ?? 0) || 0,
            blendIn: Math.max(0, Number(hc.blendIn ?? 0.3)),
            blendOut: Math.max(0, Number(hc.blendOut ?? 0.35)),
            loop: Boolean(hc.loop),
            expression: typeof hc.expression === "string" ? hc.expression : null,
            headTrack: hc.headTrack !== undefined ? hc.headTrack : undefined,
          };
        })
        .sort((a, b) => a.start - b.start)
    : [];

  for (let i = 0; i < heroClipsSpec.length; i++) {
    const clipName = heroClipsSpec[i].clip;
    if (!clipName || actionsByName.has(clipName) || embeddedAnimations.length === 0) continue;
    const lowerTarget = clipName.toLowerCase();
    const matchedClip =
      embeddedAnimations.find((c) => (c.name || "").toLowerCase() === lowerTarget) ||
      embeddedAnimations.find((c) => (c.name || "").toLowerCase().includes(lowerTarget));
    if (matchedClip) {
      const action = mixer.clipAction(matchedClip);
      action.play();
      action.enabled = false;
      action.setEffectiveWeight(0);
      actionsByName.set(clipName, { action, duration: Math.max(0.01, matchedClip.duration) });
    }
  }

  // Locomotion configuration (catalog-driven with safe defaults)
  const locoCfg = catalogEntry?.locomotion || {};
  const walkClipKey =
    locoCfg.walkClip ||
    (actionsByName.has("walk_slow")
      ? "walk_slow"
      : actionsByName.has("dog_walk")
      ? "dog_walk"
      : null);
  const runClipKey = locoCfg.runClip || (actionsByName.has("run") ? "run" : null);
  const idleClipKey =
    locoCfg.idleClip ||
    (actionsByName.has("standing_idle")
      ? "standing_idle"
      : actionsByName.has("dog_idle")
      ? "dog_idle"
      : null);
  const walkStrideMeters = Math.max(0.25, Number(locoCfg.walkStrideMeters ?? 1.66));
  const runStrideMeters = Math.max(0.4, Number(locoCfg.runStrideMeters ?? 2.45));
  const runThresholdMps = Number(locoCfg.runThresholdMps ?? 2.4);
  const moveThresholdMps = Number(locoCfg.moveThresholdMps ?? 0.08);
  const clipBlendSec = Math.max(0.05, Number(locoCfg.blendSec ?? 0.28));

  // Native vehicle segments (seated | exiting_car | entering_car) for NPCs
  const vehicleSegments = Array.isArray(actorSpec.vehicleSegments)
    ? actorSpec.vehicleSegments
        .filter((vs) => vs && typeof vs === "object" && vs.vehicle && vs.state)
        .map((vs) => {
          const start = Number(vs.start ?? 0);
          const end = Math.max(start + 0.01, Number(vs.end ?? start));
          const state =
            vs.state === "exiting_car" || vs.state === "entering_car"
              ? vs.state
              : "seated";
          const seat = vs.seat === "passenger" ? "passenger" : "driver";
          return {
            start,
            end,
            state,
            vehicle: String(vs.vehicle),
            seat,
            clip: typeof vs.clip === "string" && vs.clip.length > 0 ? vs.clip : null,
            doorCurve: Array.isArray(vs.doorCurve) ? vs.doorCurve : null,
            blendIn: Math.max(0, Number(vs.blendIn ?? 0.25)),
            blendOut: Math.max(0, Number(vs.blendOut ?? 0.25)),
          };
        })
        .sort((a, b) => a.start - b.start)
    : [];

  function resolveVehicleClipEntry(logicalKey, aliases) {
    if (actionsByName.has(logicalKey)) {
      return { key: logicalKey, entry: actionsByName.get(logicalKey) };
    }
    for (const al of aliases) {
      if (actionsByName.has(al)) {
        return { key: al, entry: actionsByName.get(al) };
      }
    }
    if (embeddedAnimations.length > 0) {
      const lowerAliases = aliases.map((s) => s.toLowerCase());
      const matched =
        embeddedAnimations.find((c) => lowerAliases.includes((c.name || "").toLowerCase())) ||
        embeddedAnimations.find((c) =>
          lowerAliases.some((al) => (c.name || "").toLowerCase().includes(al))
        );
      if (matched) {
        const action = mixer.clipAction(matched);
        action.play();
        action.enabled = false;
        action.setEffectiveWeight(0);
        const entry = { action, duration: Math.max(0.01, matched.duration) };
        actionsByName.set(logicalKey, entry);
        return { key: logicalKey, entry };
      }
    }
    return { key: null, entry: null };
  }

  const drivingClipInfo =
    vehicleSegments.length > 0
      ? resolveVehicleClipEntry("driving", ["driving", "Driving", "drive", "seated"])
      : { key: null, entry: null };
  const sittingPassengerClipInfo =
    vehicleSegments.length > 0
      ? resolveVehicleClipEntry("sitting_passenger", [
          "Sitting_Passenger",
          "sitting_passenger",
          "passenger_idle",
        ])
      : { key: null, entry: null };
  const exitingClipInfo =
    vehicleSegments.length > 0
      ? resolveVehicleClipEntry("exiting_car", ["exiting_car", "Exiting Car", "exit_car", "exiting"])
      : { key: null, entry: null };
  const enteringClipInfo =
    vehicleSegments.length > 0
      ? resolveVehicleClipEntry("entering_car", ["entering_car", "Entering Car", "enter_car", "entering"])
      : { key: null, entry: null };

  // Also bind any direct clip name declared on vehicleSegments[].clip
  for (let i = 0; i < vehicleSegments.length; i++) {
    const clipName = vehicleSegments[i].clip;
    if (clipName && !actionsByName.has(clipName)) {
      resolveVehicleClipEntry(clipName, [clipName]);
    }
  }

  const locomotionClipKeys = new Set([walkClipKey, runClipKey].filter(Boolean));
  const timelineMeta = buildTimelineMeta(actorSpec.keyframes);

  const headBone = findNodeByAliases(root, [
    ...(Array.isArray(catalogEntry?.bones?.head) ? catalogEntry.bones.head : []),
    ...DEFAULT_BONE_ALIASES.head,
  ]);
  const neckBone = findNodeByAliases(root, [
    ...(Array.isArray(catalogEntry?.bones?.neck) ? catalogEntry.bones.neck : []),
    ...DEFAULT_BONE_ALIASES.neck,
  ]);
  const jawBone = findNodeByAliases(root, [
    ...(Array.isArray(catalogEntry?.bones?.jaw) ? catalogEntry.bones.jaw : []),
    ...DEFAULT_BONE_ALIASES.jaw,
  ]);
  const hipsBone = findNodeByAliases(root, [
    "mixamorig9:Hips",
    "mixamorig:Hips",
    "mixamorigHips",
    "Hips",
    "Pelvis",
  ]);
  const leftFootBone = findNodeByAliases(root, [
    "mixamorig9:LeftFoot",
    "mixamorig:LeftFoot",
    "mixamorigLeftFoot",
    "LeftFoot",
  ]);
  const rightFootBone = findNodeByAliases(root, [
    "mixamorig9:RightFoot",
    "mixamorig:RightFoot",
    "mixamorigRightFoot",
    "RightFoot",
  ]);
  const morphBindings = collectMorphBindings(root, catalogEntry?.morphTargets);

  const baseHeadQuat = headBone ? headBone.quaternion.clone() : new THREE.Quaternion();
  const baseNeckQuat = neckBone ? neckBone.quaternion.clone() : new THREE.Quaternion();
  const baseJawRotX = jawBone ? jawBone.rotation.x : 0;

  const maxYawRad = THREE.MathUtils.degToRad(catalogEntry?.headTrackLimitsDeg?.maxYaw ?? 50);
  const maxPitchRad = THREE.MathUtils.degToRad(catalogEntry?.headTrackLimitsDeg?.maxPitch ?? 22);

  const tmpWorldPos = new THREE.Vector3();
  const tmpTargetPos = new THREE.Vector3();
  const tmpLocalTarget = new THREE.Vector3();
  const tmpLocalHead = new THREE.Vector3();
  const tmpHeadEuler = new THREE.Euler(0, 0, 0, "YXZ");
  const tmpDeltaWorld = new THREE.Quaternion();
  const tmpParentWorld = new THREE.Quaternion();
  const tmpBoneWorld = new THREE.Quaternion();
  const tmpNewWorld = new THREE.Quaternion();
  const tmpRootWorldQuat = new THREE.Quaternion();
  const tmpRootWorldQuatInv = new THREE.Quaternion();
  const tmpHeroSocketPos = new THREE.Vector3();
  const tmpHeroSocketQuat = new THREE.Quaternion();
  const tmpHeroAnchorPos = new THREE.Vector3();
  const tmpHeroEuler = new THREE.Euler(0, 0, 0, "YXZ");
  const tmpVehA = new THREE.Vector3();
  const tmpVehB = new THREE.Vector3();
  const tmpVehC = new THREE.Vector3();
  const tmpVehDelta = new THREE.Vector3();

  function resetAllBonesToRest() {
    for (let i = 0; i < boneRestPoses.length; i++) {
      const bp = boneRestPoses[i];
      bp.bone.position.copy(bp.pos);
      bp.bone.quaternion.copy(bp.quat);
      bp.bone.scale.copy(bp.scale);
    }
  }

  function invalidateMixerBindings() {
    if (Array.isArray(mixer._bindings)) {
      for (let i = 0; i < mixer._bindings.length; i++) {
        const pm = mixer._bindings[i];
        if (pm?.buffer && pm.valueSize > 0) {
          pm.buffer[pm.valueSize] = Number.NaN;
          pm.buffer[pm.valueSize * 2] = Number.NaN;
        }
      }
    }
  }

  function disableAllActions() {
    for (const entry of actionsByName.values()) {
      entry.action.enabled = false;
      entry.action.setEffectiveWeight(0);
    }
  }

  function rotateLocalXZ(yaw, lx, lz, outVec) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    outVec.set(lx * c + lz * s, 0, -lx * s + lz * c);
    return outVec;
  }

  function translateBoneWorldDelta(bone, deltaWorldVec) {
    if (!bone || !bone.parent) return;
    bone.parent.updateMatrixWorld(true);
    bone.getWorldPosition(tmpVehA);
    tmpVehA.add(deltaWorldVec);
    bone.parent.worldToLocal(tmpVehA);
    bone.position.copy(tmpVehA);
    bone.updateMatrixWorld(true);
  }

  function sampleClipHipsRootPos(entry, clipTime, outVec) {
    if (!entry || !hipsBone) return false;
    resetAllBonesToRest();
    invalidateMixerBindings();
    disableAllActions();
    entry.action.enabled = true;
    entry.action.setEffectiveWeight(1.0);
    entry.action.time = clamp(clipTime, 0, entry.duration);
    mixer.update(0);
    root.updateMatrixWorld(true);
    hipsBone.getWorldPosition(outVec);
    return true;
  }

  // Pre-measure Hips root-motion anchors once at load time (only if actor uses vehicleSegments)
  let restHipsY = heightMeters * 0.54;
  let restHipsRootX = 0;
  let restHipsRootZ = 0;
  const exitStartHipsPos = new THREE.Vector3(0, restHipsY, 0);
  const exitEndHipsPos = new THREE.Vector3(0, restHipsY, 0);
  const enterStartHipsPos = new THREE.Vector3(0, restHipsY, 0);
  const enterEndHipsPos = new THREE.Vector3(0, restHipsY, 0);
  const customStartHipsByClip = new Map();
  const exitMaxClipT = exitingClipInfo.entry ? Math.min(3.45, exitingClipInfo.entry.duration) : 3.45;
  const enterMinClipT = 0.4;
  const enterMaxClipT = enteringClipInfo.entry ? Math.min(4.2, enteringClipInfo.entry.duration) : 4.2;

  if (vehicleSegments.length > 0 && hipsBone) {
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
    root.updateMatrixWorld(true);
    hipsBone.getWorldPosition(tmpVehA);
    if (tmpVehA.y > 0.2) restHipsY = tmpVehA.y;
    restHipsRootX = tmpVehA.x;
    restHipsRootZ = tmpVehA.z;
    exitStartHipsPos.set(restHipsRootX, restHipsY, restHipsRootZ);
    exitEndHipsPos.set(restHipsRootX, restHipsY, restHipsRootZ);
    enterStartHipsPos.set(restHipsRootX, restHipsY, restHipsRootZ);
    enterEndHipsPos.set(restHipsRootX, restHipsY, restHipsRootZ);

    if (exitingClipInfo.entry) {
      sampleClipHipsRootPos(exitingClipInfo.entry, 0.0, exitStartHipsPos);
      sampleClipHipsRootPos(exitingClipInfo.entry, exitMaxClipT, exitEndHipsPos);
    }
    if (enteringClipInfo.entry) {
      sampleClipHipsRootPos(enteringClipInfo.entry, enterMinClipT, enterStartHipsPos);
      sampleClipHipsRootPos(enteringClipInfo.entry, enterMaxClipT, enterEndHipsPos);
    }
    for (let i = 0; i < vehicleSegments.length; i++) {
      const clipName = vehicleSegments[i].clip;
      if (clipName && !customStartHipsByClip.has(clipName) && actionsByName.has(clipName)) {
        const startVec = new THREE.Vector3(restHipsRootX, restHipsY, restHipsRootZ);
        sampleClipHipsRootPos(actionsByName.get(clipName), 0.0, startVec);
        customStartHipsByClip.set(clipName, startVec);
      }
    }
    resetAllBonesToRest();
    invalidateMixerBindings();
    disableAllActions();
    root.updateMatrixWorld(true);
  }

  function getHipsWorldPosition(outVec) {
    if (!outVec) return false;
    root.updateMatrixWorld(true);
    if (hipsBone) {
      hipsBone.getWorldPosition(outVec);
    } else {
      root.getWorldPosition(outVec);
      outVec.y += heightMeters * 0.54;
    }
    return true;
  }

  function setMorph(key, value) {
    const list = morphBindings[key];
    if (!list) return false;
    const clamped = clamp(value, 0, 1);
    for (const item of list) {
      item.mesh.morphTargetInfluences[item.index] = clamped;
    }
    return true;
  }

  function applyWorldSpaceBoneTurn(bone, yawRad, pitchRad, actorWorldQuat, actorWorldQuatInv) {
    if (!bone || !bone.parent) return;
    // Build delta rotation in actor's upright space, then transform into world space
    tmpHeadEuler.set(pitchRad, yawRad, 0, "YXZ");
    tmpDeltaWorld.setFromEuler(tmpHeadEuler);
    tmpDeltaWorld.premultiply(actorWorldQuat);
    tmpDeltaWorld.multiply(actorWorldQuatInv);

    bone.parent.getWorldQuaternion(tmpParentWorld);
    bone.getWorldQuaternion(tmpBoneWorld);
    tmpNewWorld.copy(tmpDeltaWorld).multiply(tmpBoneWorld);
    bone.quaternion.copy(tmpParentWorld.invert().multiply(tmpNewWorld));
    bone.updateMatrixWorld(true);
  }

  function computeLookAnglesForSpec(spec, cameraWorldPos) {
    if (!spec) {
      return { yaw: 0, pitch: 0, active: 0 };
    }
    if (spec === "camera" && cameraWorldPos) {
      tmpTargetPos.copy(cameraWorldPos);
    } else if (Array.isArray(spec) && spec.length >= 3) {
      tmpTargetPos.set(Number(spec[0]), Number(spec[1]), Number(spec[2]));
    } else if (cameraWorldPos) {
      tmpTargetPos.copy(cameraWorldPos);
    } else {
      return { yaw: 0, pitch: 0, active: 0 };
    }

    tmpLocalTarget.copy(tmpTargetPos);
    root.worldToLocal(tmpLocalTarget);

    const dx = tmpLocalTarget.x - tmpLocalHead.x;
    const dy = tmpLocalTarget.y - tmpLocalHead.y;
    const dz = (tmpLocalTarget.z - tmpLocalHead.z) * forwardSign;
    const horiz = Math.max(0.001, Math.hypot(dx, dz));

    return {
      yaw: clamp(Math.atan2(dx * forwardSign, dz), -maxYawRad, maxYawRad),
      pitch: clamp(-Math.atan2(dy, horiz), -maxPitchRad, maxPitchRad),
      active: 1,
    };
  }

  function getHeadTrackBoundaryHalfWin(boundaryIndex) {
    const { segments } = timelineMeta;
    const halfMax = HEAD_TRACK_TRANSITION_SEC * 0.5;
    const prevDt = boundaryIndex > 0 && segments[boundaryIndex - 1]
      ? segments[boundaryIndex - 1].dt
      : Infinity;
    const nextDt = boundaryIndex < segments.length && segments[boundaryIndex]
      ? segments[boundaryIndex].dt
      : Infinity;
    return Math.min(halfMax, prevDt * 0.45, nextDt * 0.45);
  }

  function evaluateContinuousHeadTrack(t, cameraWorldPos) {
    const { keyframes, headTrackChanges } = timelineMeta;
    const count = keyframes.length;
    if (count === 0) {
      return { yaw: 0, pitch: 0, active: 0 };
    }
    if (count === 1 || t <= Number(keyframes[0].t ?? 0)) {
      return computeLookAnglesForSpec(keyframes[0].headTrack, cameraWorldPos);
    }

    // Find active keyframe index k such that kf[k].t <= t < kf[k+1].t (or last index)
    let k = count - 1;
    for (let i = 0; i < count - 1; i++) {
      if (t >= Number(keyframes[i].t ?? 0) && t < Number(keyframes[i + 1].t ?? 0)) {
        k = i;
        break;
      }
    }

    const curT = Number(keyframes[k].t ?? 0);

    // Check left boundary (entering kf[k] from kf[k-1]): w in [0.5, 1.0]
    if (k > 0 && headTrackChanges[k]) {
      const halfWin = getHeadTrackBoundaryHalfWin(k);
      if (halfWin > 0.005 && t - curT < halfWin) {
        const w = smootherstep(curT - halfWin, curT + halfWin, t);
        const a = computeLookAnglesForSpec(keyframes[k - 1].headTrack, cameraWorldPos);
        const b = computeLookAnglesForSpec(keyframes[k].headTrack, cameraWorldPos);
        return {
          yaw: clamp(lerp(a.yaw, b.yaw, w), -maxYawRad, maxYawRad),
          pitch: clamp(lerp(a.pitch, b.pitch, w), -maxPitchRad, maxPitchRad),
          active: lerp(a.active, b.active, w),
        };
      }
    }

    // Check right boundary (approaching kf[k+1] from kf[k]): w in [0.0, 0.5]
    if (k + 1 < count && headTrackChanges[k + 1]) {
      const nextT = Number(keyframes[k + 1].t ?? 0);
      const halfWin = getHeadTrackBoundaryHalfWin(k + 1);
      if (halfWin > 0.005 && nextT - t < halfWin) {
        const w = smootherstep(nextT - halfWin, nextT + halfWin, t);
        const a = computeLookAnglesForSpec(keyframes[k].headTrack, cameraWorldPos);
        const b = computeLookAnglesForSpec(keyframes[k + 1].headTrack, cameraWorldPos);
        return {
          yaw: clamp(lerp(a.yaw, b.yaw, w), -maxYawRad, maxYawRad),
          pitch: clamp(lerp(a.pitch, b.pitch, w), -maxPitchRad, maxPitchRad),
          active: lerp(a.active, b.active, w),
        };
      }
    }

    return computeLookAnglesForSpec(keyframes[k].headTrack, cameraWorldPos);
  }

  function addClipWeight(weightsMap, clipKey, weight, clipTime) {
    if (!clipKey || weight <= 0.0005) return;
    const entry = actionsByName.get(clipKey);
    if (!entry) return;
    const existing = weightsMap.get(clipKey);
    if (existing) {
      existing.weight += weight;
      if (weight > existing.maxWeight) {
        existing.time = clipTime;
        existing.maxWeight = weight;
      }
    } else {
      weightsMap.set(clipKey, {
        entry,
        weight,
        time: clipTime,
        maxWeight: weight,
      });
    }
  }

  function resolveStationaryKey(rawKey) {
    return rawKey && !locomotionClipKeys.has(rawKey)
      ? rawKey
      : idleClipKey || rawKey;
  }

  function evaluateActiveHeroClip(t, basePos, baseYaw, resolveSocketWorld) {
    if (heroClipsSpec.length === 0) return null;
    let best = null;
    let bestWeight = 0;

    for (let i = 0; i < heroClipsSpec.length; i++) {
      const hc = heroClipsSpec[i];
      if (t < hc.start - hc.blendIn || t > hc.end + hc.blendOut) continue;
      const wIn =
        hc.blendIn > 1e-5
          ? smoothstep(hc.start - hc.blendIn, hc.start, t)
          : t >= hc.start
          ? 1
          : 0;
      const wOut =
        hc.blendOut > 1e-5
          ? 1 - smoothstep(hc.end, hc.end + hc.blendOut, t)
          : t <= hc.end
          ? 1
          : 0;
      const w = clamp(wIn * wOut, 0, 1);
      if (w > bestWeight) {
        bestWeight = w;
        best = hc;
      }
    }

    if (!best || bestWeight <= 0.0005) return null;

    let hasAnchorPos = false;
    let hasAnchorYaw = false;
    tmpHeroAnchorPos.set(basePos[0], basePos[1], basePos[2]);
    let anchorYaw = baseYaw;

    if (
      best.anchorSocket &&
      typeof resolveSocketWorld === "function" &&
      resolveSocketWorld(best.anchorSocket, tmpHeroSocketPos, tmpHeroSocketQuat)
    ) {
      tmpHeroEuler.setFromQuaternion(tmpHeroSocketQuat, "YXZ");
      const socketYaw = tmpHeroEuler.y;
      tmpHeroAnchorPos.copy(tmpHeroSocketPos);
      if (best.offset) {
        const c = Math.cos(socketYaw);
        const s = Math.sin(socketYaw);
        tmpHeroAnchorPos.x += best.offset[0] * c + best.offset[2] * s;
        tmpHeroAnchorPos.y += best.offset[1];
        tmpHeroAnchorPos.z += -best.offset[0] * s + best.offset[2] * c;
      }
      anchorYaw = socketYaw + best.yawOffset;
      hasAnchorPos = true;
      hasAnchorYaw = true;
    } else {
      if (best.yaw !== null) {
        anchorYaw = best.yaw + best.yawOffset;
        hasAnchorYaw = true;
      } else if (Math.abs(best.yawOffset) > 1e-5) {
        anchorYaw = baseYaw + best.yawOffset;
        hasAnchorYaw = true;
      }
      if (best.position) {
        tmpHeroAnchorPos.set(best.position[0], best.position[1], best.position[2]);
        if (best.offset) {
          const c = Math.cos(anchorYaw);
          const s = Math.sin(anchorYaw);
          tmpHeroAnchorPos.x += best.offset[0] * c + best.offset[2] * s;
          tmpHeroAnchorPos.y += best.offset[1];
          tmpHeroAnchorPos.z += -best.offset[0] * s + best.offset[2] * c;
        }
        hasAnchorPos = true;
      }
    }

    return {
      hc: best,
      weight: bestWeight,
      hasAnchorPos,
      hasAnchorYaw,
      anchorPos: tmpHeroAnchorPos,
      anchorYaw,
    };
  }

  return {
    id: actorSpec.id,
    root,
    vehicleSegments,
    getHipsWorldPosition,
    update(
      frameIndex,
      t,
      lipsyncActor,
      cameraWorldPos,
      resolveSocketWorld = null,
      overrideState = null,
      vehicleRigContext = null
    ) {
      if (vehicleRigContext?.segment && vehicleRigContext?.vehicle && !overrideState) {
        const seg = vehicleRigContext.segment;
        const veh = vehicleRigContext.vehicle;
        const u = clamp(Number(vehicleRigContext.u ?? 0), 0, 1);
        const isPassenger = seg.seat === "passenger";
        const vehGroundY = Number(veh.position?.[1] ?? 0);
        const vehYaw = Number(veh.yaw ?? 0);
        const vehFwdSign = veh.forwardAxis === "+z" ? 1 : -1;
        const seatBodyYaw = vehYaw + (vehFwdSign > 0 ? 0 : Math.PI);
        const seatHips = veh.seatHipsWorldPos || [
          Number(veh.position?.[0] ?? 0),
          vehGroundY + 0.565,
          Number(veh.position?.[2] ?? 0),
        ];
        const seatHipsX = Number(seatHips[0]);
        const seatHipsY = Number(seatHips[1]);
        const seatHipsZ = Number(seatHips[2]);
        const floorClearanceY = Number(veh.floorClearanceY ?? 0.4);

        resetAllBonesToRest();
        disableAllActions();
        invalidateMixerBindings();

        let activeKey = null;
        let activeEntry = null;
        let activeTime = 0;

        if (seg.state === "seated") {
          root.position.set(seatHipsX, vehGroundY, seatHipsZ);
          root.rotation.set(0, seatBodyYaw, 0);
          // Passenger NEVER plays "driving" — exclusively sitting_passenger (fallback standing_idle)
          const seatedInfo = seg.clip && actionsByName.has(seg.clip)
            ? { key: seg.clip, entry: actionsByName.get(seg.clip) }
            : isPassenger
            ? sittingPassengerClipInfo.entry
              ? sittingPassengerClipInfo
              : idleClipKey && actionsByName.has(idleClipKey)
              ? { key: idleClipKey, entry: actionsByName.get(idleClipKey) }
              : { key: null, entry: null }
            : drivingClipInfo;
          if (seatedInfo.entry) {
            activeKey = seatedInfo.key;
            activeEntry = seatedInfo.entry;
            activeTime = evalClipTime(Math.max(0, t - seg.start), activeEntry.duration, true);
            activeEntry.action.enabled = true;
            activeEntry.action.setEffectiveWeight(1.0);
            activeEntry.action.time = activeTime;
            mixer.update(0);
          }
          root.updateMatrixWorld(true);
          if (hipsBone) {
            hipsBone.getWorldPosition(tmpVehA);
            tmpVehDelta.set(seatHipsX - tmpVehA.x, seatHipsY - tmpVehA.y, seatHipsZ - tmpVehA.z);
            translateBoneWorldDelta(hipsBone, tmpVehDelta);
          }
          // Floor clearance safety guard for feet above vehicle floor
          if (leftFootBone || rightFootBone) {
            let minFootY = Infinity;
            if (leftFootBone) {
              leftFootBone.getWorldPosition(tmpVehA);
              minFootY = Math.min(minFootY, tmpVehA.y);
            }
            if (rightFootBone) {
              rightFootBone.getWorldPosition(tmpVehB);
              minFootY = Math.min(minFootY, tmpVehB.y);
            }
            const targetFloorY = vehGroundY + floorClearanceY;
            if (minFootY < targetFloorY && Number.isFinite(minFootY)) {
              const lift = Math.min(0.28, targetFloorY - minFootY);
              root.position.y += lift;
              root.updateMatrixWorld(true);
            }
          }
        } else if (seg.state === "exiting_car") {
          const exitClipT = lerp(0.0, exitMaxClipT, u);
          const customExitInfo =
            seg.clip && actionsByName.has(seg.clip)
              ? { key: seg.clip, entry: actionsByName.get(seg.clip) }
              : exitingClipInfo;
          const startHips =
            (seg.clip && customStartHipsByClip.get(seg.clip)) || exitStartHipsPos;
          const isHeroExitClip = Boolean(seg.clip && seg.clip.startsWith("Hero_"));
          const exitDropY = isHeroExitClip
            ? lerp(seatHipsY - startHips.y, 0.0, smoothstep(0.0, 0.35, u))
            : lerp(
                seatHipsY - startHips.y,
                0.0,
                smoothstep(1.15, 1.75, exitClipT)
              );
          if (customExitInfo.entry) {
            activeKey = customExitInfo.key;
            activeEntry = customExitInfo.entry;
            const durCap = seg.clip ? activeEntry.duration : exitMaxClipT;
            const tClip = lerp(0.0, durCap, u);
            activeTime = clamp(tClip, 0, activeEntry.duration);
            activeEntry.action.enabled = true;
            activeEntry.action.setEffectiveWeight(1.0);
            activeEntry.action.time = activeTime;
            mixer.update(0);
          }

          rotateLocalXZ(seatBodyYaw, startHips.x, startHips.z, tmpVehA);
          const exitAnchorX = seatHipsX - tmpVehA.x;
          const exitAnchorZ = seatHipsZ - tmpVehA.z;

          if (!isPassenger) {
            root.position.set(exitAnchorX, vehGroundY + exitDropY, exitAnchorZ);
            root.rotation.set(0, seatBodyYaw, 0);
            root.updateMatrixWorld(true);
          } else {
            // Mirror exit lateral path cleanly to +X passenger side (no negative scale on SkinnedMesh)
            root.position.set(exitAnchorX, vehGroundY + exitDropY, exitAnchorZ);
            root.rotation.set(0, seatBodyYaw, 0);
            root.updateMatrixWorld(true);
            if (hipsBone) {
              hipsBone.getWorldPosition(tmpVehB);
              const rightX = Math.cos(seatBodyYaw);
              const rightZ = -Math.sin(seatBodyYaw);
              const dx = tmpVehB.x - seatHipsX;
              const dz = tmpVehB.z - seatHipsZ;
              const latProj = dx * rightX + dz * rightZ;
              tmpVehDelta.set(-2 * latProj * rightX, 0, -2 * latProj * rightZ);
              root.position.add(tmpVehDelta);
              root.rotation.set(0, seatBodyYaw, 0);
              root.updateMatrixWorld(true);
            }
          }
        } else if (seg.state === "entering_car") {
          const enterClipT = lerp(enterMinClipT, enterMaxClipT, u);
          const enterDropY = lerp(
            0.0,
            seatHipsY - enterEndHipsPos.y,
            smoothstep(2.28, 2.95, enterClipT)
          );
          const customEnterInfo =
            seg.clip && actionsByName.has(seg.clip)
              ? { key: seg.clip, entry: actionsByName.get(seg.clip) }
              : enteringClipInfo;
          if (customEnterInfo.entry) {
            activeKey = customEnterInfo.key;
            activeEntry = customEnterInfo.entry;
            const tClip = seg.clip ? lerp(0.0, activeEntry.duration, u) : enterClipT;
            activeTime = clamp(tClip, 0, activeEntry.duration);
            activeEntry.action.enabled = true;
            activeEntry.action.setEffectiveWeight(1.0);
            activeEntry.action.time = activeTime;
            mixer.update(0);
          }

          const enterRootYaw = isPassenger
            ? seatBodyYaw + Math.PI * 0.5
            : seatBodyYaw - Math.PI * 0.5;
          rotateLocalXZ(enterRootYaw, enterEndHipsPos.x, enterEndHipsPos.z, tmpVehA);
          const enterAnchorX = seatHipsX - tmpVehA.x;
          const enterAnchorZ = seatHipsZ - tmpVehA.z;

          root.position.set(enterAnchorX, vehGroundY + enterDropY, enterAnchorZ);
          root.rotation.set(0, enterRootYaw, 0);
          root.updateMatrixWorld(true);
        }

        // Apply optional deterministic blinking & lip-sync inside vehicle
        const blink = computeDeterministicBlink(t, seedFraction);
        setMorph("eyeBlinkL", blink);
        setMorph("eyeBlinkR", blink);
        const rawMouthOpen =
          lipsyncActor && Array.isArray(lipsyncActor.mouthOpen)
            ? clamp(Number(lipsyncActor.mouthOpen[frameIndex] || 0), 0, 1)
            : 0;
        const mouthDrive =
          rawMouthOpen > 0.01 ? clamp(Math.pow(rawMouthOpen, 0.85) * 1.08, 0, 1) : 0;
        setMorph("mouthOpen", mouthDrive);

        root.updateMatrixWorld(true);
        if (headBone) {
          headBone.getWorldPosition(tmpWorldPos);
        } else {
          tmpWorldPos.set(root.position.x, root.position.y + heightMeters * 0.9, root.position.z);
        }
        return {
          id: actorSpec.id,
          position: [
            Math.round(root.position.x * 1000) / 1000,
            Math.round(root.position.y * 1000) / 1000,
            Math.round(root.position.z * 1000) / 1000,
          ],
          yaw: Math.round(root.rotation.y * 1000) / 1000,
          speedMps: 0,
          activeClip: activeKey,
          vehicleState: seg.state,
          vehicleId: seg.vehicle,
          seat: seg.seat,
          visible: Boolean(root.visible),
          isHeroClip: false,
          isLocomotionClip: false,
          locoWeight: 0,
          isTeleport: false,
          strideMeters: walkStrideMeters,
          clipDuration: activeEntry ? Math.round(activeEntry.duration * 1000) / 1000 : null,
          clipTime: activeEntry ? Math.round(activeTime * 1000) / 1000 : null,
          isSpeaking: mouthDrive > 0.04,
          headWorldPos: [
            Math.round(tmpWorldPos.x * 1000) / 1000,
            Math.round(tmpWorldPos.y * 1000) / 1000,
            Math.round(tmpWorldPos.z * 1000) / 1000,
          ],
          torsoWorldPos: [
            Math.round(root.position.x * 1000) / 1000,
            Math.round((root.position.y + heightMeters * 0.55) * 1000) / 1000,
            Math.round(root.position.z * 1000) / 1000,
          ],
        };
      }

      if (overrideState) {
        if (Array.isArray(overrideState.position)) {
          root.position.set(
            Number(overrideState.position[0] ?? root.position.x),
            Number(overrideState.position[1] ?? root.position.y),
            Number(overrideState.position[2] ?? root.position.z)
          );
        }
        if (Number.isFinite(overrideState.yaw)) {
          root.rotation.set(0, Number(overrideState.yaw), 0);
        }
        if (overrideState.visible !== undefined) {
          root.visible = Boolean(overrideState.visible);
        }

        // Reset bones to exact rest pose before evaluating override clip
        for (let i = 0; i < boneRestPoses.length; i++) {
          const bp = boneRestPoses[i];
          bp.bone.position.copy(bp.pos);
          bp.bone.quaternion.copy(bp.quat);
          bp.bone.scale.copy(bp.scale);
        }
        for (const entry of actionsByName.values()) {
          entry.action.enabled = false;
          entry.action.setEffectiveWeight(0);
        }

        const overrideClipKey = overrideState.clip || null;
        const overrideEntry = overrideClipKey ? actionsByName.get(overrideClipKey) : null;
        let overrideClipTime = null;
        if (overrideEntry) {
          if (overrideClipKey === walkClipKey && walkStrideMeters > 0) {
            overrideClipTime = evalClipTime(
              (Math.max(0, Number(overrideState.cumDist || 0)) / walkStrideMeters) *
                overrideEntry.duration,
              overrideEntry.duration,
              true
            );
          } else if (overrideClipKey === runClipKey && runStrideMeters > 0) {
            overrideClipTime = evalClipTime(
              (Math.max(0, Number(overrideState.cumDist || 0)) / runStrideMeters) *
                overrideEntry.duration,
              overrideEntry.duration,
              true
            );
          } else {
            overrideClipTime = evalClipTime(
              Math.max(0, Number(overrideState.clipTime || 0)),
              overrideEntry.duration,
              true
            );
          }
          if (Array.isArray(mixer._bindings)) {
            for (let i = 0; i < mixer._bindings.length; i++) {
              const pm = mixer._bindings[i];
              if (pm?.buffer && pm.valueSize > 0) {
                pm.buffer[pm.valueSize] = Number.NaN;
                pm.buffer[pm.valueSize * 2] = Number.NaN;
              }
            }
          }
          overrideEntry.action.enabled = true;
          overrideEntry.action.setEffectiveWeight(1.0);
          overrideEntry.action.time = overrideClipTime;
          mixer.update(0);
        }

        root.updateMatrixWorld(true);
        if (headBone) {
          headBone.getWorldPosition(tmpWorldPos);
        } else {
          tmpWorldPos.set(
            root.position.x,
            root.position.y + heightMeters * 0.9,
            root.position.z
          );
        }
        return {
          id: actorSpec.id,
          position: [
            Math.round(root.position.x * 1000) / 1000,
            Math.round(root.position.y * 1000) / 1000,
            Math.round(root.position.z * 1000) / 1000,
          ],
          yaw: Math.round(root.rotation.y * 1000) / 1000,
          speedMps: 0,
          activeClip: overrideEntry ? overrideClipKey : null,
          visible: Boolean(root.visible),
          isHeroClip: false,
          isLocomotionClip: Boolean(
            overrideEntry && (overrideClipKey === walkClipKey || overrideClipKey === runClipKey)
          ),
          locoWeight:
            overrideEntry && (overrideClipKey === walkClipKey || overrideClipKey === runClipKey)
              ? 1
              : 0,
          isTeleport: false,
          strideMeters: overrideClipKey === runClipKey ? runStrideMeters : walkStrideMeters,
          clipDuration: overrideEntry
            ? Math.round(overrideEntry.duration * 1000) / 1000
            : null,
          clipTime:
            overrideClipTime !== null ? Math.round(overrideClipTime * 1000) / 1000 : null,
          isSpeaking: false,
          headWorldPos: [
            Math.round(tmpWorldPos.x * 1000) / 1000,
            Math.round(tmpWorldPos.y * 1000) / 1000,
            Math.round(tmpWorldPos.z * 1000) / 1000,
          ],
          torsoWorldPos: [
            Math.round(root.position.x * 1000) / 1000,
            Math.round((root.position.y + heightMeters * 0.55) * 1000) / 1000,
            Math.round(root.position.z * 1000) / 1000,
          ],
        };
      }

      const state = evaluateTimeline(timelineMeta, t, forwardSign);
      const hero = evaluateActiveHeroClip(t, state.position, state.yaw, resolveSocketWorld);

      if (hero && hero.hasAnchorPos) {
        root.position.set(
          lerp(state.position[0], hero.anchorPos.x, hero.weight),
          lerp(state.position[1], hero.anchorPos.y, hero.weight),
          lerp(state.position[2], hero.anchorPos.z, hero.weight)
        );
      } else {
        root.position.set(state.position[0], state.position[1], state.position[2]);
      }

      const bankRoll = Number(state.bankRoll || 0);
      if (hero && hero.hasAnchorYaw) {
        root.rotation.set(0, lerpAngle(state.yaw, hero.anchorYaw, hero.weight), 0, "YXZ");
      } else {
        root.rotation.set(0, state.yaw, bankRoll, "YXZ");
      }

      // Reset all bones to exact rest pose before evaluating clips (zero state leak across frames)
      for (let i = 0; i < boneRestPoses.length; i++) {
        const bp = boneRestPoses[i];
        bp.bone.position.copy(bp.pos);
        bp.bone.quaternion.copy(bp.quat);
        bp.bone.scale.copy(bp.scale);
      }

      // Layer 1: Deterministic skeletal clip evaluation (zero crossFadeTo / zero delta)
      for (const entry of actionsByName.values()) {
        entry.action.enabled = false;
        entry.action.setEffectiveWeight(0);
      }

      const activeWeights = new Map();

      // Resolve stationary / gesture clips (if a stationary keyframe left "walk_slow" or "run",
      // automatically settle into idleClip so the actor never moonwalks in place!)
      const stationaryClipKey = resolveStationaryKey(state.activeClipName);
      const prevStationaryKey = resolveStationaryKey(state.prevClipName);
      const destStationaryKey = resolveStationaryKey(state.destClipName);

      // Determine locomotion weight with time-gated smooth crossfade (prevents arm/pose pops!)
      const walkEntry = walkClipKey ? actionsByName.get(walkClipKey) : null;
      const runEntry = runClipKey ? actionsByName.get(runClipKey) : null;
      const canAutoLoco = state.autoLocomotion && Boolean(walkEntry);
      let locoWeight = 0;
      const moveDuration = Math.max(0.05, state.segDt - state.anticipationHoldSec);
      const rampDur = Math.min(clipBlendSec, Math.max(0.12, moveDuration * 0.34));
      if (canAutoLoco && state.isMovingSeg) {
        const speedWeight = smoothstep(moveThresholdMps * 0.5, moveThresholdMps * 2.4, state.speed);
        const timeSinceMoveStart = Math.max(0, state.timeSinceKf - state.anticipationHoldSec);
        const rampIn = state.prevSegMoving
          ? 1.0
          : smootherstep(0, rampDur, timeSinceMoveStart);
        const rampOut = state.nextSegMoving
          ? 1.0
          : smootherstep(0, rampDur, state.timeToNextKf);
        locoWeight = speedWeight * rampIn * rampOut;
      }
      const poseWeight = 1 - locoWeight;

      // 1A. Locomotion layer (phase-locked strictly to cumulative world distance -> zero foot sliding!)
      if (locoWeight > 0.0005 && walkEntry) {
        const runFactor = runEntry
          ? smoothstep(runThresholdMps * 0.78, runThresholdMps * 1.25, state.speed)
          : 0;
        const wWalk = locoWeight * (1 - runFactor);
        const wRun = locoWeight * runFactor;

        if (wWalk > 0.0005) {
          const walkTime = evalClipTime(
            (state.cumDist / walkStrideMeters) * walkEntry.duration,
            walkEntry.duration,
            true
          );
          addClipWeight(activeWeights, walkClipKey, wWalk, walkTime);
        }
        if (wRun > 0.0005 && runEntry) {
          const runTime = evalClipTime(
            (state.cumDist / runStrideMeters) * runEntry.duration,
            runEntry.duration,
            true
          );
          addClipWeight(activeWeights, runClipKey, wRun, runTime);
        }
      }

      // 1B. Stationary / Gesture layer (clip-local time + seamless departure, arrival & pose-to-pose blend)
      if (poseWeight > 0.0005) {
        const curEntry = stationaryClipKey ? actionsByName.get(stationaryClipKey) : null;
        const prevEntry = prevStationaryKey ? actionsByName.get(prevStationaryKey) : null;
        const destEntry = destStationaryKey ? actionsByName.get(destStationaryKey) : null;

        if (state.isMovingSeg) {
          // Departure pose: if actor was holding a prior gesture right before walking, ease out of it
          const usePrevForDepart =
            !state.prevSegMoving &&
            state.kfIndex > 0 &&
            !state.isTeleportFrame &&
            prevEntry &&
            prevStationaryKey !== stationaryClipKey;
          const departKey = usePrevForDepart ? prevStationaryKey : stationaryClipKey;
          const departEntry = usePrevForDepart ? prevEntry : curEntry;
          const departTime = departEntry
            ? evalClipTime(
                Math.max(
                  0,
                  t - (usePrevForDepart ? state.prevClipStart : state.curClipStart)
                ) + (usePrevForDepart ? state.prevClipOffset : state.activeClipOffset),
                departEntry.duration,
                usePrevForDepart ? state.prevLoop : state.activeLoop
              )
            : 0;

          // Arrival pose: during deceleration into a stationary keyframe, settle directly into
          // the destination keyframe's pose so there is zero snap at the exact arrival frame!
          if (!state.nextSegMoving && destEntry && destStationaryKey !== departKey) {
            const arriveShare = smootherstep(0.32, 0.68, state.alpha);
            const destTime = evalClipTime(
              Math.max(0, t - state.destClipStart) + state.destClipOffset,
              destEntry.duration,
              state.destLoop
            );
            if (departEntry) {
              addClipWeight(activeWeights, departKey, poseWeight * (1 - arriveShare), departTime);
            }
            addClipWeight(activeWeights, destStationaryKey, poseWeight * arriveShare, destTime);
          } else if (!state.nextSegMoving && destEntry) {
            const destTime = evalClipTime(
              Math.max(0, t - state.destClipStart) + state.destClipOffset,
              destEntry.duration,
              state.destLoop
            );
            addClipWeight(activeWeights, destStationaryKey, poseWeight, destTime);
          } else if (departEntry) {
            addClipWeight(activeWeights, departKey, poseWeight, departTime);
          }
        } else {
          // Pure stationary segment (or final keyframe hold)
          const effectiveBlend =
            state.segDt > 0.01
              ? Math.min(clipBlendSec, Math.max(0.08, state.segDt * 0.65))
              : clipBlendSec;

          // Only crossfade from prevStationaryKey when transitioning directly between two stationary
          // poses (when arriving from locomotion, rampOut already converged cleanly into stationaryClipKey!)
          const isStationaryPoseSwap =
            !state.prevSegMoving &&
            state.kfIndex > 0 &&
            stationaryClipKey &&
            prevStationaryKey &&
            stationaryClipKey !== prevStationaryKey &&
            !state.isTeleportFrame &&
            state.timeSinceKf < effectiveBlend;

          if (isStationaryPoseSwap && curEntry && prevEntry) {
            const blend = smootherstep(0, effectiveBlend, state.timeSinceKf);
            const curTime = evalClipTime(
              Math.max(0, t - state.curClipStart) + state.activeClipOffset,
              curEntry.duration,
              state.activeLoop
            );
            const prevTime = evalClipTime(
              Math.max(0, t - state.prevClipStart) + state.prevClipOffset,
              prevEntry.duration,
              state.prevLoop
            );
            addClipWeight(activeWeights, prevStationaryKey, poseWeight * (1 - blend), prevTime);
            addClipWeight(activeWeights, stationaryClipKey, poseWeight * blend, curTime);
          } else if (curEntry) {
            const curTime = evalClipTime(
              Math.max(0, t - state.curClipStart) + state.activeClipOffset,
              curEntry.duration,
              state.activeLoop
            );
            addClipWeight(activeWeights, stationaryClipKey, poseWeight, curTime);
          }
        }
      }

      // 1C. Optional Hero Clip layer (anchored to socket/pose, deterministically blended against base locomotion/gestures)
      if (hero && hero.weight > 0.0005) {
        const baseScale = clamp(1 - hero.weight, 0, 1);
        for (const [clipKey, item] of activeWeights.entries()) {
          item.weight *= baseScale;
          if (item.weight <= 0.0005) {
            activeWeights.delete(clipKey);
          }
        }
        const resolvedHeroKey =
          hero.hc.clip && actionsByName.has(hero.hc.clip)
            ? hero.hc.clip
            : idleClipKey || (actionsByName.has("standing_idle") ? "standing_idle" : null);
        const heroEntry = resolvedHeroKey ? actionsByName.get(resolvedHeroKey) : null;
        if (heroEntry) {
          const rawLocalT = t - hero.hc.start;
          const dur = Math.max(0.01, heroEntry.duration);
          const heroTime = hero.hc.loop
            ? ((rawLocalT % dur) + dur) % dur
            : clamp(rawLocalT, 0, Math.max(0, dur - 1e-4));
          addClipWeight(activeWeights, resolvedHeroKey, hero.weight, heroTime);
        }
      }

      // Apply normalized clip weights and evaluate pose synchronously at delta = 0
      let totalW = 0;
      for (const item of activeWeights.values()) {
        totalW += item.weight;
      }
      if (totalW > 0.0005) {
        // Invalidate Three.js PropertyMixer two-frame diff cache so post-mixer bone edits
        // (Look-At / Jaw) NEVER cause PropertyMixer.apply() to skip writing the evaluated clip pose.
        if (Array.isArray(mixer._bindings)) {
          for (let i = 0; i < mixer._bindings.length; i++) {
            const pm = mixer._bindings[i];
            if (pm?.buffer && pm.valueSize > 0) {
              pm.buffer[pm.valueSize] = Number.NaN;
              pm.buffer[pm.valueSize * 2] = Number.NaN;
            }
          }
        }
        for (const item of activeWeights.values()) {
          item.entry.action.enabled = true;
          item.entry.action.setEffectiveWeight(item.weight / totalW);
          item.entry.action.time = item.time;
        }
        mixer.update(0);
      } else {
        // Subtle procedural idle breathing when using fallback or un-animated static GLB
        root.position.y += Math.sin(t * 2.2 + seedFraction * 6.28) * 0.008;
      }

      root.updateMatrixWorld(true);

      // Layer 3: Expressions, Blinking, and Audio/Synthetic Lip-Sync
      const rawMouthOpen =
        lipsyncActor && Array.isArray(lipsyncActor.mouthOpen)
          ? clamp(Number(lipsyncActor.mouthOpen[frameIndex] || 0), 0, 1)
          : 0;
      // Gentle perceptual boost makes both real Whisper and synthetic mute envelopes visually legible
      const mouthDrive =
        rawMouthOpen > 0.01 ? clamp(Math.pow(rawMouthOpen, 0.85) * 1.08, 0, 1) : 0;

      const exprA =
        EXPRESSION_PRESETS[state.prevKf?.expression || "neutral"] || EXPRESSION_PRESETS.neutral;
      const exprB =
        EXPRESSION_PRESETS[state.nextKf?.expression || "neutral"] || EXPRESSION_PRESETS.neutral;
      const exprAlpha = smootherstep(0, 1, state.alpha);
      const heroExpr =
        hero && hero.weight > 0.5 && hero.hc.expression && EXPRESSION_PRESETS[hero.hc.expression]
          ? EXPRESSION_PRESETS[hero.hc.expression]
          : null;
      const outBrowDown = heroExpr
        ? heroExpr.browDown
        : lerp(exprA.browDown, exprB.browDown, exprAlpha);
      const outBrowUp = heroExpr
        ? heroExpr.browUp
        : lerp(exprA.browUp, exprB.browUp, exprAlpha);
      const baseMouthTense = heroExpr
        ? heroExpr.mouthTense
        : lerp(exprA.mouthTense, exprB.mouthTense, exprAlpha);
      setMorph("browDown", outBrowDown);
      setMorph("browUp", outBrowUp);
      setMorph("mouthTense", baseMouthTense * (1 - mouthDrive * 0.45));

      const blink = computeDeterministicBlink(t, seedFraction);
      const hasBlinkL = setMorph("eyeBlinkL", blink);
      const hasBlinkR = setMorph("eyeBlinkR", blink);
      const hasBlinkMorph = hasBlinkL || hasBlinkR;

      const appliedMouthMorph = setMorph("mouthOpen", mouthDrive);

      // Fallback chain + expressive speech micro-nod and subtle blink/breathing head life
      let speechPitchAccent = 0;
      let speechYawAccent = 0;
      if (appliedMouthMorph) {
        if (mouthDrive > 0.05) {
          speechPitchAccent = mouthDrive * 0.02 * Math.sin(t * 10.5 + seedFraction * 6.28);
        }
      } else if (jawBone) {
        const maxJawRad = rigType === "quadruped" ? 0.38 : 0.26;
        jawBone.rotation.x = baseJawRotX + mouthDrive * maxJawRad;
        if (mouthDrive > 0.04) {
          speechPitchAccent = mouthDrive * 0.032 * Math.sin(t * 11.2 + seedFraction * 6.28);
          speechYawAccent = mouthDrive * 0.016 * Math.sin(t * 5.9 + seedFraction * 12.56);
        }
      } else if (mouthDrive > 0.03) {
        // Expressive fallback for characters without morph targets or jaw bone
        speechPitchAccent =
          mouthDrive * (0.042 + 0.052 * Math.sin(t * 11.5 + seedFraction * 6.28));
        speechYawAccent = mouthDrive * 0.026 * Math.sin(t * 6.3 + seedFraction * 12.56);
      }

      // Subtle deterministic facial/blink micro-life when character lacks eyelid Shape Keys
      const lifePitchAccent = hasBlinkMorph
        ? 0
        : blink * 0.014 + Math.sin(t * 1.45 + seedFraction * 9.42) * 0.008;
      const lifeYawAccent = hasBlinkMorph
        ? 0
        : Math.sin(t * 0.72 + seedFraction * 15.7) * 0.01;

      // Layer 2: Continuous Neck (35%) + Head (65%) Tracking (post-mixer, zero-snap 0.35s blend)
      if (headBone) {
        if (actionsByName.size === 0) {
          headBone.quaternion.copy(baseHeadQuat);
          if (neckBone) neckBone.quaternion.copy(baseNeckQuat);
        }

        root.getWorldQuaternion(tmpRootWorldQuat);
        tmpRootWorldQuatInv.copy(tmpRootWorldQuat).invert();

        headBone.getWorldPosition(tmpWorldPos);
        tmpLocalHead.copy(tmpWorldPos);
        root.worldToLocal(tmpLocalHead);

        const look =
          hero && hero.weight > 0.5 && hero.hc.headTrack !== undefined
            ? computeLookAnglesForSpec(hero.hc.headTrack, cameraWorldPos)
            : evaluateContinuousHeadTrack(t, cameraWorldPos);
        const totalYaw = clamp(
          look.yaw + speechYawAccent + lifeYawAccent,
          -maxYawRad,
          maxYawRad
        );
        const totalPitch = clamp(
          look.pitch + speechPitchAccent + lifePitchAccent,
          -maxPitchRad,
          maxPitchRad
        );

        if (Math.abs(totalYaw) > 0.0005 || Math.abs(totalPitch) > 0.0005) {
          if (neckBone && neckBone !== headBone) {
            applyWorldSpaceBoneTurn(
              neckBone,
              totalYaw * 0.35,
              totalPitch * 0.35,
              tmpRootWorldQuat,
              tmpRootWorldQuatInv
            );
            applyWorldSpaceBoneTurn(
              headBone,
              totalYaw * 0.65,
              totalPitch * 0.65,
              tmpRootWorldQuat,
              tmpRootWorldQuatInv
            );
          } else {
            applyWorldSpaceBoneTurn(
              headBone,
              totalYaw,
              totalPitch,
              tmpRootWorldQuat,
              tmpRootWorldQuatInv
            );
          }
        }
      }

      root.updateMatrixWorld(true);

      let dominantClip = null;
      let dominantW = -1;
      let dominantItem = null;
      for (const [k, item] of activeWeights.entries()) {
        if (item.weight > dominantW) {
          dominantW = item.weight;
          dominantClip = k;
          dominantItem = item;
        }
      }

      const dominantActionEntry = dominantClip ? actionsByName.get(dominantClip) : null;
      if (headBone) {
        headBone.getWorldPosition(tmpWorldPos);
      } else {
        tmpWorldPos.set(
          root.position.x,
          root.position.y + heightMeters * 0.9,
          root.position.z
        );
      }

      return {
        id: actorSpec.id,
        position: [
          Math.round(root.position.x * 1000) / 1000,
          Math.round(root.position.y * 1000) / 1000,
          Math.round(root.position.z * 1000) / 1000,
        ],
        yaw: Math.round(root.rotation.y * 1000) / 1000,
        speedMps: Math.round(state.speed * 100) / 100,
        activeClip: dominantClip,
        visible: Boolean(root.visible),
        isHeroClip: Boolean(hero && hero.weight > 0.5),
        isLocomotionClip: Boolean(
          dominantClip && (dominantClip === walkClipKey || dominantClip === runClipKey)
        ),
        locoWeight: Math.round(locoWeight * 1000) / 1000,
        isTeleport: Boolean(state.isTeleportFrame),
        strideMeters: dominantClip === runClipKey ? runStrideMeters : walkStrideMeters,
        clipDuration: dominantActionEntry
          ? Math.round(dominantActionEntry.duration * 1000) / 1000
          : null,
        clipTime:
          dominantItem && Number.isFinite(dominantItem.time)
            ? Math.round(dominantItem.time * 1000) / 1000
            : null,
        isSpeaking: mouthDrive > 0.04,
        headWorldPos: [
          Math.round(tmpWorldPos.x * 1000) / 1000,
          Math.round(tmpWorldPos.y * 1000) / 1000,
          Math.round(tmpWorldPos.z * 1000) / 1000,
        ],
        torsoWorldPos: [
          Math.round(root.position.x * 1000) / 1000,
          Math.round((root.position.y + heightMeters * 0.55) * 1000) / 1000,
          Math.round(root.position.z * 1000) / 1000,
        ],
      };
    },
    dispose() {
      mixer.stopAllAction();
      root.traverse((obj) => {
        if (obj.isMesh) {
          obj.geometry?.dispose?.();
          if (Array.isArray(obj.material)) {
            for (const m of obj.material) m?.dispose?.();
          } else {
            obj.material?.dispose?.();
          }
        }
      });
    },
  };
}
