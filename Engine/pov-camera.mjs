import * as THREE from "three/webgpu";

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smootherstep(edge0, edge1, x) {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const u = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return u * u * u * (u * (u * 6 - 15) + 10);
}

function smootherstepDeriv(u) {
  const c = clamp(u, 0, 1);
  const inv = 1 - c;
  return 30 * c * c * inv * inv;
}

// Deterministic C2 whip-pan curve: ~8% anticipation -> rapid sweep -> ~4% damped overshoot -> clean settle
function evalWhipPanCurve(u) {
  const c = clamp(u, 0, 1);
  const uAnt = 0.14;
  const uOver = 0.62;
  const antAmp = 0.078;
  const overAmp = 0.04;

  if (c <= uAnt) {
    return lerp(0, -antAmp, smootherstep(0, uAnt, c));
  }
  if (c <= uOver) {
    return lerp(-antAmp, 1 + overAmp, smootherstep(uAnt, uOver, c));
  }
  return lerp(1 + overAmp, 1, smootherstep(uOver, 1, c));
}

function toVec3(arr, fallback = [0, 1.64, 0]) {
  const src = Array.isArray(arr) && arr.length >= 3 ? arr : fallback;
  return new THREE.Vector3(Number(src[0]), Number(src[1]), Number(src[2]));
}

function sampleKeyframes(keyframes, t) {
  if (!Array.isArray(keyframes) || keyframes.length === 0) {
    const def = { t: 0, mode: "idle_tense", position: [0, 1.64, 4], lookAt: [0, 1.5, 0], fov: 105, tension: 0.3 };
    return { prev: def, next: def, prevIndex: 0, alpha: 0, u: 0, dt: 0 };
  }
  if (t <= keyframes[0].t) {
    return { prev: keyframes[0], next: keyframes[0], prevIndex: 0, alpha: 0, u: 0, dt: 0 };
  }
  const lastIdx = keyframes.length - 1;
  const last = keyframes[lastIdx];
  if (t >= last.t) {
    return { prev: last, next: last, prevIndex: lastIdx, alpha: 1, u: 1, dt: 0 };
  }

  for (let i = 0; i < lastIdx; i++) {
    const a = keyframes[i];
    const b = keyframes[i + 1];
    if (t >= a.t && t <= b.t) {
      const dt = b.t - a.t;
      const u = dt > 1e-6 ? clamp((t - a.t) / dt, 0, 1) : 1;
      const alpha = smootherstep(a.t, b.t, t);
      return { prev: a, next: b, prevIndex: i, alpha, u, dt };
    }
  }
  return { prev: last, next: last, prevIndex: lastIdx, alpha: 1, u: 1, dt: 0 };
}

function resolveKeyframePose(kf, getVehicleWorldAnchor) {
  const mode = kf.mode || "idle_tense";
  const hasExplicitPos = Array.isArray(kf.position) && kf.position.length >= 3;
  const useVehicleAnchor =
    Boolean(kf.vehicleId && getVehicleWorldAnchor) &&
    mode !== "enter_car" &&
    !(mode === "exit_car" && hasExplicitPos);

  if (useVehicleAnchor) {
    const anchor = getVehicleWorldAnchor(kf.vehicleId);
    if (anchor) {
      const pos = anchor.driverEyePos.clone();
      if (Array.isArray(kf.seatOffset)) {
        const seatLocal = toVec3(kf.seatOffset, [0, 0, 0]);
        pos.add(seatLocal.applyQuaternion(anchor.vehicleQuat));
      }
      let lookAt;
      if (Array.isArray(kf.lookOffset)) {
        const localOffset = toVec3(kf.lookOffset, [0, 0, -10]);
        lookAt = localOffset.applyQuaternion(anchor.vehicleQuat).add(pos);
      } else if (Array.isArray(kf.lookAt)) {
        lookAt = toVec3(kf.lookAt);
      } else {
        lookAt = new THREE.Vector3(0, 0, -10).applyQuaternion(anchor.vehicleQuat).add(pos);
      }
      return { pos, lookAt, mode, fromVehicleAnchor: true };
    }
  }

  const pos = toVec3(kf.position, [0, 1.64, 4]);
  if (mode === "crouch" && kf.crouchOffset !== undefined && kf.crouchOffset !== null) {
    if (Array.isArray(kf.crouchOffset) && kf.crouchOffset.length >= 3) {
      pos.x += Number(kf.crouchOffset[0]) || 0;
      pos.y += Number(kf.crouchOffset[1]) || 0;
      pos.z += Number(kf.crouchOffset[2]) || 0;
    } else {
      const num = Number(kf.crouchOffset);
      if (Number.isFinite(num)) {
        pos.y -= Math.abs(num);
      }
    }
  }

  const lookAt = toVec3(kf.lookAt, [0, 1.5, 0]);
  return { pos, lookAt, mode, fromVehicleAnchor: false };
}

function resolvePeekSign(kf, deltaPos, baseRight) {
  if (kf && kf.peekSign !== undefined && kf.peekSign !== null) {
    const num = Number(kf.peekSign);
    if (Number.isFinite(num) && num !== 0) {
      return num < 0 ? -1 : 1;
    }
  }
  if (deltaPos && baseRight) {
    const lateral = deltaPos.dot(baseRight);
    if (Math.abs(lateral) > 0.08) {
      return lateral < 0 ? -1 : 1;
    }
  }
  return 1;
}

function computeModeOffsets(mode, t, tension, opts = {}) {
  const offsetPos = new THREE.Vector3(0, 0, 0);
  let rollRad = 0;
  let yawShake = 0;
  let pitchShake = 0;

  if (mode === "idle_tense") {
    const breath = Math.sin(t * 1.45) * 0.012 + Math.sin(t * 0.71) * 0.006;
    offsetPos.y = breath * (1 + tension * 0.7);
    offsetPos.x = Math.sin(t * 0.53) * 0.008;
    rollRad = Math.sin(t * 0.62) * 0.006 * (1 + tension);
  } else if (mode === "walk_cautious") {
    const freq = 1.55 * Math.PI * 2;
    offsetPos.y = Math.abs(Math.sin(t * freq * 0.5)) * 0.042 - 0.021;
    offsetPos.x = Math.sin(t * freq * 0.5) * 0.024;
    rollRad = Math.sin(t * freq * 0.5) * 0.018;
  } else if (mode === "walk_hurried") {
    const freq = 2.25 * Math.PI * 2;
    offsetPos.y = Math.abs(Math.sin(t * freq * 0.5)) * 0.064 - 0.032;
    offsetPos.x = Math.sin(t * freq * 0.5) * 0.036;
    rollRad = Math.sin(t * freq * 0.5) * 0.028;
    pitchShake = Math.sin(t * 7.3) * 0.006 * tension;
  } else if (mode === "enter_car") {
    offsetPos.y = Math.sin(t * 2.1) * 0.018;
    rollRad = Math.sin(t * 1.7) * 0.035;
  } else if (mode === "exit_car") {
    offsetPos.y = Math.sin(t * 1.95) * 0.016;
    offsetPos.x = Math.sin(t * 1.35) * 0.012;
    rollRad = Math.sin(t * 1.55) * 0.028;
  } else if (mode === "driving_cockpit") {
    // Low-frequency chassis/asphalt vibration
    offsetPos.y = Math.sin(t * 17.3) * 0.0032 + Math.sin(t * 29.1) * 0.0018;
    offsetPos.x = Math.sin(t * 11.7) * 0.0022;
    rollRad = Math.sin(t * 2.4) * 0.0045;
  } else if (mode === "crouch") {
    // Shorter, tense breathing + damped head-bob while crouch-walking + subtle tension lean
    const moveFactor = clamp(Number(opts.moveFactor ?? 0), 0, 1);
    const tenseBreath = Math.sin(t * 2.25) * 0.0085 + Math.sin(t * 4.5 + 0.6) * 0.0028;
    offsetPos.y = tenseBreath * (0.85 + tension * 0.65);
    offsetPos.x = Math.sin(t * 0.85) * 0.0045;

    const stepPhase = t * 1.35 * Math.PI;
    offsetPos.y += (Math.abs(Math.sin(stepPhase)) * 0.024 - 0.012) * moveFactor;
    offsetPos.x += Math.sin(stepPhase) * 0.016 * moveFactor;

    const tensionLean = -0.028 * (0.5 + 0.5 * tension);
    rollRad =
      tensionLean +
      Math.sin(t * 1.15) * 0.008 * (1 + tension * 0.6) +
      Math.sin(stepPhase) * 0.012 * moveFactor;
    pitchShake = Math.sin(t * 2.25) * 0.003 * (0.5 + tension);
  } else if (mode === "peek_side") {
    const sign = opts.peekSign < 0 ? -1 : 1;
    const amount = clamp(Number(opts.peekAmount ?? 1), 0, 1.5);
    const microBreath = Math.sin(t * 1.85) * 0.0065 + Math.sin(t * 0.92) * 0.003;
    offsetPos.x = sign * 0.2 * amount + Math.sin(t * 0.78) * 0.004;
    offsetPos.y = -0.04 * amount + microBreath * (0.85 + tension * 0.45);
    // Smooth organic roll (~0.095–0.110 rad at amount=1) leaning out into the peek direction
    rollRad = -sign * (0.095 + 0.015 * tension) * amount + Math.sin(t * 1.25) * 0.006;
  } else if (mode === "whip_pan") {
    const breath = Math.sin(t * 2.1) * 0.0085 + Math.sin(t * 0.95) * 0.004;
    offsetPos.y = breath * (1 + tension * 0.55);
    offsetPos.x = Math.sin(t * 0.75) * 0.005;
    rollRad = Math.sin(t * 0.85) * 0.006 * (1 + tension * 0.6);
  } else if (mode === "panic_scan") {
    offsetPos.y = Math.sin(t * 6.5) * 0.009 * (0.5 + tension);
    offsetPos.x = Math.sin(t * 8.1) * 0.008 * (0.5 + tension);
    yawShake = (Math.sin(t * 11.3) * 0.01 + Math.sin(t * 19.7) * 0.005) * tension;
    pitchShake = (Math.cos(t * 13.1) * 0.007 + Math.sin(t * 23.3) * 0.004) * tension;
    rollRad = Math.sin(t * 5.2) * 0.018 * tension;
  }

  // Subtle heartbeat/nervous tremor when tension is elevated in any mode
  if (tension > 0.6 && mode !== "panic_scan") {
    const tremor = (tension - 0.6) / 0.4;
    yawShake += Math.sin(t * 14.7) * 0.005 * tremor;
    pitchShake += Math.cos(t * 17.9) * 0.004 * tremor;
  }

  return { offsetPos, rollRad, yawShake, pitchShake };
}

function getPhoneFocusBlend(t, handWindows) {
  if (!Array.isArray(handWindows)) return 0;
  const fadeSec = 0.35;
  let best = 0;

  for (const win of handWindows) {
    const hasFocus = Boolean(win.right?.phoneFocus || win.left?.phoneFocus);
    if (!hasFocus) continue;
    const start = Number(win.start ?? 0);
    const end = Number(win.end ?? 0);
    if (t < start - fadeSec || t > end + fadeSec) continue;

    const fadeIn = smootherstep(start - fadeSec, start + fadeSec * 0.5, t);
    const fadeOut = 1 - smootherstep(end - fadeSec * 0.5, end + fadeSec, t);
    best = Math.max(best, fadeIn * fadeOut);
  }
  return clamp(best, 0, 1);
}

export function createPovCameraController(camera, povSpec) {
  const keyframes = Array.isArray(povSpec?.keyframes) ? povSpec.keyframes : [];
  const handWindows = Array.isArray(povSpec?.hands) ? povSpec.hands : [];
  const baseFov = Number(povSpec?.baseFov ?? 105);

  const tmpMatrix = new THREE.Matrix4();
  const tmpUp = new THREE.Vector3(0, 1, 0);
  const tmpEuler = new THREE.Euler(0, 0, 0, "YXZ");
  const tmpQuat = new THREE.Quaternion();
  const tmpDeltaPos = new THREE.Vector3();
  const tmpDirA = new THREE.Vector3();
  const tmpDirB = new THREE.Vector3();
  const tmpWhipAxis = new THREE.Vector3();
  const tmpWhipQuat = new THREE.Quaternion();
  const tmpWhipDir = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();

  function evaluateRaw(t, getVehicleWorldAnchor) {
    const { prev, next, prevIndex, alpha, u, dt } = sampleKeyframes(keyframes, t);
    const poseA = resolveKeyframePose(prev, getVehicleWorldAnchor);
    const poseB = resolveKeyframePose(next, getVehicleWorldAnchor);

    const pos = poseA.pos.clone().lerp(poseB.pos, alpha);
    const lookAt = poseA.lookAt.clone().lerp(poseB.lookAt, alpha);

    tmpDeltaPos.subVectors(poseB.pos, poseA.pos);
    const horizDist = Math.hypot(tmpDeltaPos.x, tmpDeltaPos.z);
    const moveSpeed = dt > 1e-4 ? (horizDist / dt) * smootherstepDeriv(u) : 0;
    const moveFactor = clamp((moveSpeed - 0.08) / 0.85, 0, 1);

    // Keep clean low entry arc when entering car (avoid roof clipping)
    const activeMode = alpha < 0.5 ? poseA.mode : poseB.mode;
    let transitionRoll = 0;
    if (poseA.mode === "enter_car" && poseB.mode !== "enter_car") {
      const duck = Math.sin(alpha * Math.PI) * -0.06;
      pos.y += duck;
    }

    // Symmetric organic exit_car arc: slide out laterally past door frame before rising, with subtle roll
    const isSeatedA =
      poseA.fromVehicleAnchor || poseA.mode === "driving_cockpit" || poseA.mode === "panic_scan";
    const isDirectSeatExit =
      (isSeatedA && poseB.mode === "exit_car" && !poseB.fromVehicleAnchor) ||
      (poseA.mode === "exit_car" && poseA.fromVehicleAnchor && !poseB.fromVehicleAnchor);
    const isExitRise =
      poseA.mode === "exit_car" &&
      !poseA.fromVehicleAnchor &&
      poseB.mode !== "exit_car" &&
      poseB.mode !== "driving_cockpit" &&
      poseB.mode !== "enter_car" &&
      !poseB.fromVehicleAnchor;

    if (isDirectSeatExit || isExitRise) {
      const sinPi = Math.sin(alpha * Math.PI);
      const duckPeak = isDirectSeatExit ? -0.082 : -0.042;
      const horizLead = isDirectSeatExit ? 0.14 : 0.07;
      const alphaHoriz = clamp(alpha + sinPi * horizLead, 0, 1);
      pos.x = lerp(poseA.pos.x, poseB.pos.x, alphaHoriz);
      pos.z = lerp(poseA.pos.z, poseB.pos.z, alphaHoriz);
      pos.y += Math.sin(Math.pow(clamp(alpha, 0, 1), 0.82) * Math.PI) * duckPeak;

      tmpMatrix.lookAt(pos, lookAt, tmpUp);
      tmpQuat.setFromRotationMatrix(tmpMatrix);
      tmpRight.set(1, 0, 0).applyQuaternion(tmpQuat);
      const exitLat = tmpDeltaPos.dot(tmpRight);
      const exitRollSign = Math.abs(exitLat) > 0.02 ? (exitLat >= 0 ? -1 : 1) : -1;
      transitionRoll += sinPi * (isDirectSeatExit ? 0.072 : 0.044) * exitRollSign;
    }

    // Controlled whip-pan: deterministic anticipation (~8%) + damped overshoot (~4%) + +2.5 deg FOV pulse
    const isWhipSegment =
      dt > 1e-4 &&
      (Boolean(next.whipPan) ||
        next.mode === "whip_pan" ||
        (prevIndex === 0 && (Boolean(prev.whipPan) || prev.mode === "whip_pan")));
    let whipFovPulse = 0;
    if (isWhipSegment) {
      tmpDirA.subVectors(poseA.lookAt, poseA.pos);
      tmpDirB.subVectors(poseB.lookAt, poseB.pos);
      const distA = tmpDirA.length();
      const distB = tmpDirB.length();
      if (distA > 1e-4 && distB > 1e-4) {
        tmpDirA.divideScalar(distA);
        tmpDirB.divideScalar(distB);
        const dot = clamp(tmpDirA.dot(tmpDirB), -1, 1);
        const angle = Math.acos(dot);
        if (angle > 1e-4) {
          if (angle > Math.PI - 1e-4) {
            tmpWhipAxis.copy(tmpUp);
          } else {
            tmpWhipAxis.crossVectors(tmpDirA, tmpDirB).normalize();
          }
          const w = evalWhipPanCurve(u);
          tmpWhipQuat.setFromAxisAngle(tmpWhipAxis, angle * w);
          tmpWhipDir.copy(tmpDirA).applyQuaternion(tmpWhipQuat);
          const dist = lerp(distA, distB, alpha);
          lookAt.copy(pos).addScaledVector(tmpWhipDir, dist);

          const whipBell = Math.sin(clamp((u - 0.08) / 0.84, 0, 1) * Math.PI);
          const whipPulse = whipBell * whipBell;
          whipFovPulse = whipPulse * 2.5;

          // Subtle kinetic neck roll proportional to horizontal turn direction
          tmpMatrix.lookAt(pos, lookAt, tmpUp);
          tmpQuat.setFromRotationMatrix(tmpMatrix);
          tmpRight.set(1, 0, 0).applyQuaternion(tmpQuat);
          const turnLat = tmpDirB.clone().sub(tmpDirA).dot(tmpRight);
          if (Math.abs(turnLat) > 1e-3) {
            const turnScale = clamp(angle / 1.2, 0, 1);
            transitionRoll += whipPulse * 0.026 * turnScale * (turnLat > 0 ? -1 : 1);
          }
        }
      }
    }

    const rawFov = lerp(prev.fov ?? baseFov, next.fov ?? baseFov, alpha);
    const tension = clamp(lerp(prev.tension ?? 0.35, next.tension ?? 0.35, alpha), 0, 1);
    const phoneFocus = getPhoneFocusBlend(t, handWindows);
    const fov = lerp(rawFov + whipFovPulse, 76, phoneFocus);

    tmpMatrix.lookAt(pos, lookAt, tmpUp);
    tmpQuat.setFromRotationMatrix(tmpMatrix);
    tmpRight.set(1, 0, 0).applyQuaternion(tmpQuat);

    const peekSignA = resolvePeekSign(prev, tmpDeltaPos, tmpRight);
    const peekSignB = resolvePeekSign(next, tmpDeltaPos, tmpRight);
    const optsA = { moveFactor, peekSign: peekSignA, peekAmount: prev.peekAmount };
    const optsB = { moveFactor, peekSign: peekSignB, peekAmount: next.peekAmount };

    const needBlendOffsets =
      poseA.mode !== poseB.mode ||
      (poseA.mode === "peek_side" &&
        (peekSignA !== peekSignB || (prev.peekAmount ?? 1) !== (next.peekAmount ?? 1)));

    let offsets;
    if (needBlendOffsets) {
      const offA = computeModeOffsets(poseA.mode, t, tension, optsA);
      const offB = computeModeOffsets(poseB.mode, t, tension, optsB);
      offsets = {
        offsetPos: offA.offsetPos.lerp(offB.offsetPos, alpha),
        rollRad: lerp(offA.rollRad, offB.rollRad, alpha),
        yawShake: lerp(offA.yawShake, offB.yawShake, alpha),
        pitchShake: lerp(offA.pitchShake, offB.pitchShake, alpha),
      };
    } else {
      offsets = computeModeOffsets(activeMode, t, tension, optsB);
    }

    tmpEuler.setFromQuaternion(tmpQuat, "YXZ");

    const localOffset = offsets.offsetPos.clone().applyQuaternion(tmpQuat);
    pos.add(localOffset);

    tmpEuler.y += offsets.yawShake;
    tmpEuler.x = clamp(tmpEuler.x + offsets.pitchShake, -1.35, 1.35);
    tmpEuler.z += offsets.rollRad + transitionRoll;
    tmpQuat.setFromEuler(tmpEuler);

    return {
      position: pos,
      quaternion: tmpQuat.clone(),
      euler: tmpEuler.clone(),
      lookAt,
      fov,
      tension,
      mode: activeMode,
      phoneFocus,
    };
  }

  return {
    apply(t, getVehicleWorldAnchor) {
      const state = evaluateRaw(t, getVehicleWorldAnchor);
      const laggedState = evaluateRaw(Math.max(0, t - 0.08), getVehicleWorldAnchor);

      camera.position.copy(state.position);
      camera.quaternion.copy(state.quaternion);

      if (Math.abs(camera.fov - state.fov) > 0.01) {
        camera.fov = state.fov;
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld(true);

      const forwardLag = new THREE.Vector3(0, 0, -10)
        .applyQuaternion(laggedState.quaternion)
        .add(laggedState.position);

      return {
        ...state,
        laggedQuaternion: laggedState.quaternion,
        laggedLookAt: forwardLag,
        yawDeltaLag: state.euler.y - laggedState.euler.y,
        pitchDeltaLag: state.euler.x - laggedState.euler.x,
      };
    },
  };
}