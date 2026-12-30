import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  EPISODE_PRESETS,
  MOOD_PRESETS,
  applyF2FModelStyle,
  configureRenderer,
  createFlashlight,
  createPostPipeline,
  createVolumetricBeamMesh,
  setupLightingAndAtmosphere,
} from "./style-preset.mjs";
import { createPhoneScreenController } from "./phone-screen.mjs";
import { createPovCameraController } from "./pov-camera.mjs";
import { createPovBodyController } from "./pov-body.mjs";
import { createPovHandsController } from "./pov-hands.mjs";
import { createCharacterActor } from "./character-rig.mjs";
import { createWeatherSystem } from "./weather-fx.mjs";
import {
  enhanceSetMaterialsTSL,
  createRearviewMirrorReflector,
} from "./surface-detail-tsl.mjs";
import { createInstanceScatter } from "./instance-scatter.mjs";
import { createWorldCollisionSystem } from "./world-collision.mjs";
import { createCctvMonitorController } from "./cctv-monitor.mjs";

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

function evalPiecewiseCurve(points, u) {
  if (!Array.isArray(points) || points.length === 0) return 0;
  const x = clamp(Number(u) || 0, 0, 1);
  if (x <= Number(points[0][0])) return Number(points[0][1]) || 0;
  const last = points[points.length - 1];
  if (x >= Number(last[0])) return Number(last[1]) || 0;
  for (let i = 0; i < points.length - 1; i++) {
    const x0 = Number(points[i][0]);
    const y0 = Number(points[i][1]);
    const x1 = Number(points[i + 1][0]);
    const y1 = Number(points[i + 1][1]);
    if (x >= x0 && x <= x1) {
      return lerp(y0, y1, smoothstep(x0, x1, x));
    }
  }
  return Number(last[1]) || 0;
}

async function fetchJsonOptional(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function buildFallbackGasStationValleySet() {
  const group = new THREE.Group();
  group.name = "Fallback_Posto_Vale";

  const groundMat = new THREE.MeshStandardNodeMaterial({
    color: 0x4b4a3f,
    roughness: 0.94,
    metalness: 0.02,
  });
  const asphaltMat = new THREE.MeshStandardNodeMaterial({
    color: 0x26292e,
    roughness: 0.9,
    metalness: 0.04,
  });
  const concreteMat = new THREE.MeshStandardNodeMaterial({
    color: 0x706e67,
    roughness: 0.88,
    metalness: 0.02,
  });
  const canopyMat = new THREE.MeshStandardNodeMaterial({
    color: 0xb9382c,
    roughness: 0.72,
    metalness: 0.1,
  });
  const hillMat = new THREE.MeshStandardNodeMaterial({
    color: 0x3b4436,
    roughness: 0.95,
    metalness: 0.0,
    flatShading: true,
  });

  // Valley floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), groundMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.02;
  floor.receiveShadow = true;
  group.add(floor);

  // 320m valley highway running along -Z
  const road = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 340), asphaltMat);
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.0, -135);
  road.receiveShadow = true;
  group.add(road);

  // Gas station concrete apron
  const apron = new THREE.Mesh(new THREE.BoxGeometry(16, 0.06, 22), concreteMat);
  apron.position.set(6.5, -0.02, 2);
  apron.receiveShadow = true;
  group.add(apron);

  // Gas station canopy + pillars + pumps
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.55, 11.5), canopyMat);
  canopy.position.set(6.5, 4.3, 2);
  canopy.castShadow = true;
  canopy.receiveShadow = true;
  group.add(canopy);

  for (const pz of [-2.2, 6.2]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.42, 4.3, 0.42), concreteMat);
    pillar.position.set(6.5, 2.15, pz);
    pillar.castShadow = true;
    group.add(pillar);
  }

  const pump = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.75, 0.55), canopyMat);
  pump.position.set(5.4, 0.875, 2.0);
  pump.castShadow = true;
  group.add(pump);

  // Convenience store building
  const store = new THREE.Mesh(new THREE.BoxGeometry(6.5, 3.6, 12.0), concreteMat);
  store.position.set(14.0, 1.8, -1.5);
  store.castShadow = true;
  store.receiveShadow = true;
  group.add(store);

  // Horizon-closing valley hills (360 degrees)
  const hillSpecs = [
    [-75, -60, 58, 34],
    [82, -55, 62, 38],
    [-95, -180, 72, 44],
    [95, -190, 74, 42],
    [0, -310, 130, 52],
    [-120, 70, 85, 36],
    [120, 80, 90, 38],
    [0, 160, 120, 42],
  ];
  for (const [hx, hz, radius, height] of hillSpecs) {
    const hill = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 7), hillMat);
    hill.position.set(hx, height * 0.42, hz);
    group.add(hill);
  }

  return group;
}

function buildFallbackVehicle() {
  const root = new THREE.Group();
  root.name = "Car_Root";

  const bodyMat = new THREE.MeshStandardNodeMaterial({
    color: 0x3b4958,
    roughness: 0.42,
    metalness: 0.28,
    flatShading: true,
  });
  const darkMat = new THREE.MeshStandardNodeMaterial({
    color: 0x16191f,
    roughness: 0.78,
    metalness: 0.1,
    flatShading: true,
  });
  const glassMat = new THREE.MeshStandardNodeMaterial({
    color: 0x1e2c36,
    roughness: 0.25,
    metalness: 0.1,
    transparent: true,
    opacity: 0.35,
  });

  // Lower chassis floor & hood & trunk
  const floor = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.14, 4.05), darkMat);
  floor.position.set(0, 0.34, 0);
  root.add(floor);

  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.48, 1.35), bodyMat);
  hood.position.set(0, 0.64, -1.35);
  root.add(hood);

  const trunk = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.56, 0.92), bodyMat);
  trunk.position.set(0, 0.68, 1.56);
  root.add(trunk);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.08, 1.75), bodyMat);
  roof.position.set(0, 1.44, 0.15);
  root.add(roof);

  // Windshield pillars (A-pillars) and dashboard
  for (const px of [-0.74, 0.74]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.08), bodyMat);
    pillar.position.set(px, 1.12, -0.62);
    pillar.rotation.x = 0.45;
    root.add(pillar);
  }

  const windshield = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.66), glassMat);
  windshield.position.set(0, 1.12, -0.62);
  windshield.rotation.x = -0.45;
  root.add(windshield);

  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.36, 0.46), darkMat);
  dash.position.set(0, 0.84, -0.58);
  root.add(dash);

  // Driver door hinged at front-left (-X, -Z)
  const doorFL = new THREE.Group();
  doorFL.name = "Car_Door_FL";
  doorFL.position.set(-0.84, 0.72, -0.52);
  root.add(doorFL);

  const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.62, 1.05), bodyMat);
  doorPanel.position.set(0, 0, 0.52);
  doorFL.add(doorPanel);

  const doorHandleSocket = new THREE.Object3D();
  doorHandleSocket.name = "Socket_Car_Door_Handle";
  doorHandleSocket.position.set(-0.07, 0.12, 0.84);
  doorFL.add(doorHandleSocket);

  // Steering wheel + hand sockets
  const steering = new THREE.Group();
  steering.name = "Car_Steering_Wheel";
  steering.position.set(-0.38, 0.94, -0.34);
  steering.rotation.x = -0.32;
  root.add(steering);

  const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.022, 8, 16), darkMat);
  steering.add(wheelRing);

  const steerLeftSocket = new THREE.Object3D();
  steerLeftSocket.name = "Socket_Steering_L";
  steerLeftSocket.position.set(-0.15, 0.03, 0.03);
  steering.add(steerLeftSocket);

  const steerRightSocket = new THREE.Object3D();
  steerRightSocket.name = "Socket_Steering_R";
  steerRightSocket.position.set(0.15, 0.03, 0.03);
  steering.add(steerRightSocket);

  // Driver eye socket & ignition socket
  const driverEye = new THREE.Object3D();
  driverEye.name = "Socket_Driver_Eye";
  driverEye.position.set(-0.38, 1.18, 0.12);
  root.add(driverEye);

  const ignitionSocket = new THREE.Object3D();
  ignitionSocket.name = "Socket_Ignition";
  ignitionSocket.position.set(-0.22, 0.84, -0.38);
  root.add(ignitionSocket);

  // 4 Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.22, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelConfigs = [
    ["Car_Wheel_FL", -0.86, 0.33, -1.24],
    ["Car_Wheel_FR", 0.86, 0.33, -1.24],
    ["Car_Wheel_RL", -0.86, 0.33, 1.24],
    ["Car_Wheel_RR", 0.86, 0.33, 1.24],
  ];
  for (const [wName, wx, wy, wz] of wheelConfigs) {
    const w = new THREE.Mesh(wheelGeo, darkMat);
    w.name = wName;
    w.position.set(wx, wy, wz);
    root.add(w);
  }

  applyF2FModelStyle(root, { isVehicle: true });
  return root;
}

/**
 * Precompute smooth C1-continuous vehicle motion runs (Centripetal Catmull-Rom spline +
 * Fritsch-Carlson monotone cubic Hermite distance-vs-time curve) so vehicles accelerate
 * cleanly, cruise continuously across intermediate waypoints with ZERO stop-and-go hitches,
 * align naturally to the road tangent, and brake smoothly to a stop — 100% pure function of t.
 */
function buildVehicleMotionPlan(rawKeyframes, forwardAxis = "-z", wheelbaseMeters = 2.75) {
  const keyframes = Array.isArray(rawKeyframes)
    ? [...rawKeyframes].sort((a, b) => Number(a.t ?? 0) - Number(b.t ?? 0))
    : [];
  const forwardSign = forwardAxis === "+z" ? 1 : -1;
  const L = Math.max(1.2, Number(wheelbaseMeters) || 2.75);

  if (keyframes.length === 0) {
    return { keyframes: [], runs: [], forwardSign, wheelbaseMeters: L };
  }

  // Group contiguous moving segments into smooth motion runs
  const runs = [];
  let i = 0;
  while (i < keyframes.length - 1) {
    const pA = keyframes[i].position || [0, 0, 0];
    const pB = keyframes[i + 1].position || pA;
    const d = Math.hypot(pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2]);
    if (d <= 0.02) {
      i++;
      continue;
    }

    const startIdx = i;
    let endIdx = i + 1;
    while (endIdx < keyframes.length - 1) {
      const qA = keyframes[endIdx].position || [0, 0, 0];
      const qB = keyframes[endIdx + 1].position || qA;
      const qd = Math.hypot(qB[0] - qA[0], qB[1] - qA[1], qB[2] - qA[2]);
      if (qd <= 0.02) break;
      endIdx++;
    }

    const pts = [];
    const times = [];
    for (let k = startIdx; k <= endIdx; k++) {
      const p = keyframes[k].position || [0, 0, 0];
      pts.push(new THREE.Vector3(Number(p[0]), Number(p[1]), Number(p[2])));
      times.push(Number(keyframes[k].t ?? 0));
    }

    // Build centripetal Catmull-Rom curve (no overshoot/loops) and sample dense arc-length table
    const curve =
      pts.length >= 2
        ? new THREE.CatmullRomCurve3(pts, false, "centripetal", 0.5)
        : null;

    // Approximate cumulative arc-length at each control waypoint
    const numSegs = pts.length - 1;
    const subPerSeg = 24;
    const sampleS = [0];
    const sampleU = [0];
    let accum = 0;
    let prevPt = pts[0].clone();
    const waypointArcS = [0];

    for (let s = 0; s < numSegs; s++) {
      for (let step = 1; step <= subPerSeg; step++) {
        const u = (s + step / subPerSeg) / numSegs;
        const pt = curve.getPoint(u);
        accum += pt.distanceTo(prevPt);
        sampleS.push(accum);
        sampleU.push(u);
        prevPt = pt;
      }
      waypointArcS.push(accum);
    }
    const totalRunArc = Math.max(0.001, accum);

    // Compute Fritsch-Carlson monotone cubic Hermite tangents m[k] = dS/dt at each waypoint
    // Endpoint slopes = 0 for smooth acceleration from rest & smooth braking to rest!
    const n = times.length;
    const secants = [];
    for (let k = 0; k < n - 1; k++) {
      const dt = Math.max(0.0001, times[k + 1] - times[k]);
      secants.push((waypointArcS[k + 1] - waypointArcS[k]) / dt);
    }

    const slopes = new Array(n).fill(0);
    for (let k = 1; k < n - 1; k++) {
      const d0 = secants[k - 1];
      const d1 = secants[k];
      if (d0 <= 0 || d1 <= 0) {
        slopes[k] = 0;
      } else {
        // Weighted harmonic mean preserves monotonicity and smooth C1 speed
        const dt0 = Math.max(0.0001, times[k] - times[k - 1]);
        const dt1 = Math.max(0.0001, times[k + 1] - times[k]);
        const w1 = 2 * dt1 + dt0;
        const w2 = dt1 + 2 * dt0;
        slopes[k] = (w1 + w2) / (w1 / d0 + w2 / d1);
      }
    }

    // Enforce Fritsch-Carlson monotonicity clamp on each interval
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

    // Precompute dense N=400 Ackermann / bicycle model table along arc-length s
    // (integrates rear axle behind front spline point -> true heading yaw(s), curvature k(s), steer delta(s))
    const N = 400;
    const ackS = new Array(N);
    const ackYaw = new Array(N);
    const rawKappa = new Array(N).fill(0);

    const initTan = curve.getTangent(0);
    const initTanYaw =
      forwardSign < 0
        ? Math.atan2(-initTan.x, -initTan.z)
        : Math.atan2(initTan.x, initTan.z);
    const startKfYaw = keyframes[startIdx].yaw;
    const initYaw = Number.isFinite(startKfYaw) ? Number(startKfYaw) : initTanYaw;
    const initFwdX = forwardSign < 0 ? -Math.sin(initYaw) : Math.sin(initYaw);
    const initFwdZ = forwardSign < 0 ? -Math.cos(initYaw) : Math.cos(initYaw);

    let rearX = pts[0].x - initFwdX * L;
    let rearZ = pts[0].z - initFwdZ * L;

    for (let idx = 0; idx < N; idx++) {
      const sTarget = (idx / (N - 1)) * totalRunArc;
      // Binary search sampleU for sTarget
      let lo = 0;
      let hi = sampleS.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (sampleS[mid] <= sTarget) lo = mid;
        else hi = mid;
      }
      const span = Math.max(1e-6, sampleS[hi] - sampleS[lo]);
      const frac = clamp((sTarget - sampleS[lo]) / span, 0, 1);
      const uTarget = lerp(sampleU[lo], sampleU[hi], frac);
      const frontPt = curve.getPoint(uTarget);

      let dx = frontPt.x - rearX;
      let dz = frontPt.z - rearZ;
      const dist = Math.hypot(dx, dz);
      if (dist > 1e-5) {
        dx /= dist;
        dz /= dist;
      } else {
        dx = initFwdX;
        dz = initFwdZ;
      }
      const yaw =
        forwardSign < 0 ? Math.atan2(-dx, -dz) : Math.atan2(dx, dz);
      rearX = frontPt.x - dx * L;
      rearZ = frontPt.z - dz * L;

      ackS[idx] = sTarget;
      ackYaw[idx] = yaw;
    }

    // Finite-difference signed curvature k(s) = dYaw/ds
    const dsStep = Math.max(1e-5, totalRunArc / (N - 1));
    for (let idx = 1; idx < N - 1; idx++) {
      let dYaw = ((ackYaw[idx + 1] - ackYaw[idx - 1] + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (dYaw < -Math.PI) dYaw += Math.PI * 2;
      rawKappa[idx] = dYaw / (2 * dsStep);
    }
    rawKappa[0] = rawKappa[1];
    rawKappa[N - 1] = rawKappa[N - 2];

    // Smooth curvature & Ackermann front-wheel steering angle over a small arc window (+-5 samples)
    const ackKappa = new Array(N);
    const ackSteerRad = new Array(N);
    const win = 5;
    for (let idx = 0; idx < N; idx++) {
      let sum = 0;
      let cnt = 0;
      const a = Math.max(0, idx - win);
      const b = Math.min(N - 1, idx + win);
      for (let j = a; j <= b; j++) {
        sum += rawKappa[j];
        cnt++;
      }
      const kSmooth = sum / Math.max(1, cnt);
      ackKappa[idx] = kSmooth;
      ackSteerRad[idx] = clamp(Math.atan(L * kSmooth), -0.58, 0.58);
    }

    runs.push({
      startIdx,
      endIdx,
      tStart: times[0],
      tEnd: times[n - 1],
      times,
      waypointArcS,
      slopes,
      curve,
      sampleS,
      sampleU,
      ackS,
      ackYaw,
      ackKappa,
      ackSteerRad,
      totalRunArc,
      distOffsetBefore: 0,
    });

    i = endIdx;
  }

  let runningDist = 0;
  for (const run of runs) {
    run.distOffsetBefore = runningDist;
    runningDist += run.totalRunArc;
  }

  return { keyframes, runs, forwardSign, wheelbaseMeters: L };
}

function evalAckermannAtArc(run, targetS) {
  const sClamped = clamp(targetS, 0, run.totalRunArc);
  const arr = run.ackS;
  const n = arr.length;
  const fIdx = (sClamped / Math.max(1e-6, run.totalRunArc)) * (n - 1);
  const lo = Math.min(n - 2, Math.max(0, Math.floor(fIdx)));
  const hi = lo + 1;
  const frac = clamp(fIdx - lo, 0, 1);
  return {
    yaw: lerpAngle(run.ackYaw[lo], run.ackYaw[hi], frac),
    kappa: lerp(run.ackKappa[lo], run.ackKappa[hi], frac),
    steerRad: lerp(run.ackSteerRad[lo], run.ackSteerRad[hi], frac),
  };
}

function mapArcToCurveU(run, targetS) {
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
  const frac = clamp((sClamped - arr[lo]) / span, 0, 1);
  return lerp(run.sampleU[lo], run.sampleU[hi], frac);
}

function evalHermiteRun(run, t) {
  const { times, waypointArcS, slopes } = run;
  const n = times.length;
  let k = 0;
  for (let i = 0; i < n - 1; i++) {
    if (t >= times[i] && t <= times[i + 1]) {
      k = i;
      break;
    }
  }
  const h = Math.max(0.0001, times[k + 1] - times[k]);
  const u = clamp((t - times[k]) / h, 0, 1);
  const u2 = u * u;
  const u3 = u2 * u;

  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;

  const s =
    h00 * waypointArcS[k] +
    h10 * h * slopes[k] +
    h01 * waypointArcS[k + 1] +
    h11 * h * slopes[k + 1];

  // Exact first derivative ds/dt (speed in m/s) and second derivative d2s/dt2 (accel in m/s^2)
  const dh00 = (6 * u2 - 6 * u) / h;
  const dh10 = 3 * u2 - 4 * u + 1;
  const dh01 = (-6 * u2 + 6 * u) / h;
  const dh11 = 3 * u2 - 2 * u;
  const speed = Math.max(
    0,
    dh00 * waypointArcS[k] +
      dh10 * slopes[k] +
      dh01 * waypointArcS[k + 1] +
      dh11 * slopes[k + 1]
  );

  const d2h00 = (12 * u - 6) / (h * h);
  const d2h10 = (6 * u - 4) / h;
  const d2h01 = (-12 * u + 6) / (h * h);
  const d2h11 = (6 * u - 2) / h;
  const accel =
    d2h00 * waypointArcS[k] +
    d2h10 * slopes[k] +
    d2h01 * waypointArcS[k + 1] +
    d2h11 * slopes[k + 1];

  return { s: clamp(s, 0, run.totalRunArc), speed, accel };
}

function evaluateVehicleAtTime(plan, t) {
  const { keyframes, runs, forwardSign } = plan;
  if (!keyframes || keyframes.length === 0) {
    return {
      position: [0, 0, 0],
      yaw: 0,
      pitch: 0,
      roll: 0,
      doorFL: 0,
      doorFR: 0,
      steer: 0,
      steerRad: 0,
      manualSteer: false,
      headlights: 0,
      distanceTraveled: 0,
      speedMps: 0,
    };
  }

  // Evaluate auxiliary scalar channels (doorFL, steer, headlights) + fallback static pose
  let kfA = keyframes[0];
  let kfB = keyframes[0];
  let kfAlpha = 0;
  if (t >= keyframes[keyframes.length - 1].t) {
    kfA = keyframes[keyframes.length - 1];
    kfB = kfA;
    kfAlpha = 1;
  } else if (t > keyframes[0].t) {
    for (let i = 0; i < keyframes.length - 1; i++) {
      if (t >= keyframes[i].t && t <= keyframes[i + 1].t) {
        kfA = keyframes[i];
        kfB = keyframes[i + 1];
        kfAlpha = smootherstep(kfA.t, kfB.t, t);
        break;
      }
    }
  }

  const doorFL = lerp(kfA.doorFL ?? 0, kfB.doorFL ?? kfA.doorFL ?? 0, kfAlpha);
  const doorFR = lerp(kfA.doorFR ?? 0, kfB.doorFR ?? kfA.doorFR ?? 0, kfAlpha);
  const steer = lerp(kfA.steer ?? 0, kfB.steer ?? kfA.steer ?? 0, kfAlpha);
  const headlights = Number(kfA.headlights ?? 0);

  // Check if t falls inside a continuous motion run
  let activeRun = null;
  let distBefore = 0;
  for (const run of runs) {
    if (t >= run.tStart && t <= run.tEnd) {
      activeRun = run;
      break;
    }
    if (t > run.tEnd) {
      distBefore = run.distOffsetBefore + run.totalRunArc;
    }
  }

  if (activeRun) {
    const { s, speed, accel } = evalHermiteRun(activeRun, t);
    const curveU = mapArcToCurveU(activeRun, s);
    const posVec = activeRun.curve.getPoint(curveU);
    const ack = evalAckermannAtArc(activeRun, s);

    // Pure Ackermann / bicycle heading (zero forced blendOut yaw snap, zero crab-sliding)
    const yaw = ack.yaw;
    const useManualSteer = Math.abs(steer) > 1e-3;
    const steerRad = useManualSteer ? clamp(steer * 0.48, -0.58, 0.58) : ack.steerRad;
    const outSteer = useManualSteer ? steer : clamp(ack.steerRad / 0.48, -1.2, 1.2);

    // Realistic suspension pitch (nose lifts gently on launch, dips on brake) & cornering roll
    const pitch = clamp(accel * 0.0042, -0.032, 0.020);
    const roll = clamp(speed * speed * ack.kappa * 0.0055, -0.026, 0.026);

    return {
      position: [posVec.x, posVec.y, posVec.z],
      yaw,
      pitch,
      roll,
      doorFL,
      doorFR,
      steer: outSteer,
      steerRad,
      manualSteer: useManualSteer,
      headlights,
      distanceTraveled: activeRun.distOffsetBefore + s,
      speedMps: speed,
    };
  }

  const pA = kfA.position || [0, 0, 0];
  return {
    position: [...pA],
    yaw: lerpAngle(kfA.yaw ?? 0, kfB.yaw ?? kfA.yaw ?? 0, kfAlpha),
    pitch: 0,
    roll: 0,
    doorFL,
    doorFR,
    steer,
    steerRad: clamp(steer * 0.48, -0.58, 0.58),
    manualSteer: Math.abs(steer) > 1e-3,
    headlights,
    distanceTraveled: distBefore,
    speedMps: 0,
  };
}

export async function mountPovSuspenseEpisode({
  canvas,
  episodeBaseUrl = "episodes/ep00_teste",
  catalogUrl = "assets/catalog.json",
  widthOverride = null,
  heightOverride = null,
  forceWebGL = false,
} = {}) {
  const catalog = await fetchJsonOptional(catalogUrl);
  if (!catalog) {
    throw new Error(`Could not load catalog at ${catalogUrl}`);
  }

  const normalizedEp = episodeBaseUrl.replace(/\/+$/, "");
  const storyboard = await fetchJsonOptional(`${normalizedEp}/storyboard.json`);
  if (!storyboard) {
    throw new Error(`Could not load storyboard at ${normalizedEp}/storyboard.json`);
  }

  const lipsync = (await fetchJsonOptional(`${normalizedEp}/lipsync.json`)) || { actors: {} };

  const fps = Number(storyboard.fps || catalog.defaults?.fps || 30);
  const width = Number(widthOverride || storyboard.width || catalog.defaults?.width || 1080);
  const height = Number(heightOverride || storyboard.height || catalog.defaults?.height || 1920);
  const duration = Number(storyboard.duration || 42);
  const totalFrames = Math.max(1, Math.round(fps * duration));
  const setId = storyboard.set || "posto_vale";
  const setMeta = catalog.sets?.[setId] || { type: "exterior", defaultMood: "day_overcast", defaultFog: "subtle" };
  const episodePresetId =
    typeof storyboard.preset === "string" && EPISODE_PRESETS[storyboard.preset]
      ? storyboard.preset
      : null;
  const episodePreset = episodePresetId ? EPISODE_PRESETS[episodePresetId] : null;
  const initialMoodId =
    storyboard.mood || episodePreset?.mood || setMeta.defaultMood || "day_overcast";
  const initialTimeOfDay =
    storyboard.timeOfDay !== undefined && storyboard.timeOfDay !== null
      ? Number(storyboard.timeOfDay)
      : episodePreset?.timeOfDay !== undefined && episodePreset?.timeOfDay !== null
      ? Number(episodePreset.timeOfDay)
      : null;
  const initialFogMode =
    storyboard.fog ?? episodePreset?.fog ?? setMeta.defaultFog ?? "none";
  const initialFogDensityOverride =
    storyboard.fogDensity !== undefined && storyboard.fogDensity !== null
      ? Number(storyboard.fogDensity)
      : null;
  const initialWeather = storyboard.weather || episodePreset?.weather || "dry";
  const initialWeatherOptions = {
    ...(episodePreset?.weatherOptions || {}),
    ...(storyboard.weatherOptions || {}),
  };

  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: true,
    alpha: false,
    forceWebGL: Boolean(forceWebGL),
  });
  configureRenderer(renderer, width, height, initialMoodId, initialTimeOfDay);
  await renderer.init();
  if (renderer.info) {
    renderer.info.autoReset = false;
  }

  const scene = new THREE.Scene();
  const isExterior = (setMeta.type || "exterior") === "exterior";
  const camera = new THREE.PerspectiveCamera(
    Number(storyboard.pov?.baseFov ?? 105),
    width / height,
    0.05,
    isExterior ? 450 : 75
  );

  const atmosphere = setupLightingAndAtmosphere(scene, {
    moodId: initialMoodId,
    timeOfDay: initialTimeOfDay,
    fogMode: initialFogMode,
    fogDensityOverride: initialFogDensityOverride,
    setMeta,
    renderer,
  });
  await atmosphere.loadHdriEnvironments();

  const flashlightController = createFlashlight(scene, {
    castShadow: atmosphere.state.shouldFlashlightCastShadow ?? (atmosphere.mood.isNight || !isExterior),
  });

  const loader = new GLTFLoader();

  // Load Set GLB (or fallback valley gas station)
  let setRoot = null;
  if (setMeta.file) {
    try {
      const setGltf = await loader.loadAsync(setMeta.file);
      setRoot = setGltf.scene;
      applyF2FModelStyle(setRoot, { isVehicle: false });
    } catch {
      setRoot = buildFallbackGasStationValleySet();
    }
  } else {
    setRoot = buildFallbackGasStationValleySet();
  }
  setRoot.name = `Set_${setId}`;
  scene.add(setRoot);
  atmosphere.bindSetEmissiveLamps(setRoot);

  // Declarative animated set doors (storyboard.setDoors[])
  const setDoorEntries = [];
  for (const doorSpec of storyboard.setDoors || []) {
    if (!doorSpec?.node) continue;
    const node = setRoot.getObjectByName(doorSpec.node);
    if (!node) continue;
    const axis = doorSpec.axis === "x" || doorSpec.axis === "z" ? doorSpec.axis : "y";
    const openSign = Number.isFinite(doorSpec.openSign) ? Number(doorSpec.openSign) : 1;
    const keyframes = Array.isArray(doorSpec.keyframes)
      ? [...doorSpec.keyframes].sort((a, b) => Number(a.t ?? 0) - Number(b.t ?? 0))
      : [];
    setDoorEntries.push({
      name: doorSpec.node,
      node,
      axis,
      openSign,
      baseAngle: node.rotation[axis],
      keyframes,
    });
  }

  function applySetDoorsAtTime(evalT) {
    const doorSnapshots = {};
    for (let i = 0; i < setDoorEntries.length; i++) {
      const d = setDoorEntries[i];
      const kfs = d.keyframes;
      if (kfs.length === 0) continue;
      let angle = Number(kfs[0].angle ?? 0);
      if (evalT >= Number(kfs[kfs.length - 1].t ?? 0)) {
        angle = Number(kfs[kfs.length - 1].angle ?? 0);
      } else if (evalT > Number(kfs[0].t ?? 0)) {
        for (let k = 0; k < kfs.length - 1; k++) {
          const t0 = Number(kfs[k].t ?? 0);
          const t1 = Number(kfs[k + 1].t ?? 0);
          if (evalT >= t0 && evalT <= t1) {
            const a0 = Number(kfs[k].angle ?? 0);
            const a1 = Number(kfs[k + 1].angle ?? 0);
            angle = lerp(a0, a1, smootherstep(t0, t1, evalT));
            break;
          }
        }
      }
      d.node.rotation[d.axis] = d.baseAngle + angle * d.openSign;
      doorSnapshots[d.name] = Math.round(angle * 1000) / 1000;
    }
    return doorSnapshots;
  }

  // World-space procedural F2F surface variation + matte roughness map via TSL
  const surfaceDetailController =
    storyboard.surfaceDetail?.enabled === false
      ? null
      : enhanceSetMaterialsTSL(setRoot, storyboard.surfaceDetail || {});

  // Deterministic InstancedMesh roadside scattering (real textured GLBs: pines, bushes & rocks)
  const scatterController =
    isExterior && storyboard.scatter?.enabled !== false
      ? await createInstanceScatter(scene, {
          loader,
          ...(setMeta.scatter || {}),
          ...(storyboard.scatter || {}),
        })
      : null;

  // Load Vehicles
  const vehicleRegistry = new Map();
  for (const vSpec of storyboard.vehicles || []) {
    const vCatalog = catalog.vehicles?.[vSpec.asset] || {};
    let vRoot = null;
    if (vCatalog.file) {
      try {
        const vGltf = await loader.loadAsync(vCatalog.file);
        vRoot = vGltf.scene;
        applyF2FModelStyle(vRoot, { isVehicle: true });
      } catch {
        vRoot = buildFallbackVehicle();
      }
    } else {
      vRoot = buildFallbackVehicle();
    }

    vRoot.name = `Vehicle_${vSpec.id}`;
    scene.add(vRoot);

    const nodes = vCatalog.nodes || {};
    const doorFL = vRoot.getObjectByName(nodes.doorFL || "Car_Door_FL") || null;
    const doorFR = vRoot.getObjectByName(nodes.doorFR || "Car_Door_FR") || null;
    const doorFLAxis = nodes.doorFLAxis === "x" || nodes.doorFLAxis === "z" ? nodes.doorFLAxis : "y";
    const doorFRAxis = nodes.doorFRAxis === "x" || nodes.doorFRAxis === "z" ? nodes.doorFRAxis : "y";
    const steeringWheel = vRoot.getObjectByName(nodes.steeringWheel || "Car_Steering_Wheel") || null;
    const wheelNames = nodes.wheels || [
      "Car_Wheel_FL",
      "Car_Wheel_FR",
      "Car_Wheel_RL",
      "Car_Wheel_RR",
    ];
    const wheels = wheelNames.map((n) => vRoot.getObjectByName(n)).filter(Boolean);
    const driverEyeNode = vRoot.getObjectByName(vCatalog.sockets?.Socket_Driver_Eye || "Socket_Driver_Eye");
    const driverSeatNode = vRoot.getObjectByName(
      vCatalog.sockets?.Socket_Driver_Seat || "Socket_Driver_Seat"
    );
    const passengerSeatNode = vRoot.getObjectByName(
      vCatalog.sockets?.Socket_Passenger_Seat || "Socket_Passenger_Seat"
    );

    // Practical vehicle lights (zero shadow cost: castShadow = false)
    // 1. Cabin fill light: natural sky daylight bounce through windows by day; warm dome fill at night
    const cabinLight = new THREE.PointLight(0xd9c2a3, atmosphere.mood.isNight ? 0.55 : 2.1, 3.4, 1.4);
    cabinLight.position.set(0.0, 1.18, 0.2);
    cabinLight.castShadow = false;
    vRoot.add(cabinLight);

    // 2. Classic low amber dashboard cluster glow at night / soft windshield daylight fill by day
    const dashLight = new THREE.PointLight(0xe08a34, 0.0, 2.2, 1.5);
    dashLight.name = "Car_Dashboard_Glow";
    dashLight.position.set(-0.26, 1.02, -0.5);
    dashLight.castShadow = false;
    vRoot.add(dashLight);

    // 3. Calibrated halogen headlights + subtle volumetric mist cones (aligned with vehicle forwardAxis)
    const fwdSign = (vCatalog.forwardAxis || "-z") === "+z" ? 1 : -1;
    const headlights = [];
    const headlightCones = [];
    for (const hx of [-0.62, 0.62]) {
      const beam = new THREE.SpotLight(0xfff0d4, 0.0, 95, Math.PI * 0.25, 0.68, 1.45);
      beam.position.set(hx, 0.62, 2.18 * fwdSign);
      beam.castShadow = false;
      const beamTarget = new THREE.Object3D();
      beamTarget.position.set(hx * 0.45, 0.24, 30.0 * fwdSign);
      vRoot.add(beam);
      vRoot.add(beamTarget);
      beam.target = beamTarget;
      headlights.push(beam);

      const volCone = createVolumetricBeamMesh({
        length: 17.5,
        radius: 1.72,
        color: 0xfff1d4,
        opacity: 0.0,
        name: `Headlight_VolCone_${hx < 0 ? "L" : "R"}`,
      });
      volCone.mesh.position.set(hx, 0.62, 2.18 * fwdSign);
      volCone.mesh.rotation.order = "YXZ";
      const yawToe = hx < 0 ? 0.03 : -0.03;
      volCone.mesh.rotation.set(-0.028, fwdSign > 0 ? Math.PI - yawToe : yawToe, 0);
      vRoot.add(volCone.mesh);
      headlightCones.push(volCone);
    }

    const rearviewMirror =
      vSpec.rearviewMirror === false
        ? null
        : createRearviewMirrorReflector(vRoot, {
            forwardAxis: vCatalog.forwardAxis || "-z",
            mirrorSocketName: vCatalog.sockets?.Socket_Rearview_Mirror || "Socket_Rearview_Mirror",
          });

    vehicleRegistry.set(vSpec.id, {
      spec: vSpec,
      catalog: vCatalog,
      motionPlan: buildVehicleMotionPlan(
        vSpec.keyframes,
        vCatalog.forwardAxis || "-z",
        Number(vCatalog.wheelbaseMeters ?? 2.75)
      ),
      root: vRoot,
      doorFL,
      doorFR,
      doorFLAxis,
      doorFRAxis,
      steeringWheel,
      wheels,
      driverEyeNode,
      driverSeatNode,
      passengerSeatNode,
      cabinLight,
      dashLight,
      headlights,
      headlightCones,
      rearviewMirror,
      wheelRadius: Number(vCatalog.wheelRadius || 0.33),
      doorOpenSign: Number(nodes.doorFLOpenSign ?? 1),
      doorFROpenSign: Number(nodes.doorFROpenSign ?? 1),
    });
  }

  // Deterministic capsule-vs-AABB/OBB world & vehicle collision system (zero state -> max_diff === 0)
  const worldCollision =
    storyboard.collision?.enabled === false
      ? null
      : createWorldCollisionSystem({
          setRoot,
          setMeta,
          vehicles: vehicleRegistry,
        });

  // Precompute deterministic POV vehicle-link & horizontal locomotion table (O(1) pure lookup by frame)
  const povKeyframesSorted = [...(storyboard.pov?.keyframes || [])].sort(
    (a, b) => (a.t ?? 0) - (b.t ?? 0)
  );
  function resolveActivePovVehicleId(t) {
    if (povKeyframesSorted.length === 0) return null;
    if (t <= (povKeyframesSorted[0].t ?? 0)) return povKeyframesSorted[0].vehicleId || null;
    for (let i = 0; i < povKeyframesSorted.length - 1; i++) {
      const a = povKeyframesSorted[i];
      const b = povKeyframesSorted[i + 1];
      if (t >= (a.t ?? 0) && t <= (b.t ?? 0)) {
        return a.vehicleId || b.vehicleId || null;
      }
    }
    return povKeyframesSorted[povKeyframesSorted.length - 1].vehicleId || null;
  }

  const povLocoTable = new Array(totalFrames);
  {
    let cumTravel = 0;
    let prevPos = null;
    let lastValidYaw = null;
    for (let f = 0; f < totalFrames; f++) {
      const tf = f / fps;
      let segPrev = povKeyframesSorted[0] || null;
      let segNext = povKeyframesSorted[0] || null;
      for (let i = 0; i < povKeyframesSorted.length - 1; i++) {
        if (tf >= (povKeyframesSorted[i].t ?? 0) && tf <= (povKeyframesSorted[i + 1].t ?? 0)) {
          segPrev = povKeyframesSorted[i];
          segNext = povKeyframesSorted[i + 1];
          break;
        }
      }
      if (segPrev && tf > (povKeyframesSorted[povKeyframesSorted.length - 1]?.t ?? 0)) {
        segPrev = povKeyframesSorted[povKeyframesSorted.length - 1];
        segNext = segPrev;
      }
      const inCar =
        segPrev &&
        segNext &&
        (segPrev.mode === "driving_cockpit" ||
          segNext.mode === "driving_cockpit" ||
          ((segPrev.mode === "panic_scan" || segNext.mode === "panic_scan") &&
            Boolean(segPrev.vehicleId || segNext.vehicleId)));
      let pos = null;
      if (!inCar && segPrev?.position && segNext?.position) {
        const dtSeg = Math.max(0.0001, (segNext.t ?? 0) - (segPrev.t ?? 0));
        const u = clamp((tf - (segPrev.t ?? 0)) / dtSeg, 0, 1);
        const alpha = smootherstep(0, 1, u);
        pos = [
          lerp(segPrev.position[0], segNext.position[0], alpha),
          lerp(segPrev.position[2], segNext.position[2], alpha),
        ];
      }
      let speedMps = 0;
      let moveYaw = lastValidYaw;
      if (pos && prevPos) {
        const dx = pos[0] - prevPos[0];
        const dz = pos[1] - prevPos[1];
        const step = Math.hypot(dx, dz);
        if (step > 0.0005 && step < 2.0) {
          cumTravel += step;
          speedMps = step * fps;
          if (speedMps > 0.12) {
            moveYaw = Math.atan2(-dx, -dz);
            lastValidYaw = moveYaw;
          }
        }
      }
      prevPos = pos;
      povLocoTable[f] = {
        travelDistance: cumTravel,
        moveSpeedMps: speedMps,
        moveYaw,
      };
    }
  }
  // Precompute deterministic car enter/exit transition windows from sorted POV keyframes
  const povCarTransitionWindows = [];
  {
    const n = povKeyframesSorted.length;
    let i = 0;
    while (i < n) {
      const m = povKeyframesSorted[i]?.mode;
      if (m === "exit_car" || m === "enter_car") {
        let j = i;
        while (j + 1 < n && povKeyframesSorted[j + 1]?.mode === m) {
          j++;
        }
        const startIdx = Math.max(0, i - 1);
        const endIdx = m === "enter_car" ? Math.min(n - 1, j + 1) : j;
        const tStart = Number(povKeyframesSorted[startIdx]?.t ?? 0);
        const tEnd = Number(povKeyframesSorted[endIdx]?.t ?? tStart);
        if (tEnd > tStart + 1e-4) {
          povCarTransitionWindows.push({
            kind: m === "exit_car" ? "exit" : "enter",
            tStart,
            tEnd,
          });
        }
        i = j + 1;
      } else {
        i++;
      }
    }
  }

  function resolveCarTransition(t) {
    for (let i = 0; i < povCarTransitionWindows.length; i++) {
      const win = povCarTransitionWindows[i];
      if (t >= win.tStart && t <= win.tEnd) {
        return {
          kind: win.kind,
          u: clamp((t - win.tStart) / (win.tEnd - win.tStart), 0, 1),
        };
      }
    }
    return null;
  }

  const tmpSeatWorldPos = new THREE.Vector3();
  const tmpSeatHipsWorldPos = new THREE.Vector3();
  const tmpBodyEyePos = new THREE.Vector3();
  const tmpHipsPos = new THREE.Vector3();
  const tmpHingePos = new THREE.Vector3();

  // Load Actors (humanoids & quadrupeds)
  const actors = [];
  for (const actorSpec of storyboard.actors || []) {
    const catalogEntry = catalog.characters?.[actorSpec.asset] || {};
    const actor = await createCharacterActor({
      scene,
      actorSpec,
      catalogEntry,
    });
    actors.push(actor);
  }

  const phoneScreenController = createPhoneScreenController();
  const povCameraController = createPovCameraController(camera, storyboard.pov || {});
  const povCharacterKey = storyboard.pov?.character || null;
  const povBodyController =
    povCharacterKey && catalog.characters?.[povCharacterKey]
      ? await createPovBodyController({
          scene,
          catalogEntry: catalog.characters[povCharacterKey],
          povSpec: storyboard.pov || {},
        })
      : null;
  const povHandsController = await createPovHandsController({
    scene,
    camera,
    catalogProps: catalog.props || {},
    phoneScreenController,
    handWindows: storyboard.pov?.hands || [],
    flashlightController,
    povBodyController,
  });

  const weatherSystem = createWeatherSystem(scene, {
    setMeta,
    vehicleRoots: Array.from(vehicleRegistry.values()).map((v) => v.root),
    initialWeather,
    initialOptions: initialWeatherOptions,
  });

  const cctvController = storyboard.cctv?.enabled
    ? createCctvMonitorController({
        renderer,
        scene,
        setRoot,
        cctvSpec: storyboard.cctv,
      })
    : null;

  const postPipeline = createPostPipeline(
    renderer,
    scene,
    camera,
    initialMoodId,
    initialTimeOfDay,
    storyboard.post || {}
  );

  const tmpEyePos = new THREE.Vector3();
  const tmpVehQuat = new THREE.Quaternion();
  const tmpCabinDayColor = new THREE.Color(0xdbe7f5);
  const tmpCabinNightColor = new THREE.Color(0xd9c2a3);
  const tmpDashDayColor = new THREE.Color(0xe2ecf7);
  const tmpDashNightColor = new THREE.Color(0xe08a34);

  function getVehicleWorldAnchor(vehicleId) {
    const entry = vehicleRegistry.get(vehicleId);
    if (!entry) return null;
    entry.root.updateMatrixWorld(true);
    entry.root.getWorldQuaternion(tmpVehQuat);
    if (entry.driverEyeNode) {
      entry.driverEyeNode.getWorldPosition(tmpEyePos);
    } else {
      entry.root.getWorldPosition(tmpEyePos);
      tmpEyePos.y += 1.18;
    }
    return {
      driverEyePos: tmpEyePos.clone(),
      vehicleQuat: tmpVehQuat.clone(),
    };
  }

  function resolveSocketWorld(socketRef, outPos, outQuat) {
    if (!socketRef) return false;
    let targetNode = null;
    if (socketRef.includes(":")) {
      const [ownerId, nodeName] = socketRef.split(":");
      const vehicle = vehicleRegistry.get(ownerId);
      if (vehicle) {
        vehicle.root.updateMatrixWorld(true);
        targetNode = vehicle.root.getObjectByName(nodeName);
      }
    } else {
      targetNode = setRoot.getObjectByName(socketRef) || scene.getObjectByName(socketRef);
    }
    if (!targetNode) return false;
    targetNode.updateMatrixWorld(true);
    targetNode.getWorldPosition(outPos);
    targetNode.getWorldQuaternion(outQuat);
    return true;
  }

  let lastStateSnapshot = null;
  let lastFrameIndex = 0;
  let lastEvalT = 0;
  let lastAnyHeadlightsOn = false;
  let lastCamState = null;
  let lastCamPosition = null;
  let lastActiveVehicleState = null;
  let lastActiveVehicleEntry = null;
  let lastActiveVehicleSnap = null;
  let lastPovLoco = { travelDistance: 0, moveSpeedMps: 0, moveYaw: null };
  let lastCarTransition = null;
  const savedActorVisibility = new Map();

  function findCctvFutureOverride(evalT) {
    const windows = storyboard.cctv?.futureScene;
    if (!Array.isArray(windows)) return null;
    for (let i = 0; i < windows.length; i++) {
      const win = windows[i];
      if (!win) continue;
      const start = Number.isFinite(win.start) ? win.start : -Infinity;
      const end = Number.isFinite(win.end) ? win.end : Infinity;
      if (evalT >= start && evalT < end) {
        return win;
      }
    }
    return null;
  }

  function evaluateWorldAtTime(
    clampedFrame,
    evalT,
    overrides = null,
    camWorldPos = null,
    { updateVehicles = true, updateDoors = true, updateActors = true } = {}
  ) {
    const envPractical = atmosphere.state.practicalFactor ?? 1.0;
    const envFogDensity = atmosphere.state.fogDensity ?? 0.0;
    const envFogScatter = clamp(envFogDensity / 0.045, 0, 1);

    const vehicleSnapshots = {};
    let anyHeadlightsOn = false;
    if (updateVehicles) {
      for (const [vId, v] of vehicleRegistry.entries()) {
        const baseState = evaluateVehicleAtTime(v.motionPlan, evalT);
        const vOverride = overrides?.vehicles?.[vId] || null;
        const vState = vOverride
          ? {
              ...baseState,
              position: Array.isArray(vOverride.position) ? vOverride.position : baseState.position,
              yaw: Number.isFinite(vOverride.yaw) ? Number(vOverride.yaw) : baseState.yaw,
              pitch: Number.isFinite(vOverride.pitch) ? Number(vOverride.pitch) : baseState.pitch,
              doorFL: Number.isFinite(vOverride.doorFL) ? Number(vOverride.doorFL) : baseState.doorFL,
              doorFR: Number.isFinite(vOverride.doorFR) ? Number(vOverride.doorFR) : baseState.doorFR,
              steer: Number.isFinite(vOverride.steer) ? Number(vOverride.steer) : baseState.steer,
              headlights: Number.isFinite(vOverride.headlights)
                ? Number(vOverride.headlights)
                : baseState.headlights,
            }
          : baseState;

        v.root.position.set(vState.position[0], vState.position[1], vState.position[2]);
        v.root.rotation.set(vState.pitch, vState.yaw, vState.roll ?? 0, "YXZ");

        if (v.doorFL) {
          v.doorFL.rotation[v.doorFLAxis] = vState.doorFL * v.doorOpenSign;
        }
        if (v.doorFR) {
          v.doorFR.rotation[v.doorFRAxis] = vState.doorFR * v.doorFROpenSign;
        }
        if (v.steeringWheel) {
          v.steeringWheel.rotation.z = vState.steer * 3.2;
        }
        const wheelSpin = -(vState.distanceTraveled / Math.max(0.05, v.wheelRadius));
        const frontSteerSign = Number(v.catalog?.nodes?.frontWheelSteerSign ?? -1);
        const frontSteerRad = vState.manualSteer
          ? (vState.steerRad ?? vState.steer * 0.48) * frontSteerSign
          : vState.steerRad ?? 0;
        for (let wi = 0; wi < v.wheels.length; wi++) {
          const wheel = v.wheels[wi];
          const isFrontWheel = /_FL|_FR/i.test(wheel.name || "") || wi < 2;
          wheel.rotation.order = "YXZ";
          wheel.rotation.y = isFrontWheel ? frontSteerRad : 0;
          wheel.rotation.x = wheelSpin;
        }
        if (v.headlights) {
          const hlPower = Math.max(0, Number(vState.headlights) || 0);
          if (hlPower > 0.05) anyHeadlightsOn = true;
          const hlIntensity = hlPower > 0 ? 31.5 * hlPower : 0.0;
          for (const beam of v.headlights) {
            beam.intensity = hlIntensity;
          }
          if (v.headlightCones) {
            const coneOpacity = hlPower * envPractical * (0.012 + envFogScatter * 0.075);
            for (const cone of v.headlightCones) {
              cone.setOpacity(coneOpacity);
            }
          }
        }
        if (v.cabinLight) {
          const dayFactor = clamp(1.0 - envPractical, 0, 1);
          const doorBoost = Math.min(0.55, Math.abs(vState.doorFL) * 0.48);
          v.cabinLight.color.lerpColors(tmpCabinNightColor, tmpCabinDayColor, dayFactor);
          const dayCabin = 2.35 * dayFactor + 0.65 * dayFactor * doorBoost;
          const nightCabin = (0.54 + doorBoost) * envPractical;
          v.cabinLight.intensity = dayCabin + nightCabin;
        }
        if (v.dashLight) {
          const dayFactor = clamp(1.0 - envPractical, 0, 1);
          const dashActive = vState.headlights > 0 ? 1.0 : 0.65;
          v.dashLight.color.lerpColors(tmpDashNightColor, tmpDashDayColor, dayFactor);
          const dayDash = 1.45 * dayFactor;
          const nightDash = 0.42 * dashActive * envPractical;
          v.dashLight.intensity = dayDash + nightDash;
        }
        if (v.rearviewMirror?.setNightDim) {
          v.rearviewMirror.setNightDim(lerp(0.84, 0.58, envPractical));
        }
        v.root.updateMatrixWorld(true);

        vehicleSnapshots[vId] = {
          position: vState.position.map((n) => Math.round(n * 1000) / 1000),
          yaw: Math.round(vState.yaw * 1000) / 1000,
          doorFL: Math.round(vState.doorFL * 1000) / 1000,
          doorFR: Math.round(vState.doorFR * 1000) / 1000,
          steer: Math.round(vState.steer * 1000) / 1000,
        };
      }
    }

    const doorSnapshots = updateDoors ? applySetDoorsAtTime(evalT) : {};

    const actorSnapshots = {};
    if (updateActors) {
      const lookPos = camWorldPos || tmpEyePos;
      const winStart = Number.isFinite(overrides?.start) ? Number(overrides.start) : 0;
      const winEnd = Number.isFinite(overrides?.end) ? Number(overrides.end) : duration;
      const pathTime = Number.isFinite(overrides?.sourceT) ? Number(overrides.sourceT) : evalT;

      // 1) Resolve active NPC vehicleSegments[] and auto-sync doors BEFORE actor evaluation
      const activeNpcVehContexts = new Map();
      for (const actor of actors) {
        if (overrides?.actors?.[actor.id]) continue;
        const segs = actor.vehicleSegments;
        if (!Array.isArray(segs) || segs.length === 0) continue;
        let activeSeg = null;
        for (let si = 0; si < segs.length; si++) {
          const s = segs[si];
          if (evalT >= s.start && evalT <= s.end) {
            activeSeg = s;
            break;
          }
        }
        if (!activeSeg) continue;
        const vEntry = vehicleRegistry.get(activeSeg.vehicle);
        if (!vEntry) continue;
        const u = clamp((evalT - activeSeg.start) / Math.max(0.01, activeSeg.end - activeSeg.start), 0, 1);
        const seatRig = vEntry.catalog?.seatRig || null;

        const hasCustomDoorCurve =
          Array.isArray(activeSeg.doorCurve) && activeSeg.doorCurve.length > 0;
        if (
          hasCustomDoorCurve ||
          (seatRig &&
            vEntry.spec?.manualDoor !== true &&
            (activeSeg.state === "exiting_car" || activeSeg.state === "entering_car"))
        ) {
          const curve = hasCustomDoorCurve
            ? activeSeg.doorCurve
            : activeSeg.state === "exiting_car"
            ? seatRig.exitDoorCurve
            : seatRig.enterDoorCurve;
          const autoDoor = evalPiecewiseCurve(curve, u);
          if (activeSeg.seat === "passenger" && vEntry.doorFR) {
            vEntry.doorFR.rotation[vEntry.doorFRAxis] = autoDoor * vEntry.doorFROpenSign;
            vEntry.root.updateMatrixWorld(true);
            if (vehicleSnapshots[activeSeg.vehicle]) {
              vehicleSnapshots[activeSeg.vehicle].doorFR = Math.round(autoDoor * 1000) / 1000;
            }
          } else if (activeSeg.seat !== "passenger" && vEntry.doorFL) {
            vEntry.doorFL.rotation[vEntry.doorFLAxis] = autoDoor * vEntry.doorOpenSign;
            vEntry.root.updateMatrixWorld(true);
            if (vehicleSnapshots[activeSeg.vehicle]) {
              vehicleSnapshots[activeSeg.vehicle].doorFL = Math.round(autoDoor * 1000) / 1000;
            }
          }
        }

        const seatNode =
          activeSeg.seat === "passenger" ? vEntry.passengerSeatNode : vEntry.driverSeatNode;
        let seatHipsWorldPos = null;
        if (seatNode) {
          seatNode.getWorldPosition(tmpSeatHipsWorldPos);
          seatHipsWorldPos = [tmpSeatHipsWorldPos.x, tmpSeatHipsWorldPos.y, tmpSeatHipsWorldPos.z];
        } else {
          const vPos = vEntry.root.position;
          seatHipsWorldPos = [vPos.x, vPos.y + 0.565, vPos.z];
        }

        activeNpcVehContexts.set(actor.id, {
          segment: activeSeg,
          u,
          vEntry,
          seatRig,
          vehicle: {
            position: [vEntry.root.position.x, vEntry.root.position.y, vEntry.root.position.z],
            yaw: vEntry.root.rotation.y,
            forwardAxis: vEntry.catalog?.forwardAxis || "-z",
            seatHipsWorldPos,
            floorClearanceY: Number(seatRig?.floorClearanceY ?? 0.4),
          },
        });
      }

      for (const actor of actors) {
        const lipsyncActor = lipsync.actors?.[actor.id] || null;
        const aOverride = overrides?.actors?.[actor.id] || null;
        let overrideState = null;
        if (aOverride && (Array.isArray(aOverride.path) || aOverride.clip)) {
          const wStart = Number.isFinite(aOverride.moveStart)
            ? Number(aOverride.moveStart)
            : winStart;
          const wEnd = Number.isFinite(aOverride.moveEnd)
            ? Number(aOverride.moveEnd)
            : winEnd;
          let overridePos = Array.isArray(aOverride.position) ? aOverride.position : undefined;
          let cumDist = 0;
          if (Array.isArray(aOverride.path) && aOverride.path.length >= 2) {
            const p0 = aOverride.path[0] || [0, 0, 0];
            const p1 = aOverride.path[1] || p0;
            const u = clamp((pathTime - wStart) / Math.max(0.1, wEnd - wStart), 0, 1);
            overridePos = [
              lerp(Number(p0[0] ?? 0), Number(p1[0] ?? 0), u),
              lerp(Number(p0[1] ?? 0), Number(p1[1] ?? 0), u),
              lerp(Number(p0[2] ?? 0), Number(p1[2] ?? 0), u),
            ];
            cumDist = Math.hypot(
              overridePos[0] - Number(p0[0] ?? 0),
              overridePos[2] - Number(p0[2] ?? 0)
            );
          }
          overrideState = {
            clip: aOverride.clip || null,
            clipTime: pathTime - wStart,
            cumDist,
            position: overridePos,
            yaw: Number.isFinite(aOverride.yaw) ? Number(aOverride.yaw) : undefined,
            visible: aOverride.visible !== undefined ? Boolean(aOverride.visible) : undefined,
          };
        }

        const npcVehCtx = activeNpcVehContexts.get(actor.id) || null;
        const snap = actor.update(
          clampedFrame,
          evalT,
          lipsyncActor,
          lookPos,
          resolveSocketWorld,
          overrideState,
          npcVehCtx
        );
        if (aOverride && !overrideState) {
          if (Array.isArray(aOverride.position)) {
            actor.root.position.set(
              Number(aOverride.position[0] ?? actor.root.position.x),
              Number(aOverride.position[1] ?? actor.root.position.y),
              Number(aOverride.position[2] ?? actor.root.position.z)
            );
          }
          if (Number.isFinite(aOverride.yaw)) {
            actor.root.rotation.y = Number(aOverride.yaw);
          }
          if (aOverride.visible !== undefined) {
            actor.root.visible = Boolean(aOverride.visible);
          }
          actor.root.updateMatrixWorld(true);
        }

        actorSnapshots[actor.id] = snap;
      }
    }

    return { vehicleSnapshots, doorSnapshots, actorSnapshots, anyHeadlightsOn };
  }

  // Interactive Preview-only Director Free-Cam (never enabled during headless render=1)
  const freeCam = {
    enabled: false,
    position: new THREE.Vector3(0, 2.2, 6),
    yaw: 0,
    pitch: -0.15,
    fov: 75,
  };
  const freeCamEuler = new THREE.Euler(0, 0, 0, "YXZ");

  function applyFreeCamOverride() {
    if (!freeCam.enabled) return;
    camera.position.copy(freeCam.position);
    freeCamEuler.set(clamp(freeCam.pitch, -1.48, 1.48), freeCam.yaw, 0, "YXZ");
    camera.quaternion.setFromEuler(freeCamEuler);
    if (Math.abs(camera.fov - freeCam.fov) > 0.01) {
      camera.fov = freeCam.fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld(true);
    atmosphere.updateSunAnchor(freeCam.position);
    weatherSystem.update(lastFrameIndex / fps, camera, {
      practicalFactor: atmosphere.state.practicalFactor ?? 1.0,
      fogDensity: atmosphere.state.fogDensity ?? 0.0,
      fogColorHex: atmosphere.mood.fogColor,
      headlightsOn: lastAnyHeadlightsOn,
    });
  }

  function evaluateFrame(frameIndex) {
    const clampedFrame = clamp(Math.floor(frameIndex), 0, totalFrames - 1);
    lastFrameIndex = clampedFrame;
    const t = clampedFrame / fps;
    lastEvalT = t;

    // 0. Update deterministic time-based practical lights (flicker + mist halos + emissive lamps)
    atmosphere.updateForTime(t);
    const envPractical = atmosphere.state.practicalFactor ?? 1.0;
    const envFogDensity = atmosphere.state.fogDensity ?? 0.0;

    // 1. Update vehicles & set doors first so driver eye and steering sockets have exact world matrices
    const { vehicleSnapshots, doorSnapshots, anyHeadlightsOn } = evaluateWorldAtTime(
      clampedFrame,
      t,
      null,
      null,
      { updateVehicles: true, updateDoors: true, updateActors: false }
    );

    lastAnyHeadlightsOn = anyHeadlightsOn;

    // 2. Update 3D phone screen
    phoneScreenController.updateForTime(t, storyboard.pov?.phoneScreens);

    // 3. Update POV camera
    const camState = povCameraController.apply(t, getVehicleWorldAnchor);

    // 3B. Deterministic world & vehicle collision resolution (never clips cars/walls/cover)
    const activePovVehicleId = resolveActivePovVehicleId(t);
    if (worldCollision) {
      const colRes = worldCollision.resolveCharacterPosition(camState.position, {
        radius: 0.34,
        eyeHeight: Number(catalog.defaults?.eyeHeight ?? 1.64),
        mode: camState.mode,
        activeVehicleId: activePovVehicleId,
        vehicleStates: vehicleSnapshots,
        out: camState.position,
      });
      if (colRes.collided) {
        camera.position.copy(camState.position);
        camera.updateMatrixWorld(true);
      }
    }

    // 4. Keep sun shadow frustum & sky dome centered around protagonist
    atmosphere.updateSunAnchor(camState.position);

    // 5. Update full-body POV character (seated/crouch/walk rig) & IK hands + flashlight
    const carTransition = resolveCarTransition(t);
    let activeVehicleState = null;
    let activeVehicleEntry = null;
    let activeVehicleSnap = null;
    if (activePovVehicleId) {
      const vEntry = vehicleRegistry.get(activePovVehicleId);
      const vSnap = vehicleSnapshots[activePovVehicleId];
      if (vEntry && vSnap) {
        activeVehicleEntry = vEntry;
        activeVehicleSnap = vSnap;

        // Plug-and-play automatic door curve sync during enter_car / exit_car (unless manualDoor: true)
        const seatRig = vEntry.catalog?.seatRig || null;
        if (carTransition && seatRig && vEntry.spec?.manualDoor !== true) {
          const curve =
            carTransition.kind === "exit" ? seatRig.exitDoorCurve : seatRig.enterDoorCurve;
          const autoDoor = evalPiecewiseCurve(curve, carTransition.u);
          if (vSnap.doorFL < autoDoor) {
            vSnap.doorFL = Math.round(autoDoor * 1000) / 1000;
            if (vEntry.doorFL) {
              vEntry.doorFL.rotation.y = autoDoor * vEntry.doorOpenSign;
              vEntry.root.updateMatrixWorld(true);
            }
          }
        }

        if (vEntry.driverEyeNode) {
          vEntry.driverEyeNode.getWorldPosition(tmpSeatWorldPos);
        } else {
          tmpSeatWorldPos.set(vSnap.position[0], vSnap.position[1] + 1.195, vSnap.position[2]);
        }
        let seatHipsWorldPos = null;
        if (vEntry.driverSeatNode) {
          vEntry.driverSeatNode.getWorldPosition(tmpSeatHipsWorldPos);
          seatHipsWorldPos = tmpSeatHipsWorldPos;
        }
        activeVehicleState = {
          position: vSnap.position,
          yaw: vSnap.yaw,
          forwardAxis: vEntry.catalog?.forwardAxis || "-z",
          seatWorldPos: tmpSeatWorldPos,
          seatHipsWorldPos,
          floorClearanceY: Number(seatRig?.floorClearanceY ?? 0.4),
        };
      }
    }
    const povLoco = povLocoTable[clampedFrame] || {
      travelDistance: 0,
      moveSpeedMps: 0,
      moveYaw: null,
    };
    povBodyController?.updateBasePose(t, camState, {
      showHead: freeCam.enabled,
      vehicleState: activeVehicleState,
      moveSpeedMps: povLoco.moveSpeedMps,
      travelDistance: povLoco.travelDistance,
      moveYaw: povLoco.moveYaw,
      carTransition,
    });

    // Post-pose physical door-arc safety lock: door NEVER closes into protagonist's legs while inside sweep arc
    if (
      carTransition?.kind === "exit" &&
      carTransition.u > 0.3 &&
      carTransition.u < 0.96 &&
      activeVehicleEntry?.doorFL &&
      activeVehicleEntry.catalog?.seatRig &&
      activeVehicleEntry.spec?.manualDoor !== true &&
      activeVehicleSnap &&
      povBodyController?.getHipsWorldPosition?.(tmpHipsPos)
    ) {
      const seatRig = activeVehicleEntry.catalog.seatRig;
      activeVehicleEntry.doorFL.getWorldPosition(tmpHingePos);
      const distXZ = Math.hypot(
        tmpHipsPos.x - tmpHingePos.x,
        tmpHipsPos.z - tmpHingePos.z
      );
      const doorRadius = Number(seatRig.doorRadiusMeters ?? 1.38);
      const doorMaxAngle = Number(seatRig.doorMaxAngle ?? 1.22);
      if (distXZ < doorRadius && activeVehicleSnap.doorFL < doorMaxAngle) {
        activeVehicleSnap.doorFL = Math.round(doorMaxAngle * 1000) / 1000;
        activeVehicleEntry.doorFL.rotation.y = doorMaxAngle * activeVehicleEntry.doorOpenSign;
        activeVehicleEntry.root.updateMatrixWorld(true);
      }
    }

    if (
      carTransition &&
      povBodyController?.hasCarTransitionClip?.(carTransition.kind) &&
      povBodyController.getEyeWorldPosition(tmpBodyEyePos)
    ) {
      const eyeFollowW =
        smoothstep(0.0, 0.12, carTransition.u) *
        (1 - smoothstep(0.88, 1.0, carTransition.u));
      if (eyeFollowW > 1e-4) {
        camState.position.lerp(tmpBodyEyePos, eyeFollowW);
        camera.position.copy(camState.position);
        camera.updateMatrixWorld(true);
      }
    }
    povHandsController.update(t, camState, resolveSocketWorld, {
      practicalFactor: envPractical,
      fogDensity: envFogDensity,
    });

    // 6. Update actors (humanoids + quadrupeds) with lip-sync, heroClips & head tracking
    const { actorSnapshots } = evaluateWorldAtTime(
      clampedFrame,
      t,
      null,
      camState.position,
      { updateVehicles: false, updateDoors: false, updateActors: true }
    );

    lastCamState = camState;
    lastCamPosition = camState.position;
    lastActiveVehicleState = activeVehicleState;
    lastActiveVehicleEntry = activeVehicleEntry;
    lastActiveVehicleSnap = activeVehicleSnap;
    lastPovLoco = povLoco;
    lastCarTransition = carTransition;

    // 7. Update deterministic TSL post-processing uniforms
    postPipeline.setFrame(clampedFrame);
    postPipeline.setTension(freeCam.enabled ? 0.15 : camState.tension);
    const lookDistance = camState.position.distanceTo(camState.lookAt);
    postPipeline.setFocus({
      phoneFocus: camState.phoneFocus || 0,
      lookDistance,
      freeCamEnabled: freeCam.enabled,
    });

    // 8-9. If interactive Director Free-Cam is active, override view camera + sync weather;
    // otherwise update deterministic weather around POV camera
    if (freeCam.enabled) {
      applyFreeCamOverride();
    } else {
      weatherSystem.update(t, camera, {
        practicalFactor: envPractical,
        fogDensity: envFogDensity,
        fogColorHex: atmosphere.mood.fogColor,
        headlightsOn: anyHeadlightsOn,
      });
    }

    lastStateSnapshot = {
      episodeId: storyboard.episodeId || "ep",
      frame: clampedFrame,
      t: Math.round(t * 1000) / 1000,
      set: setId,
      mood: atmosphere.state.moodId,
      timeOfDay: atmosphere.state.timeOfDay,
      fog: atmosphere.state.fogMode,
      camera: {
        position: [
          Math.round(camState.position.x * 1000) / 1000,
          Math.round(camState.position.y * 1000) / 1000,
          Math.round(camState.position.z * 1000) / 1000,
        ],
        eulerYXZ: [
          Math.round(camState.euler.x * 1000) / 1000,
          Math.round(camState.euler.y * 1000) / 1000,
          Math.round(camState.euler.z * 1000) / 1000,
        ],
        fov: Math.round(camState.fov * 100) / 100,
        mode: camState.mode,
        phoneFocus: Math.round((camState.phoneFocus || 0) * 1000) / 1000,
        tension: Math.round((camState.tension || 0) * 1000) / 1000,
      },
      vehicles: vehicleSnapshots,
      doors: doorSnapshots,
      actors: actorSnapshots,
    };

    return { frame: clampedFrame, t };
  }

  const lastRenderStats = {
    drawCalls: 0,
    triangles: 0,
  };

  let hasRenderedCctvOnce = false;
  let lastCctvRenderedFrame = -9999;
  let lastCctvEnvKey = "";
  let renderInFlight = false;
  let renderPendingOpts = null;

  async function renderCurrentFrameOnce({ interactivePlay = false } = {}) {
    if (cctvController?.enabled) {
      cctvController.updateHud(lastEvalT, lastFrameIndex);
      const envKey = `${atmosphere.state.moodId}|${atmosphere.state.timeOfDay}|${atmosphere.state.fogMode}|${weatherSystem.state.weather}`;
      const frameOrEnvChanged =
        !hasRenderedCctvOnce ||
        lastFrameIndex !== lastCctvRenderedFrame ||
        envKey !== lastCctvEnvKey;
      const shouldRenderCctvFeed =
        frameOrEnvChanged &&
        (!interactivePlay ||
          !hasRenderedCctvOnce ||
          Math.abs(lastFrameIndex - lastCctvRenderedFrame) >= 6);
      if (shouldRenderCctvFeed) {
        const showProtagonistInCctv = storyboard.cctv?.showProtagonist === true;
        let appliedFutureState = false;
        let prevPovBodyVisible = null;
        await cctvController.renderFeed(
          (deltaSec) => {
            const tFuture = clamp(lastEvalT + deltaSec, 0, duration);
            const futureFrame = clamp(Math.round(tFuture * fps), 0, totalFrames - 1);
            const futureOverrides = findCctvFutureOverride(lastEvalT);
            if (futureOverrides) {
              if (futureOverrides.actors) {
                for (const actor of actors) {
                  const ao = futureOverrides.actors[actor.id];
                  if (ao && ao.visible !== undefined) {
                    savedActorVisibility.set(actor.id, actor.root.visible);
                  }
                }
              }
              evaluateWorldAtTime(
                futureFrame,
                tFuture,
                { ...futureOverrides, sourceT: lastEvalT },
                cctvController.camera?.position || lastCamPosition
              );
              appliedFutureState = true;
            } else {
              // Timeline REAL do episódio no futuro (veículos, portas, NPCs + seatRig reais)
              evaluateWorldAtTime(
                futureFrame,
                tFuture,
                null,
                cctvController.camera?.position || lastCamPosition
              );
              appliedFutureState = true;
            }
            if (povBodyController?.root && !showProtagonistInCctv) {
              prevPovBodyVisible = povBodyController.root.visible;
              povBodyController.root.visible = false;
            } else if (showProtagonistInCctv && povBodyController && lastCamState) {
              povBodyController.updateBasePose(lastEvalT, lastCamState, {
                showHead: true,
                vehicleState: lastActiveVehicleState,
                moveSpeedMps: lastPovLoco.moveSpeedMps,
                travelDistance: lastPovLoco.travelDistance,
                moveYaw: lastPovLoco.moveYaw,
                carTransition: lastCarTransition,
              });
            }
            scene.updateMatrixWorld(true);
          },
          () => {
            if (appliedFutureState) {
              evaluateWorldAtTime(lastFrameIndex, lastEvalT, null, lastCamPosition);
              for (const actor of actors) {
                if (savedActorVisibility.has(actor.id)) {
                  actor.root.visible = savedActorVisibility.get(actor.id);
                }
              }
              savedActorVisibility.clear();
              if (lastActiveVehicleEntry && lastActiveVehicleSnap) {
                if (lastActiveVehicleEntry.doorFL) {
                  lastActiveVehicleEntry.doorFL.rotation[lastActiveVehicleEntry.doorFLAxis] =
                    lastActiveVehicleSnap.doorFL * lastActiveVehicleEntry.doorOpenSign;
                }
                if (lastActiveVehicleEntry.doorFR && Number.isFinite(lastActiveVehicleSnap.doorFR)) {
                  lastActiveVehicleEntry.doorFR.rotation[lastActiveVehicleEntry.doorFRAxis] =
                    lastActiveVehicleSnap.doorFR * lastActiveVehicleEntry.doorFROpenSign;
                }
                lastActiveVehicleEntry.root.updateMatrixWorld(true);
              }
            }
            if (povBodyController?.root && !showProtagonistInCctv && prevPovBodyVisible !== null) {
              povBodyController.root.visible = prevPovBodyVisible;
            } else if (showProtagonistInCctv && povBodyController && lastCamState) {
              povBodyController.updateBasePose(lastEvalT, lastCamState, {
                showHead: freeCam.enabled,
                vehicleState: lastActiveVehicleState,
                moveSpeedMps: lastPovLoco.moveSpeedMps,
                travelDistance: lastPovLoco.travelDistance,
                moveYaw: lastPovLoco.moveYaw,
                carTransition: lastCarTransition,
              });
            }
            scene.updateMatrixWorld(true);
          }
        );
        hasRenderedCctvOnce = true;
        lastCctvRenderedFrame = lastFrameIndex;
        lastCctvEnvKey = envKey;
      }
    }
    renderer.info?.reset?.();
    postPipeline.render();
    const renderInfo = renderer.info?.render || {};
    const curDraws = Number(
      renderInfo.drawCalls !== undefined ? renderInfo.drawCalls : renderInfo.calls ?? 0
    );
    const curTris = Number(renderInfo.triangles ?? 0);
    // Guard against same-tick cached PassNode renders (which emit only 1 fullscreen post-quad)
    if (curDraws > 1 || lastRenderStats.drawCalls === 0) {
      lastRenderStats.drawCalls = curDraws;
      lastRenderStats.triangles = curTris;
    }
  }

  async function renderCurrentFrame(opts = {}) {
    if (renderInFlight) {
      renderPendingOpts = opts;
      return;
    }
    renderInFlight = true;
    try {
      await renderCurrentFrameOnce(opts);
      while (renderPendingOpts !== null) {
        const nextOpts = renderPendingOpts;
        renderPendingOpts = null;
        await renderCurrentFrameOnce(nextOpts);
      }
    } finally {
      renderInFlight = false;
    }
  }

  await renderer.compileAsync(scene, camera);
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }

  evaluateFrame(0);
  await renderCurrentFrame();

  const raycaster = new THREE.Raycaster();
  const pickNdc = new THREE.Vector2();
  const tmpTelemetryHeadWorld = new THREE.Vector3();
  const tmpTelemetryTorsoWorld = new THREE.Vector3();
  const tmpTelemetryCamSpace = new THREE.Vector3();
  const tmpTelemetryNdc = new THREE.Vector3();
  const tmpTelemetryTorsoNdc = new THREE.Vector3();

  function round3(v) {
    return Math.round(v * 1000) / 1000;
  }

  const api = {
    ready: true,
    getMetadata() {
      return {
        episodeId: storyboard.episodeId || "ep",
        width,
        height,
        fps,
        duration,
        totalFrames,
        mood: atmosphere.state.moodId,
        timeOfDay: atmosphere.state.timeOfDay,
        fog: atmosphere.state.fogMode,
        fogDensity: atmosphere.state.fogDensity,
        weather: weatherSystem.state.weather,
        preset: episodePresetId,
        defaultEnvironment: {
          moodId: initialMoodId,
          timeOfDay: initialTimeOfDay,
          fogMode: initialFogMode,
          weather: initialWeather,
          preset: episodePresetId,
        },
        availablePresets: Object.entries(EPISODE_PRESETS).map(([id, cfg]) => ({
          id,
          label: cfg.label || id,
          mood: cfg.mood,
          timeOfDay: cfg.timeOfDay,
          fog: cfg.fog,
          weather: cfg.weather,
          weatherOptions: { ...(cfg.weatherOptions || {}) },
        })),
        availableMoods: Object.entries(MOOD_PRESETS).map(([id, cfg]) => ({
          id,
          label: cfg.label || id,
          defaultHour: cfg.defaultHour ?? 12,
          isNight: Boolean(cfg.isNight),
        })),
        segments: storyboard.segments || [],
        lookCheckTimes: storyboard.lookCheckTimes || [],
        isWebGPU: Boolean(renderer.backend?.isWebGPUBackend),
      };
    },
    getSegments() {
      return storyboard.segments || [];
    },
    getEndingState() {
      evaluateFrame(totalFrames - 1);
      return lastStateSnapshot;
    },
    sampleMotionTelemetry(frameIndex) {
      evaluateFrame(frameIndex);
      camera.updateMatrixWorld(true);
      camera.updateProjectionMatrix();

      const enrichedActors = {};
      for (const [aId, a] of Object.entries(lastStateSnapshot.actors || {})) {
        const hp = Array.isArray(a.headWorldPos)
          ? a.headWorldPos
          : [a.position?.[0] ?? 0, (a.position?.[1] ?? 0) + 1.55, a.position?.[2] ?? 0];
        const tp = Array.isArray(a.torsoWorldPos)
          ? a.torsoWorldPos
          : [a.position?.[0] ?? 0, (a.position?.[1] ?? 0) + 0.96, a.position?.[2] ?? 0];

        tmpTelemetryHeadWorld.set(hp[0], hp[1], hp[2]);
        tmpTelemetryTorsoWorld.set(tp[0], tp[1], tp[2]);

        tmpTelemetryCamSpace.copy(tmpTelemetryHeadWorld).applyMatrix4(camera.matrixWorldInverse);
        const inFrontOfCamera = tmpTelemetryCamSpace.z < -0.15;
        const distToCamera = round3(tmpTelemetryCamSpace.length());

        tmpTelemetryNdc.copy(tmpTelemetryHeadWorld).project(camera);
        tmpTelemetryTorsoNdc.copy(tmpTelemetryTorsoWorld).project(camera);

        enrichedActors[aId] = {
          ...a,
          inFrontOfCamera,
          distToCamera,
          headNdc: [round3(tmpTelemetryNdc.x), round3(tmpTelemetryNdc.y), round3(tmpTelemetryNdc.z)],
          torsoNdc: [
            round3(tmpTelemetryTorsoNdc.x),
            round3(tmpTelemetryTorsoNdc.y),
            round3(tmpTelemetryTorsoNdc.z),
          ],
        };
      }

      return {
        frame: lastStateSnapshot.frame,
        t: lastStateSnapshot.t,
        camera: lastStateSnapshot.camera,
        vehicles: lastStateSnapshot.vehicles,
        doors: lastStateSnapshot.doors || {},
        actors: enrichedActors,
      };
    },
    async seek(frameIndex, { interactivePlay = false } = {}) {
      const res = evaluateFrame(frameIndex);
      await renderCurrentFrame({ interactivePlay });
      if (!interactivePlay) {
        const device = renderer.backend?.device;
        if (device?.queue?.onSubmittedWorkDone) {
          await device.queue.onSubmittedWorkDone();
        }
      }
      return res;
    },
    async setEnvironment({
      moodId,
      timeOfDay,
      fogMode,
      fogDensityOverride,
      weather,
      weatherOptions,
      render = true,
    } = {}) {
      const prevSunShadow = atmosphere.sunLight.castShadow;
      const prevFlashShadow = flashlightController.light.castShadow;
      const applied = atmosphere.applyEnvironment({
        moodId,
        timeOfDay,
        fogMode,
        fogDensityOverride,
      });
      if (weather !== undefined || weatherOptions !== undefined) {
        weatherSystem.setWeather({ weather, options: weatherOptions });
      }
      postPipeline.setMoodParams(applied.mood);
      flashlightController.setCastShadow(
        applied.shouldFlashlightCastShadow ?? (applied.mood.isNight || !isExterior)
      );

      const shadowModeChanged =
        prevSunShadow !== atmosphere.sunLight.castShadow ||
        prevFlashShadow !== flashlightController.light.castShadow;
      if (shadowModeChanged) {
        await renderer.compileAsync(scene, camera);
      }

      if (render) {
        evaluateFrame(lastFrameIndex);
        await renderCurrentFrame();
        const device = renderer.backend?.device;
        if (device?.queue?.onSubmittedWorkDone) {
          await device.queue.onSubmittedWorkDone();
        }
      }
      return this.getEnvironmentState();
    },
    async resetEnvironment({ render = true } = {}) {
      return this.setEnvironment({
        moodId: initialMoodId,
        timeOfDay: initialTimeOfDay,
        fogMode: initialFogMode,
        fogDensityOverride: initialFogDensityOverride,
        weather: initialWeather,
        weatherOptions: initialWeatherOptions,
        render,
      });
    },
    getEnvironmentState() {
      return {
        ...atmosphere.state,
        weather: weatherSystem.state.weather,
        weatherState: weatherSystem.state,
        defaults: {
          moodId: initialMoodId,
          timeOfDay: initialTimeOfDay,
          fogMode: initialFogMode,
          weather: initialWeather,
        },
      };
    },
    setFreeCamEnabled(enabled, { spawnBehindPov = true } = {}) {
      const nextEnabled = Boolean(enabled);
      if (nextEnabled && !freeCam.enabled && spawnBehindPov && lastStateSnapshot?.camera) {
        const p = lastStateSnapshot.camera.position;
        const e = lastStateSnapshot.camera.eulerYXZ;
        const yaw = Number(e?.[1] || 0);
        const fwdX = -Math.sin(yaw);
        const fwdZ = -Math.cos(yaw);
        freeCam.position.set(p[0] - fwdX * 2.4, Math.max(0.8, p[1] + 0.55), p[2] - fwdZ * 2.4);
        freeCam.yaw = yaw;
        freeCam.pitch = -0.18;
      }
      freeCam.enabled = nextEnabled;
      evaluateFrame(lastFrameIndex);
      renderCurrentFrame();
      return this.getFreeCamState();
    },
    setFreeCamPose({ position, yaw, pitch, fov } = {}) {
      if (Array.isArray(position) && position.length >= 3) {
        freeCam.position.set(Number(position[0]), Number(position[1]), Number(position[2]));
      }
      if (Number.isFinite(yaw)) freeCam.yaw = Number(yaw);
      if (Number.isFinite(pitch)) freeCam.pitch = clamp(Number(pitch), -1.48, 1.48);
      if (Number.isFinite(fov)) freeCam.fov = clamp(Number(fov), 40, 120);
      if (freeCam.enabled) {
        applyFreeCamOverride();
        renderCurrentFrame();
      }
      return this.getFreeCamState();
    },
    panFreeCam(deltaRight, deltaUp, { horizontalOnly = false } = {}) {
      if (!freeCam.enabled) return this.getFreeCamState();
      const sinY = Math.sin(freeCam.yaw);
      const cosY = Math.cos(freeCam.yaw);
      const sinP = Math.sin(freeCam.pitch);
      const cosP = Math.cos(freeCam.pitch);

      // Right vector (+X in camera space)
      const rx = cosY;
      const rz = -sinY;

      if (horizontalOnly) {
        // Dragging vertically slides along ground forward (-Z projected to XZ)
        const fx = -sinY;
        const fz = -cosY;
        freeCam.position.x += rx * deltaRight + fx * deltaUp;
        freeCam.position.z += rz * deltaRight + fz * deltaUp;
      } else {
        // Camera local Up vector
        const ux = sinY * sinP;
        const uy = cosP;
        const uz = cosY * sinP;
        freeCam.position.x += rx * deltaRight + ux * deltaUp;
        freeCam.position.y += uy * deltaUp;
        freeCam.position.z += rz * deltaRight + uz * deltaUp;
      }

      applyFreeCamOverride();
      renderCurrentFrame();
      return this.getFreeCamState();
    },
    dollyFreeCam(deltaForward) {
      if (!freeCam.enabled) return this.getFreeCamState();
      const cosP = Math.cos(freeCam.pitch);
      const sinP = Math.sin(freeCam.pitch);
      const sinY = Math.sin(freeCam.yaw);
      const cosY = Math.cos(freeCam.yaw);
      freeCam.position.x += -sinY * cosP * deltaForward;
      freeCam.position.y += sinP * deltaForward;
      freeCam.position.z += -cosY * cosP * deltaForward;
      applyFreeCamOverride();
      renderCurrentFrame();
      return this.getFreeCamState();
    },
    pickWorldPoint(ndcX, ndcY) {
      pickNdc.set(clamp(Number(ndcX), -1, 1), clamp(Number(ndcY), -1, 1));
      camera.updateMatrixWorld(true);
      raycaster.setFromCamera(pickNdc, camera);
      const isIgnoredPick = (obj) => {
        if (!obj) return true;
        const name = obj.name || "";
        return (
          name === "Procedural_SkyDome" ||
          name.startsWith("Weather_") ||
          name.endsWith("_Raindrops")
        );
      };
      const pickables = scene.children.filter(
        (obj) => obj && obj.visible && !isIgnoredPick(obj)
      );
      const hits = raycaster.intersectObjects(pickables, true);
      for (const hit of hits) {
        if (!hit.object || isIgnoredPick(hit.object)) continue;
        return {
          hit: true,
          point: [
            Math.round(hit.point.x * 100) / 100,
            Math.round(hit.point.y * 100) / 100,
            Math.round(hit.point.z * 100) / 100,
          ],
          distance: Math.round(hit.distance * 100) / 100,
          objectName: hit.object.name || hit.object.parent?.name || "mesh",
        };
      }
      return { hit: false, point: null, distance: null, objectName: null };
    },
    getRenderStats() {
      let sceneTriangles = lastRenderStats.triangles;
      if (sceneTriangles <= 0) {
        let counted = 0;
        scene.traverse((obj) => {
          if (!obj.visible || !obj.isMesh || !obj.geometry) return;
          const geo = obj.geometry;
          if (geo.index) {
            counted += Math.floor(geo.index.count / 3);
          } else if (geo.attributes?.position) {
            counted += Math.floor(geo.attributes.position.count / 3);
          }
        });
        sceneTriangles = counted;
      }
      return {
        backend: renderer.backend?.isWebGPUBackend ? "WebGPU" : "WebGL2",
        calls: lastRenderStats.drawCalls,
        drawCalls: lastRenderStats.drawCalls,
        triangles: sceneTriangles,
      };
    },
    getFreeCamState() {
      return {
        enabled: freeCam.enabled,
        position: [
          Math.round(freeCam.position.x * 100) / 100,
          Math.round(freeCam.position.y * 100) / 100,
          Math.round(freeCam.position.z * 100) / 100,
        ],
        yaw: Math.round(freeCam.yaw * 1000) / 1000,
        pitch: Math.round(freeCam.pitch * 1000) / 1000,
        fov: freeCam.fov,
        povCamera: lastStateSnapshot?.camera || null,
        vehicles: lastStateSnapshot?.vehicles || {},
      };
    },
    setViewportSize(newW, newH) {
      const w = Math.max(160, Math.round(Number(newW) || width));
      const h = Math.max(160, Math.round(Number(newH) || height));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderCurrentFrame();
    },
    dispose() {
      cctvController?.dispose?.();
      postPipeline.dispose?.();
      weatherSystem.dispose?.();
      surfaceDetailController?.dispose?.();
      scatterController?.dispose?.();
      worldCollision?.dispose?.();
      flashlightController.dispose?.();
      for (const v of vehicleRegistry.values()) {
        for (const cone of v.headlightCones || []) {
          cone.dispose?.();
        }
        v.rearviewMirror?.dispose?.();
      }
      atmosphere.dispose();
      phoneScreenController.dispose();
      povHandsController.dispose();
      povBodyController?.dispose();
      for (const actor of actors) {
        actor.dispose();
      }
      renderer.dispose();
    },
  };

  window.__THREE_VIDEO__ = api;
  return api;
}