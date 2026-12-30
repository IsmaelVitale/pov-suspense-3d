import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { applyF2FModelStyle } from "./style-preset.mjs";

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smootherstep(edge0, edge1, x) {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const u = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return u * u * u * (u * (u * 6 - 15) + 10);
}

function buildLowPolyHandMesh(side = "right") {
  const sign = side === "right" ? 1 : -1;
  const group = new THREE.Group();
  group.name = `POV_Hand_${side}`;

  const sleeveMat = new THREE.MeshStandardNodeMaterial({
    color: 0x222933,
    roughness: 0.85,
    metalness: 0.05,
    flatShading: true,
  });
  const skinMat = new THREE.MeshStandardNodeMaterial({
    color: 0xd4a482,
    roughness: 0.78,
    metalness: 0.02,
    flatShading: true,
  });

  // Forearm sleeve
  const forearmGeo = new THREE.CylinderGeometry(0.044, 0.052, 0.34, 7);
  forearmGeo.rotateX(Math.PI / 2);
  const forearm = new THREE.Mesh(forearmGeo, sleeveMat);
  forearm.position.set(0, -0.01, 0.19);
  group.add(forearm);

  // Palm
  const palmGeo = new THREE.BoxGeometry(0.078, 0.032, 0.092);
  const palm = new THREE.Mesh(palmGeo, skinMat);
  palm.position.set(0, 0, -0.01);
  group.add(palm);

  // Stylized fingers slightly curled to hold items
  const fingerGeo = new THREE.BoxGeometry(0.016, 0.018, 0.062);
  for (let i = 0; i < 4; i++) {
    const finger = new THREE.Mesh(fingerGeo, skinMat);
    const fx = (-0.027 + i * 0.018) * sign;
    finger.position.set(fx, -0.008, -0.072);
    finger.rotation.x = 0.35;
    group.add(finger);
  }

  // Thumb
  const thumbGeo = new THREE.BoxGeometry(0.02, 0.018, 0.052);
  const thumb = new THREE.Mesh(thumbGeo, skinMat);
  thumb.position.set(-0.045 * sign, 0.008, -0.035);
  thumb.rotation.y = 0.45 * sign;
  thumb.rotation.x = 0.18;
  group.add(thumb);

  // Prop mount point inside the palm
  const mount = new THREE.Object3D();
  mount.name = `POV_PropMount_${side}`;
  mount.position.set(-0.01 * sign, 0.03, -0.05);
  group.add(mount);

  group.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = false;
      obj.receiveShadow = true;
    }
  });

  return { group, mount };
}

function buildProceduralPhone(screenTexture) {
  const phoneGroup = new THREE.Group();
  phoneGroup.name = "Prop_Phone_3D";

  const bodyGeo = new THREE.BoxGeometry(0.082, 0.168, 0.01);
  const bodyMat = new THREE.MeshStandardNodeMaterial({
    color: 0x16191f,
    roughness: 0.48,
    metalness: 0.35,
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  phoneGroup.add(body);

  const screenGeo = new THREE.PlaneGeometry(0.075, 0.154);
  const screenMat = new THREE.MeshBasicNodeMaterial({
    map: screenTexture,
  });
  const screen = new THREE.Mesh(screenGeo, screenMat);
  screen.name = "Phone_Screen";
  screen.position.z = 0.0056;
  phoneGroup.add(screen);

  // Subtle localized cool-blue glow emitted by the phone screen (positioned away from wrist to avoid inverse-square blowout)
  const screenGlow = new THREE.PointLight(0x7ab4ff, 0.0, 1.15, 1.55);
  screenGlow.name = "Phone_Screen_Glow";
  screenGlow.position.set(0, 0.055, 0.17);
  screenGlow.castShadow = false;
  phoneGroup.add(screenGlow);

  return phoneGroup;
}

function buildProceduralFlashlight() {
  const group = new THREE.Group();
  group.name = "Prop_Flashlight_3D";

  const bodyMat = new THREE.MeshStandardNodeMaterial({
    color: 0x1a1f26,
    roughness: 0.72,
    metalness: 0.2,
    flatShading: true,
  });
  const handleGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.16, 8);
  handleGeo.rotateX(Math.PI / 2);
  const handle = new THREE.Mesh(handleGeo, bodyMat);
  group.add(handle);

  // CylinderGeometry(radiusTop -> +Z after rotateX(+PI/2), radiusBottom -> -Z front bezel)
  const headGeo = new THREE.CylinderGeometry(0.019, 0.028, 0.05, 8);
  headGeo.rotateX(Math.PI / 2);
  const head = new THREE.Mesh(headGeo, bodyMat);
  head.position.z = -0.095;
  group.add(head);

  // Recessed front lens facing strictly -Z (away from camera, invisible from behind)
  const lensGeo = new THREE.CircleGeometry(0.021, 8);
  const lensMat = new THREE.MeshBasicNodeMaterial({
    color: 0xe6f2ff,
    side: THREE.FrontSide,
  });
  const lens = new THREE.Mesh(lensGeo, lensMat);
  lens.name = "Flashlight_Lens";
  lens.position.z = -0.118;
  lens.rotation.y = Math.PI;
  group.add(lens);
  group.position.set(0, 0.015, -0.055);

  return group;
}

function buildProceduralKeys() {
  const group = new THREE.Group();
  group.name = "Prop_Keys_3D";

  const fobMat = new THREE.MeshStandardNodeMaterial({
    color: 0x181a1e,
    roughness: 0.6,
    metalness: 0.15,
  });
  const metalMat = new THREE.MeshStandardNodeMaterial({
    color: 0x9aa4b0,
    roughness: 0.35,
    metalness: 0.75,
  });

  const fob = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.012, 0.048), fobMat);
  group.add(fob);

  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.003, 0.042), metalMat);
  blade.position.set(0, 0, -0.042);
  group.add(blade);

  const key2 = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.003, 0.036), metalMat);
  key2.position.set(0.014, -0.004, -0.03);
  key2.rotation.y = -0.35;
  group.add(key2);

  return group;
}

function buildProceduralCup() {
  const group = new THREE.Group();
  group.name = "Prop_Cup_3D";

  const cupMat = new THREE.MeshStandardNodeMaterial({
    color: 0xd9d4c7,
    roughness: 0.85,
    metalness: 0.02,
    flatShading: true,
  });
  const lidMat = new THREE.MeshStandardNodeMaterial({
    color: 0x262626,
    roughness: 0.65,
    metalness: 0.05,
  });

  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.031, 0.125, 10), cupMat);
  cup.position.y = 0.02;
  group.add(cup);

  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.044, 0.016, 10), lidMat);
  lid.position.y = 0.088;
  group.add(lid);

  return group;
}

function shouldAttemptPropGlb(propMeta) {
  if (!propMeta?.file) return false;
  if (propMeta.fallbackProcedural === true && propMeta.exists !== true) return false;
  return true;
}

async function tryLoadOptionalGlb(loader, url, onLoaded) {
  if (!url) return null;
  try {
    const gltf = await loader.loadAsync(url);
    applyF2FModelStyle(gltf.scene);
    if (onLoaded) onLoaded(gltf.scene);
    return gltf.scene;
  } catch {
    return null;
  }
}

function classifySocketKind(socketRef) {
  if (!socketRef) return null;
  const lower = String(socketRef).toLowerCase();
  if (lower.includes("steering")) return "steering";
  if (lower.includes("door_handle") || lower.includes("doorknob")) return "door_handle";
  if (lower.includes("ignition")) return "ignition";
  return "socket";
}

export async function createPovHandsController({
  scene,
  camera,
  catalogProps,
  phoneScreenController,
  handWindows,
  flashlightController,
  povBodyController = null,
}) {
  const loader = new GLTFLoader();
  const windows = (Array.isArray(handWindows) ? handWindows.slice() : []).sort(
    (a, b) => Number(a?.start ?? 0) - Number(b?.start ?? 0)
  );

  function buildMountOnly(side) {
    const sign = side === "right" ? 1 : -1;
    const group = new THREE.Group();
    group.name = `POV_HandMount_${side}`;
    const mount = new THREE.Object3D();
    mount.name = `POV_PropMount_${side}`;
    mount.position.set(-0.01 * sign, 0.03, -0.05);
    group.add(mount);
    return { group, mount };
  }

  const leftHand = povBodyController ? buildMountOnly("left") : buildLowPolyHandMesh("left");
  const rightHand = povBodyController ? buildMountOnly("right") : buildLowPolyHandMesh("right");

  // Keep hands in world space so they can seamlessly blend between camera-relative poses and world sockets
  scene.add(leftHand.group);
  scene.add(rightHand.group);

  const optionalGlbCache = new Map();
  async function loadOptionalPropGlb(propMeta, onLoaded) {
    if (!shouldAttemptPropGlb(propMeta)) return null;
    const url = propMeta.file;
    if (!optionalGlbCache.has(url)) {
      optionalGlbCache.set(url, await tryLoadOptionalGlb(loader, url));
    }
    const base = optionalGlbCache.get(url);
    if (!base) return null;
    const instance = base.clone(true);
    if (onLoaded) onLoaded(instance);
    return instance;
  }

  async function buildPropSet() {
    const phoneGlb = await loadOptionalPropGlb(catalogProps?.phone, (root) => {
      const screenName = catalogProps?.phone?.screenMeshName || "Phone_Screen";
      const screenObj = root.getObjectByName(screenName);
      if (screenObj && screenObj.isMesh) {
        screenObj.material = new THREE.MeshBasicNodeMaterial({
          map: phoneScreenController.texture,
        });
      }
    });
    const phone = phoneGlb || buildProceduralPhone(phoneScreenController.texture);
    if (!phone.getObjectByName("Phone_Screen_Glow")) {
      const screenGlow = new THREE.PointLight(0x7ab4ff, 0.0, 1.15, 1.55);
      screenGlow.name = "Phone_Screen_Glow";
      screenGlow.position.set(0, 0.055, 0.17);
      screenGlow.castShadow = false;
      phone.add(screenGlow);
    }

    const flashlight =
      (await loadOptionalPropGlb(catalogProps?.flashlight)) ||
      buildProceduralFlashlight();
    const keys =
      (await loadOptionalPropGlb(catalogProps?.keys)) ||
      buildProceduralKeys();
    const cup =
      (await loadOptionalPropGlb(catalogProps?.cup)) ||
      buildProceduralCup();

    return { phone, flashlight, keys, cup };
  }

  const propsBySide = {
    left: await buildPropSet(),
    right: await buildPropSet(),
  };

  for (const side of ["left", "right"]) {
    const targetMount = side === "left" ? leftHand.mount : rightHand.mount;
    for (const propObj of Object.values(propsBySide[side])) {
      propObj.visible = false;
      targetMount.add(propObj);
    }
  }

  // Zero-alloc scratch objects for deterministic frame evaluation
  const tmpLocalPos = new THREE.Vector3();
  const tmpLocalRot = new THREE.Euler(0, 0, 0, "YXZ");
  const tmpCamPos = new THREE.Vector3();
  const tmpCamQuat = new THREE.Quaternion();
  const tmpSocketPos = new THREE.Vector3();
  const tmpSocketQuat = new THREE.Quaternion();
  const tmpPrevSocketPos = new THREE.Vector3();
  const tmpPrevSocketQuat = new THREE.Quaternion();
  const tmpFlashOrigin = new THREE.Vector3();
  const tmpFlashDir = new THREE.Vector3();
  const tmpTargetPos = new THREE.Vector3();
  const tmpTargetQuat = new THREE.Quaternion();
  const tmpPoleWorld = new THREE.Vector3();
  const tmpPrevPoleWorld = new THREE.Vector3();
  const tmpCamPoleWorld = new THREE.Vector3();
  const tmpHandFwd = new THREE.Vector3();
  const tmpPrevHandFwd = new THREE.Vector3();
  const tmpCamHandFwd = new THREE.Vector3();
  const tmpHandSide = new THREE.Vector3();
  const tmpPrevHandSide = new THREE.Vector3();
  const tmpCamHandSide = new THREE.Vector3();
  const tmpSolvedHandPos = new THREE.Vector3();
  const tmpBodyQuat = new THREE.Quaternion();
  const tmpBodyFwd = new THREE.Vector3();
  const tmpBodyRight = new THREE.Vector3();
  const tmpBodyOut = new THREE.Vector3();
  const tmpShoulder = new THREE.Vector3();
  const tmpDirHelper = new THREE.Vector3();

  function getHandSpecAt(t, side) {
    let activeIdx = -1;
    for (let i = 0; i < windows.length; i++) {
      const win = windows[i];
      const start = Number(win.start ?? 0);
      const end = Number(win.end ?? 0);
      const nextWin = i + 1 < windows.length ? windows[i + 1] : null;
      const nextStart = nextWin ? Number(nextWin.start ?? 0) : Infinity;
      const hasContiguousNext = nextWin !== null && nextStart <= end + 1e-4;
      const inRange = hasContiguousNext ? t >= start && t < end : t >= start && t <= end;
      if (inRange) {
        activeIdx = i;
        break;
      }
    }

    if (activeIdx < 0) {
      return {
        item: "none",
        socket: null,
        socketKind: null,
        prevSocket: null,
        prevSocketKind: null,
        socketHandoffAlpha: 1,
        phoneFocus: false,
        socketWeight: 0,
        itemWeight: 0,
        raiseProgress: 0,
        lowerProgress: 0,
        ikWeight: 0,
      };
    }

    const win = windows[activeIdx];
    const start = Number(win.start ?? 0);
    const end = Number(win.end ?? 0);
    const winDur = Math.max(1e-4, end - start);
    const spec = win[side] || { item: "none" };
    const item = spec.item || "none";
    const socket = spec.socket || null;
    const socketKind = classifySocketKind(socket);

    const prevWin = activeIdx > 0 ? windows[activeIdx - 1] : null;
    const nextWin = activeIdx + 1 < windows.length ? windows[activeIdx + 1] : null;
    const prevSpec = prevWin ? prevWin[side] || { item: "none" } : null;
    const nextSpec = nextWin ? nextWin[side] || { item: "none" } : null;

    const gapPrev = prevWin ? start - Number(prevWin.end ?? 0) : Infinity;
    const gapNext = nextWin ? Number(nextWin.start ?? 0) - end : Infinity;
    const prevContiguous = gapPrev <= 0.08;
    const nextContiguous = gapNext <= 0.08;

    const prevItem = prevSpec?.item || "none";
    const nextItem = nextSpec?.item || "none";
    const prevSocket = prevSpec?.socket || null;
    const nextSocket = nextSpec?.socket || null;

    // Continuous same prop across adjacent windows (e.g. holding cup while other hand switches sockets)
    const sameItemPrev =
      prevContiguous &&
      item !== "none" &&
      prevItem === item &&
      Boolean(prevSocket) === Boolean(socket);
    const sameItemNext =
      nextContiguous &&
      item !== "none" &&
      nextItem === item &&
      Boolean(nextSocket) === Boolean(socket);

    // Continuous same socket across adjacent windows (e.g. keeping left hand on Socket_Steering_L)
    const sameSocketPrev = prevContiguous && Boolean(socket) && prevSocket === socket;
    const sameSocketNext = nextContiguous && Boolean(socket) && nextSocket === socket;

    // Force clean lower ramp if adjacent non-socket window switches to a different prop
    const itemSwapsNext =
      nextContiguous && item !== "none" && nextItem !== item && !socket && !nextSocket;

    // Smooth handoff between two distinct sockets across contiguous windows
    // (e.g. Socket_Steering_L -> Socket_Car_Door_Handle or Socket_Ignition -> Socket_Steering_R)
    const hasSocketHandoff =
      prevContiguous && Boolean(prevSocket) && Boolean(socket) && prevSocket !== socket;
    const socketHandoffToNext =
      nextContiguous && Boolean(socket) && Boolean(nextSocket) && socket !== nextSocket;
    const handoffDur = Math.min(0.34, winDur * 0.5);
    const socketHandoffAlpha = hasSocketHandoff
      ? smootherstep(start, start + handoffDur, t)
      : 1.0;

    // Phone raise (~0.35s) / lower (~0.30s) and general prop ramps
    const raiseDur = Math.min(item === "phone" ? 0.35 : 0.32, winDur * 0.45);
    const lowerDur = Math.min(
      item === "phone" ? 0.3 : item === "cup" ? 0.38 : 0.28,
      winDur * 0.45
    );
    const socketInDur = Math.min(0.35, winDur * 0.45);
    const socketOutDur = Math.min(0.35, winDur * 0.45);

    const raiseProgress =
      sameItemPrev || (socket && spec.snapSocket)
        ? 1.0
        : smootherstep(start, start + raiseDur, t);
    const shouldHoldItemEnd = Boolean(spec.holdEnd && !itemSwapsNext) || sameItemNext;
    const lowerProgress = shouldHoldItemEnd
      ? 1.0
      : 1 - smootherstep(end - lowerDur, end, t);

    const itemWeight = item !== "none" ? clamp(raiseProgress * lowerProgress, 0, 1) : 0;

    const socketBlendIn =
      spec.snapSocket || sameSocketPrev || hasSocketHandoff
        ? 1.0
        : smootherstep(start, start + socketInDur, t);
    const socketBlendOut =
      spec.holdEnd || sameSocketNext || socketHandoffToNext
        ? 1.0
        : 1 - smootherstep(end - socketOutDur, end, t);
    const socketWeight = socket ? clamp(socketBlendIn * socketBlendOut, 0, 1) : 0;

    const ikWeight = socket
      ? clamp(Math.max(socketWeight, smootherstep(0, 0.35, itemWeight)), 0, 1)
      : smootherstep(0, 0.35, itemWeight);

    return {
      item,
      socket,
      socketKind,
      prevSocket: hasSocketHandoff ? prevSocket : null,
      prevSocketKind: hasSocketHandoff ? classifySocketKind(prevSocket) : null,
      socketHandoffAlpha,
      phoneFocus: Boolean(spec.phoneFocus),
      socketWeight,
      itemWeight,
      raiseProgress,
      lowerProgress,
      ikWeight,
    };
  }

  function computeCameraPoseForHand(side, spec, t, camState, outPos, outQuat) {
    const sign = side === "right" ? 1 : -1;
    const tension = clamp(Number(camState.tension ?? 0.35), 0, 1);
    const swayX = clamp(-camState.yawDeltaLag * 0.16, -0.04, 0.04);
    const swayY = clamp(-camState.pitchDeltaLag * 0.14, -0.035, 0.035);
    const isWalking =
      camState.mode === "walk_cautious" || camState.mode === "walk_hurried";
    const rawWalkBob = isWalking
      ? Math.sin(t * (camState.mode === "walk_hurried" ? 14.0 : 9.7)) * 0.014
      : Math.sin(t * 1.45) * 0.004;

    // Default resting position below frame edge
    tmpLocalPos.set(0.24 * sign, -0.34, -0.36);
    tmpLocalRot.set(-0.25, 0.1 * sign, 0.05 * sign, "YXZ");

    if (spec.item === "phone") {
      const lift = clamp(spec.itemWeight ?? 1, 0, 1);
      const retract = 1 - lift;
      const uIn = clamp(spec.raiseProgress ?? 1, 0, 1);
      const uOut = clamp(spec.lowerProgress ?? 1, 0, 1);

      if (spec.phoneFocus) {
        // Large, centered lower-mid framing so messages are effortless to read on 9:16 mobile
        // while keeping the upper background clear to spot threats running past!
        tmpLocalPos.set(0.018 * sign, -0.145, -0.175);
        tmpLocalRot.set(0.06, -0.02 * sign, 0.01 * sign, "YXZ");
      } else {
        tmpLocalPos.set(0.18 * sign, -0.22, -0.32);
        tmpLocalRot.set(0.2, -0.22 * sign, 0.06 * sign, "YXZ");
      }

      // Organic raise (~0.35s) & lower (~0.30s) arm/wrist arc (from low side up to eye line)
      if (!spec.socket) {
        const arcSideSwing =
          (Math.sin(uIn * Math.PI) * 0.026 + Math.sin(uOut * Math.PI) * 0.016) * sign;
        const arcDepth = -Math.sin(lift * Math.PI) * 0.042 - retract * 0.055;
        tmpLocalPos.x += sign * retract * 0.14 + arcSideSwing;
        tmpLocalPos.y -= retract * 0.34;
        tmpLocalPos.z += arcDepth;

        // Natural forearm supination and wrist tilt during raise/lower
        tmpLocalRot.x -= retract * 0.58 + Math.sin(lift * Math.PI) * 0.08;
        tmpLocalRot.y -= sign * retract * 0.26;
        tmpLocalRot.z -= sign * retract * 0.34;
      }

      // Subtle, alive deterministic micro-breathing while holding phone (firm & readable)
      const focusCalm = spec.phoneFocus ? 0.65 : 1.0;
      const breathY =
        (Math.sin(t * 1.55 + 0.35) * 0.0036 + Math.sin(t * 0.72 + 1.1) * 0.0018) *
        focusCalm *
        lift;
      const breathX =
        (Math.cos(t * 1.08 + 0.8) * 0.0024 +
          Math.sin(t * 2.35) * 0.0009 * tension) *
        sign *
        focusCalm *
        lift;
      const breathZ = Math.sin(t * 0.92 + 0.2) * 0.0016 * focusCalm * lift;

      tmpLocalPos.x += swayX * (spec.phoneFocus ? 0.6 : 1.0) + breathX;
      tmpLocalPos.y +=
        swayY * (spec.phoneFocus ? 0.6 : 1.0) +
        (isWalking ? rawWalkBob * (spec.phoneFocus ? 0.45 : 0.85) : 0) +
        breathY;
      tmpLocalPos.z += breathZ;

      tmpLocalRot.x +=
        (Math.sin(t * 1.48 + 0.6) * 0.007 + Math.sin(t * 3.1) * 0.003 * tension) *
        focusCalm *
        lift;
      tmpLocalRot.y += Math.cos(t * 1.15 + 1.4) * 0.006 * sign * focusCalm * lift;
      tmpLocalRot.z += Math.sin(t * 0.88 + 2.0) * 0.008 * sign * focusCalm * lift;
    } else {
      if (spec.item === "flashlight") {
        tmpLocalPos.set(0.2 * sign, -0.2, -0.36);
        tmpLocalRot.set(-0.04, -0.06 * sign, 0, "YXZ");
      } else if (spec.item === "keys") {
        tmpLocalPos.set(0.19 * sign, -0.24, -0.33);
        tmpLocalRot.set(-0.1, -0.18 * sign, 0.12 * sign, "YXZ");
      } else if (spec.item === "cup") {
        tmpLocalPos.set(0.2 * sign, -0.21, -0.35);
        tmpLocalRot.set(0.02, -0.12 * sign, 0.04 * sign, "YXZ");
      }

      const propWeight = clamp(spec.itemWeight ?? 1, 0, 1);
      const retract = 1 - propWeight;
      const retractEase = smootherstep(0, 1, retract);
      // Damp camera-lag sway as the prop retracts so fast turns never swing the sleeve back into the corner
      const swayDamp = spec.socket ? 1.0 : propWeight;
      tmpLocalPos.x += swayX * swayDamp;
      tmpLocalPos.y += (swayY + rawWalkBob) * swayDamp;

      // Full lower/retract arc below 9:16 vertical FOV bottom edge so prop swaps never pop or clip the corner
      if (!spec.socket && spec.item !== "none") {
        const outX = spec.item === "cup" ? 0.16 : 0.11;
        const dropY = spec.item === "cup" ? 0.52 : 0.44;
        const pullZ = spec.item === "cup" ? 0.10 : 0.07;
        tmpLocalPos.x += sign * retractEase * outX;
        tmpLocalPos.y -= retractEase * dropY;
        tmpLocalPos.z += retractEase * pullZ;
        tmpLocalRot.x -= retractEase * (spec.item === "cup" ? 0.56 : 0.48);
        tmpLocalRot.z -= sign * retractEase * (spec.item === "cup" ? 0.28 : 0.22);
      }
    }

    // Strict near-plane guard (camera near = 0.05; keep hand/prop safely ahead of -0.155m)
    tmpLocalPos.z = Math.min(tmpLocalPos.z, -0.155);

    outPos.copy(tmpLocalPos).applyQuaternion(camera.quaternion).add(camera.position);
    outQuat.setFromEuler(tmpLocalRot).premultiply(camera.quaternion);
  }

  function computeTorsoAxes(side) {
    const sign = side === "right" ? 1 : -1;
    if (povBodyController?.root) {
      povBodyController.root.getWorldQuaternion(tmpBodyQuat);
      tmpBodyFwd.set(0, 0, 1).applyQuaternion(tmpBodyQuat).normalize();
      tmpBodyRight.set(-1, 0, 0).applyQuaternion(tmpBodyQuat).normalize();
    } else {
      tmpBodyFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
      tmpBodyFwd.y = 0;
      if (tmpBodyFwd.lengthSq() < 1e-6) {
        tmpBodyFwd.set(0, 0, -1);
      } else {
        tmpBodyFwd.normalize();
      }
      tmpBodyRight.set(-tmpBodyFwd.z, 0, tmpBodyFwd.x).normalize();
    }
    tmpBodyOut.copy(tmpBodyRight).multiplyScalar(sign);

    if (!povBodyController?.getShoulderWorldPosition?.(side, tmpShoulder)) {
      tmpShoulder
        .copy(camera.position)
        .addScaledVector(tmpBodyOut, 0.17)
        .addScaledVector(tmpBodyFwd, -0.12);
      tmpShoulder.y -= 0.2;
    }
  }

  function computeOrientationAndPole(
    side,
    kind,
    targetPos,
    targetQuat,
    camState,
    phoneFocus,
    outFwd,
    outSide,
    outPole
  ) {
    const sign = side === "right" ? 1 : -1;
    const isDriving =
      camState.mode === "driving_cockpit" || camState.mode === "panic_scan";

    if (kind === "steering") {
      // 10h / 2h upper-rim grip: fine 1:1 palm/C-finger wrap over rim tube; thumb follows 10h/2h tangent
      outFwd.set(-0.18 * sign, 0.42, -0.889).normalize().applyQuaternion(targetQuat);
      outSide.set(-0.48 * sign, 0.87, 0.1).normalize().applyQuaternion(targetQuat);
      outPole
        .copy(tmpShoulder)
        .addScaledVector(tmpBodyOut, 0.36)
        .addScaledVector(tmpBodyFwd, -0.22);
      outPole.y -= 0.56;
    } else if (kind === "ignition") {
      // Right hand aims keys toward steering-column ignition lock; elbow stays down/out clear of torso
      outFwd.set(-0.18, -0.1, -0.98).normalize().applyQuaternion(targetQuat);
      outSide.set(0.15, 0.96, -0.12).normalize().applyQuaternion(targetQuat);
      outPole
        .copy(tmpShoulder)
        .addScaledVector(tmpBodyOut, 0.38)
        .addScaledVector(tmpBodyFwd, -0.16);
      outPole.y -= 0.5;
    } else if (kind === "door_handle") {
      if (isDriving) {
        // Seated inside cabin: elbow stays low & tucked inside door plane (never clips door panel)
        outFwd.set(0.72 * sign, -0.18, -0.66).normalize().applyQuaternion(targetQuat);
        outSide.set(0, 0.96, -0.28).normalize().applyQuaternion(targetQuat);
        outPole
          .copy(tmpShoulder)
          .addScaledVector(tmpBodyOut, 0.14)
          .addScaledVector(tmpBodyFwd, -0.24);
        outPole.y -= 0.56;
      } else {
        // Reaching from outside to open car door: follow shoulder->handle reach naturally
        tmpDirHelper.subVectors(targetPos, tmpShoulder);
        if (tmpDirHelper.lengthSq() > 1e-6) {
          outFwd.copy(tmpDirHelper).normalize();
        } else {
          outFwd.set(0, 0, -1).applyQuaternion(targetQuat);
        }
        outSide.set(0, 1, 0);
        outPole
          .copy(tmpShoulder)
          .addScaledVector(tmpBodyOut, 0.28)
          .addScaledVector(tmpBodyFwd, -0.16);
        outPole.y -= 0.52;
      }
    } else if (kind === "phone") {
      outFwd.set(0, 0.24, -0.97).normalize().applyQuaternion(targetQuat);
      outSide.set(-0.16 * sign, 0.96, 0.22).normalize().applyQuaternion(targetQuat);
      outPole
        .copy(tmpShoulder)
        .addScaledVector(tmpBodyOut, phoneFocus ? 0.22 : 0.3)
        .addScaledVector(tmpBodyFwd, -0.1);
      outPole.y -= 0.54;
    } else {
      outFwd.set(0, 0, -1).applyQuaternion(targetQuat);
      outSide.set(0, 1, 0).applyQuaternion(targetQuat);
      outPole
        .copy(tmpShoulder)
        .addScaledVector(tmpBodyOut, 0.32)
        .addScaledVector(tmpBodyFwd, -0.14);
      outPole.y -= 0.5;
    }
  }

  return {
    update(t, camState, resolveSocketWorld, envState = {}) {
      let flashlightActive = false;
      const practicalFactor = Number(envState?.practicalFactor ?? 1.0);
      const fogDensity = Number(envState?.fogDensity ?? 0.0);
      const envBeamScale = clamp((practicalFactor - 0.35) / 0.55, 0, 1);

      for (const side of ["left", "right"]) {
        const hand = side === "left" ? leftHand : rightHand;
        const spec = getHandSpecAt(t, side);
        const propSet = propsBySide[side];

        const active = spec.item !== "none" || Boolean(spec.socket);
        const propVisible =
          active &&
          spec.item !== "none" &&
          (spec.socketWeight > 0.01 || spec.itemWeight > 0.015);
        hand.group.visible = active && (Boolean(spec.socket) || spec.itemWeight > 0.015);

        for (const [propName, propObj] of Object.entries(propSet)) {
          propObj.visible = propVisible && spec.item === propName;
        }

        if (!propVisible || spec.item !== "phone") {
          const phoneGlow = propSet.phone.getObjectByName("Phone_Screen_Glow");
          if (phoneGlow && phoneGlow.isLight) {
            phoneGlow.intensity = 0;
          }
        }

        if (!active) continue;

        computeCameraPoseForHand(side, spec, t, camState, tmpCamPos, tmpCamQuat);
        computeTorsoAxes(side);

        const camKind = spec.item === "phone" ? "phone" : "prop";
        computeOrientationAndPole(
          side,
          camKind,
          tmpCamPos,
          tmpCamQuat,
          camState,
          spec.phoneFocus,
          tmpCamHandFwd,
          tmpCamHandSide,
          tmpCamPoleWorld
        );

        let effectiveKind = camKind;

        if (spec.socket && resolveSocketWorld) {
          const hasCurrSocket = resolveSocketWorld(spec.socket, tmpSocketPos, tmpSocketQuat);
          if (hasCurrSocket) {
            const sideSign = side === "right" ? 1 : -1;
            effectiveKind = spec.socketKind || "socket";
            // Pull wrist back/out/down in Socket_Steering_L/R space so C-curved palm & fingers hug 10h/2h rim tube 1:1
            if (effectiveKind === "steering") {
              tmpDirHelper
                .set(0.03 * sideSign, -0.052, 0.056)
                .applyQuaternion(tmpSocketQuat);
              tmpSocketPos.add(tmpDirHelper);
            }
            computeOrientationAndPole(
              side,
              effectiveKind,
              tmpSocketPos,
              tmpSocketQuat,
              camState,
              spec.phoneFocus,
              tmpHandFwd,
              tmpHandSide,
              tmpPoleWorld
            );

            // Smooth handoff arc between two consecutive different sockets
            if (spec.prevSocket && spec.socketHandoffAlpha < 0.9999) {
              const hasPrevSocket = resolveSocketWorld(
                spec.prevSocket,
                tmpPrevSocketPos,
                tmpPrevSocketQuat
              );
              if (hasPrevSocket) {
                const h = spec.socketHandoffAlpha;
                const prevKind = spec.prevSocketKind || "socket";
                if (prevKind === "steering") {
                  tmpDirHelper
                    .set(0.03 * sideSign, -0.052, 0.056)
                    .applyQuaternion(tmpPrevSocketQuat);
                  tmpPrevSocketPos.add(tmpDirHelper);
                }
                computeOrientationAndPole(
                  side,
                  prevKind,
                  tmpPrevSocketPos,
                  tmpPrevSocketQuat,
                  camState,
                  spec.phoneFocus,
                  tmpPrevHandFwd,
                  tmpPrevHandSide,
                  tmpPrevPoleWorld
                );

                tmpSocketPos.lerpVectors(tmpPrevSocketPos, tmpSocketPos, h);
                const liftArc = Math.sin(h * Math.PI);
                tmpSocketPos.y += liftArc * 0.032;
                tmpSocketPos.addScaledVector(tmpBodyFwd, -liftArc * 0.028);

                tmpSocketQuat.slerpQuaternions(tmpPrevSocketQuat, tmpSocketQuat, h);
                tmpHandFwd.lerpVectors(tmpPrevHandFwd, tmpHandFwd, h);
                if (tmpHandFwd.lengthSq() > 1e-6) {
                  tmpHandFwd.normalize();
                } else {
                  tmpHandFwd.copy(tmpPrevHandFwd);
                }
                tmpHandSide.lerpVectors(tmpPrevHandSide, tmpHandSide, h);
                if (tmpHandSide.lengthSq() > 1e-6) {
                  tmpHandSide.normalize();
                } else {
                  tmpHandSide.copy(tmpPrevHandSide);
                }
                tmpPoleWorld.lerpVectors(tmpPrevPoleWorld, tmpPoleWorld, h);
                if (h < 0.5) {
                  effectiveKind = spec.prevSocketKind || effectiveKind;
                }
              }
            }

            const w = spec.socketWeight;
            tmpTargetPos.lerpVectors(tmpCamPos, tmpSocketPos, w);
            tmpTargetQuat.slerpQuaternions(tmpCamQuat, tmpSocketQuat, w);
            tmpHandFwd.lerpVectors(tmpCamHandFwd, tmpHandFwd, w);
            if (tmpHandFwd.lengthSq() > 1e-6) {
              tmpHandFwd.normalize();
            } else {
              tmpHandFwd.copy(tmpCamHandFwd);
            }
            tmpHandSide.lerpVectors(tmpCamHandSide, tmpHandSide, w);
            if (tmpHandSide.lengthSq() > 1e-6) {
              tmpHandSide.normalize();
            } else {
              tmpHandSide.copy(tmpCamHandSide);
            }
            tmpPoleWorld.lerpVectors(tmpCamPoleWorld, tmpPoleWorld, w);
          } else {
            tmpTargetPos.copy(tmpCamPos);
            tmpTargetQuat.copy(tmpCamQuat);
            tmpHandFwd.copy(tmpCamHandFwd);
            tmpHandSide.copy(tmpCamHandSide);
            tmpPoleWorld.copy(tmpCamPoleWorld);
          }
        } else {
          tmpTargetPos.copy(tmpCamPos);
          tmpTargetQuat.copy(tmpCamQuat);
          tmpHandFwd.copy(tmpCamHandFwd);
          tmpHandSide.copy(tmpCamHandSide);
          tmpPoleWorld.copy(tmpCamPoleWorld);
        }

        if (povBodyController) {
          povBodyController.solveArmIK(
            side,
            tmpTargetPos,
            tmpPoleWorld,
            tmpHandFwd,
            tmpSolvedHandPos,
            {
              desiredHandSideWorld: tmpHandSide,
              weight: spec.ikWeight,
              socketKind: effectiveKind,
            }
          );
          hand.group.position.copy(tmpSolvedHandPos);
          hand.group.quaternion.copy(tmpTargetQuat);
        } else {
          hand.group.position.copy(tmpTargetPos);
          hand.group.quaternion.copy(tmpTargetQuat);
        }

        // Orient phone screen cleanly above palm toward protagonist eyes without forearm clipping
        if (spec.item === "phone" && propVisible) {
          propSet.phone.position.set(-0.016, 0.088, -0.024);
          propSet.phone.rotation.set(-0.06, 0.02, 0);
          const phoneGlow = propSet.phone.getObjectByName("Phone_Screen_Glow");
          if (phoneGlow && phoneGlow.isLight) {
            phoneGlow.intensity = 0.036 * clamp(spec.itemWeight ?? 1, 0, 1) * practicalFactor;
          }
        }

        if (spec.item === "flashlight" && propVisible) {
          flashlightActive = true;
          hand.group.updateMatrixWorld(true);
          const lensObj = propSet.flashlight.getObjectByName("Flashlight_Lens");
          (lensObj || propSet.flashlight).getWorldPosition(tmpFlashOrigin);
          // Start beam cleanly ahead of the front lens/bezel so handle or hand never self-shadows
          tmpFlashDir.copy(camState.laggedLookAt).sub(tmpFlashOrigin);
          if (tmpFlashDir.lengthSq() > 1e-6) {
            tmpFlashDir.normalize();
            tmpFlashOrigin.addScaledVector(tmpFlashDir, lensObj ? 0.03 : 0.14);
          }
          const flicker =
            camState.tension > 0.78
              ? 0.88 + 0.12 * Math.sin(t * 37.0) * Math.cos(t * 19.0)
              : 1.0;
          if (lensObj && lensObj.material?.color) {
            lensObj.material.color.setHex(envBeamScale > 0.05 ? 0xe6f2ff : 0x3b424c);
          }
          flashlightController?.setState({
            enabled: true,
            origin: tmpFlashOrigin,
            lookAt: camState.laggedLookAt,
            intensity: 11.5 * clamp(spec.itemWeight ?? 1, 0, 1),
            flickerValue: flicker,
            practicalFactor,
            fogDensity,
          });
        }
      }

      if (!flashlightActive) {
        flashlightController?.setState({ enabled: false });
      }
    },
    dispose() {
      for (const hand of [leftHand, rightHand]) {
        hand.group.traverse((obj) => {
          if (obj.isMesh) {
            obj.geometry?.dispose?.();
            if (Array.isArray(obj.material)) {
              for (const m of obj.material) m?.dispose?.();
            } else {
              obj.material?.dispose?.();
            }
          }
        });
      }
    },
  };
}