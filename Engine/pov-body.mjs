import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { applyF2FModelStyle } from "./style-preset.mjs";

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const u = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return u * u * (3 - 2 * u);
}

function normalizeAngle(rad) {
  let a = ((rad + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function lerpAngle(a, b, t) {
  return a + normalizeAngle(b - a) * t;
}

function wrapClipTime(rawTime, duration) {
  const safeDur = Math.max(0.05, duration);
  return ((rawTime % safeDur) + safeDur) % safeDur;
}

function findAnimationClipByAliases(animations, aliases) {
  if (!Array.isArray(animations) || animations.length === 0) return null;
  if (!Array.isArray(aliases) || aliases.length === 0) return null;
  const lowerAliases = aliases.map((s) => String(s).toLowerCase());
  // Exact match pass first (prevents "walking" from matching "left strafe walking")
  for (const al of lowerAliases) {
    const exact = animations.find((c) => (c.name || "").toLowerCase() === al);
    if (exact) return exact;
  }
  for (const al of lowerAliases) {
    const partial = animations.find((c) => (c.name || "").toLowerCase().includes(al));
    if (partial) return partial;
  }
  return null;
}

function findBoneByAliases(root, aliases) {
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

function mixamoAliases(boneSuffix, extra = []) {
  return [
    ...extra,
    `mixamorig9:${boneSuffix}`,
    `mixamorig:${boneSuffix}`,
    `mixamorig${boneSuffix}`,
    boneSuffix,
  ];
}

export async function createPovBodyController({
  scene,
  catalogEntry,
  povSpec,
}) {
  if (!catalogEntry?.file) return null;

  const loader = new GLTFLoader();
  let gltf = null;
  try {
    gltf = await loader.loadAsync(catalogEntry.file);
  } catch {
    return null;
  }

  const root = new THREE.Group();
  root.name = "POV_Protagonist_Body";

  const modelRoot = SkeletonUtils.clone(gltf.scene);
  applyF2FModelStyle(modelRoot);

  // Normalize height if needed
  modelRoot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(modelRoot);
  const size = new THREE.Vector3();
  box.getSize(size);
  const targetHeight = Number(catalogEntry.heightMeters || 1.76);
  if (size.y > 0.05) {
    const scaleFactor = targetHeight / size.y;
    modelRoot.scale.multiplyScalar(scaleFactor);
    modelRoot.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(modelRoot);
    modelRoot.position.y -= scaledBox.min.y;
  }

  modelRoot.traverse((obj) => {
    if (obj.isMesh || obj.isSkinnedMesh) {
      obj.frustumCulled = false;
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  root.add(modelRoot);
  scene.add(root);

  // Setup deterministic AnimationMixer with idle + optional walk_slow / run clips
  const mixer = new THREE.AnimationMixer(modelRoot);
  const embeddedAnimations = gltf.animations || [];
  const locoCfg = catalogEntry.locomotion || {};
  const walkStrideMeters = Math.max(0.25, Number(locoCfg.walkStrideMeters ?? 1.58));
  const runStrideMeters = Math.max(0.4, Number(locoCfg.runStrideMeters ?? 2.75));
  const runThresholdMps = Number(locoCfg.runThresholdMps ?? 2.4);

  function bindOptionalClip(aliases, fallbackFirst = false) {
    if (embeddedAnimations.length === 0) return null;
    const clip =
      findAnimationClipByAliases(embeddedAnimations, aliases) ||
      (fallbackFirst ? embeddedAnimations[0] : null);
    if (!clip) return null;
    const action = mixer.clipAction(clip);
    action.play();
    action.enabled = false;
    action.setEffectiveWeight(0);
    return { action, duration: Math.max(0.05, clip.duration) };
  }

  const idleEntry = bindOptionalClip(
    [
      ...(Array.isArray(catalogEntry.embeddedClips?.standing_idle)
        ? catalogEntry.embeddedClips.standing_idle
        : []),
      "idle",
      "breathing idle",
    ],
    true
  );
  const walkEntry = bindOptionalClip([
    ...(Array.isArray(catalogEntry.embeddedClips?.walk_slow)
      ? catalogEntry.embeddedClips.walk_slow
      : []),
    "walking",
    "walk_slow",
    "walk",
  ]);
  const runEntry = bindOptionalClip([
    ...(Array.isArray(catalogEntry.embeddedClips?.run)
      ? catalogEntry.embeddedClips.run
      : []),
    "running",
    "run",
  ]);
  const drivingEntry = bindOptionalClip([
    ...(Array.isArray(catalogEntry.embeddedClips?.driving)
      ? catalogEntry.embeddedClips.driving
      : []),
    "driving",
  ]);
  const enteringEntry = bindOptionalClip([
    ...(Array.isArray(catalogEntry.embeddedClips?.entering_car)
      ? catalogEntry.embeddedClips.entering_car
      : []),
    "entering car",
  ]);
  const exitingEntry = bindOptionalClip([
    ...(Array.isArray(catalogEntry.embeddedClips?.exiting_car)
      ? catalogEntry.embeddedClips.exiting_car
      : []),
    "exiting car",
  ]);
  const allClipEntries = [
    idleEntry,
    walkEntry,
    runEntry,
    drivingEntry,
    enteringEntry,
    exitingEntry,
  ].filter(Boolean);

  // Locate key Mixamo bones (mixamorig9:, mixamorig:, mixamorig, plain)
  const hipsBone = findBoneByAliases(modelRoot, mixamoAliases("Hips"));
  const spineBone = findBoneByAliases(modelRoot, mixamoAliases("Spine"));
  const spine1Bone = findBoneByAliases(modelRoot, mixamoAliases("Spine1"));
  const spine2Bone = findBoneByAliases(modelRoot, mixamoAliases("Spine2"));
  const headBone = findBoneByAliases(
    modelRoot,
    mixamoAliases("Head", Array.isArray(catalogEntry.bones?.head) ? catalogEntry.bones.head : [])
  );
  const neckBone = findBoneByAliases(
    modelRoot,
    mixamoAliases("Neck", Array.isArray(catalogEntry.bones?.neck) ? catalogEntry.bones.neck : [])
  );

  const legs = {
    left: {
      up: findBoneByAliases(modelRoot, mixamoAliases("LeftUpLeg")),
      leg: findBoneByAliases(modelRoot, mixamoAliases("LeftLeg")),
      foot: findBoneByAliases(modelRoot, mixamoAliases("LeftFoot")),
      toe: findBoneByAliases(modelRoot, mixamoAliases("LeftToeBase")),
    },
    right: {
      up: findBoneByAliases(modelRoot, mixamoAliases("RightUpLeg")),
      leg: findBoneByAliases(modelRoot, mixamoAliases("RightLeg")),
      foot: findBoneByAliases(modelRoot, mixamoAliases("RightFoot")),
      toe: findBoneByAliases(modelRoot, mixamoAliases("RightToeBase")),
    },
  };

  const legSides = [
    { chain: legs.left, splaySign: 1 },
    { chain: legs.right, splaySign: -1 },
  ];
  const lookBones = [spine2Bone, neckBone, headBone];

  const arms = {
    left: {
      upper: findBoneByAliases(modelRoot, mixamoAliases("LeftArm")),
      fore: findBoneByAliases(modelRoot, mixamoAliases("LeftForeArm")),
      hand: findBoneByAliases(
        modelRoot,
        mixamoAliases(
          "LeftHand",
          Array.isArray(catalogEntry.bones?.leftHand) ? catalogEntry.bones.leftHand : []
        )
      ),
      tip: findBoneByAliases(modelRoot, mixamoAliases("LeftHandMiddle1")),
      index: findBoneByAliases(modelRoot, mixamoAliases("LeftHandIndex1")),
      pinky: findBoneByAliases(modelRoot, mixamoAliases("LeftHandPinky1")),
    },
    right: {
      upper: findBoneByAliases(modelRoot, mixamoAliases("RightArm")),
      fore: findBoneByAliases(modelRoot, mixamoAliases("RightForeArm")),
      hand: findBoneByAliases(
        modelRoot,
        mixamoAliases(
          "RightHand",
          Array.isArray(catalogEntry.bones?.rightHand) ? catalogEntry.bones.rightHand : []
        )
      ),
      tip: findBoneByAliases(modelRoot, mixamoAliases("RightHandMiddle1")),
      index: findBoneByAliases(modelRoot, mixamoAliases("RightHandIndex1")),
      pinky: findBoneByAliases(modelRoot, mixamoAliases("RightHandPinky1")),
    },
  };

  // Capture exact rest pose of every bone for zero-leak deterministic seeks
  const boneRestPoses = [];
  modelRoot.traverse((obj) => {
    if (obj.isBone) {
      boneRestPoses.push({
        bone: obj,
        pos: obj.position.clone(),
        quat: obj.quaternion.clone(),
        scale: obj.scale.clone(),
      });
    }
  });

  // Scratch vectors & quaternions for zero-alloc deterministic pose & IK
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const tmpTip = new THREE.Vector3();
  const tmpIndex = new THREE.Vector3();
  const tmpPinky = new THREE.Vector3();
  const tmpU = new THREE.Vector3();
  const tmpPole = new THREE.Vector3();
  const tmpV = new THREE.Vector3();
  const tmpBNew = new THREE.Vector3();
  const tmpCNew = new THREE.Vector3();
  const tmpCurDir = new THREE.Vector3();
  const tmpDesDir = new THREE.Vector3();
  const tmpDeltaW = new THREE.Quaternion();
  const tmpParentW = new THREE.Quaternion();
  const tmpBoneW = new THREE.Quaternion();
  const tmpNewW = new THREE.Quaternion();
  const tmpHandFwd = new THREE.Vector3();
  const tmpHandSide = new THREE.Vector3();
  const tmpCurSide = new THREE.Vector3();
  const tmpForeDir = new THREE.Vector3();
  const tmpCross = new THREE.Vector3();
  const tmpBodyQuat = new THREE.Quaternion();
  const tmpBodyFwd = new THREE.Vector3();
  const tmpBodyRight = new THREE.Vector3();
  const tmpBodyUp = new THREE.Vector3(0, 1, 0);
  const tmpBodyOut = new THREE.Vector3();
  const tmpSafeDir = new THREE.Vector3();
  const tmpOtherShoulder = new THREE.Vector3();
  const tmpChestCenter = new THREE.Vector3();
  const tmpBaseUpperQ = new THREE.Quaternion();
  const tmpBaseForeQ = new THREE.Quaternion();
  const tmpBaseHandQ = new THREE.Quaternion();
  const tmpSolvedQ = new THREE.Quaternion();
  const tmpTwistAxis = new THREE.Vector3();
  const tmpTwistQuat = new THREE.Quaternion();
  const tmpWorldPos = new THREE.Vector3();
  const tmpWorldDelta = new THREE.Vector3();
  const tmpPoseQ1 = new THREE.Quaternion();
  const tmpPoseQ2 = new THREE.Quaternion();
  const tmpLookRight = new THREE.Vector3();

  // Measure actual rest-pose anatomical dimensions in world meters (root at identity)
  root.position.set(0, 0, 0);
  root.rotation.set(0, 0, 0);
  root.updateMatrixWorld(true);

  let restHipsY = targetHeight * 0.54;
  let restHipsRootX = 0;
  let restHipsRootZ = 0;
  const restHipsLocalFwd = new THREE.Vector3(0, 0, 1);
  const restHeadLocalFwd = new THREE.Vector3(0, 0, 1);
  const restHeadLocalUp = new THREE.Vector3(0, 1, 0);
  if (hipsBone) {
    hipsBone.getWorldPosition(tmpA);
    if (tmpA.y > 0.2) restHipsY = tmpA.y;
    restHipsRootX = tmpA.x;
    restHipsRootZ = tmpA.z;
    hipsBone.getWorldQuaternion(tmpBoneW);
    restHipsLocalFwd.set(0, 0, 1).applyQuaternion(tmpBoneW.invert()).normalize();
  }
  if (headBone) {
    headBone.getWorldQuaternion(tmpBoneW);
    tmpBoneW.invert();
    restHeadLocalFwd.set(0, 0, 1).applyQuaternion(tmpBoneW).normalize();
    restHeadLocalUp.set(0, 1, 0).applyQuaternion(tmpBoneW).normalize();
  }

  function resetBonesToRestPose() {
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
    for (let i = 0; i < allClipEntries.length; i++) {
      allClipEntries[i].action.enabled = false;
      allClipEntries[i].action.setEffectiveWeight(0);
    }
  }

  // Deterministic setup measurement of root-motion Hips offsets in root space (root at identity)
  function sampleClipHipsRootPos(entry, clipTime, outVec) {
    if (!entry || !hipsBone) return false;
    resetBonesToRestPose();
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

  const exitStartHipsPos = new THREE.Vector3(restHipsRootX, restHipsY, restHipsRootZ);
  const exitEndHipsPos = new THREE.Vector3(restHipsRootX, restHipsY, restHipsRootZ);
  const enterStartHipsPos = new THREE.Vector3(restHipsRootX, restHipsY, restHipsRootZ);
  const enterEndHipsPos = new THREE.Vector3(restHipsRootX, restHipsY, restHipsRootZ);

  if (exitingEntry) {
    sampleClipHipsRootPos(exitingEntry, 0.0, exitStartHipsPos);
    sampleClipHipsRootPos(exitingEntry, 3.45, exitEndHipsPos);
  }
  if (enteringEntry) {
    sampleClipHipsRootPos(enteringEntry, 0.4, enterStartHipsPos);
    sampleClipHipsRootPos(enteringEntry, 4.2, enterEndHipsPos);
  }
  // Restore exact rest pose & zero action weights immediately after setup measurement
  resetBonesToRestPose();
  invalidateMixerBindings();
  disableAllActions();
  root.updateMatrixWorld(true);

  let thighLen = targetHeight * 0.23;
  let shinLen = targetHeight * 0.215;
  let restFootY = 0.085;
  const sampleLeg = legs.left.up && legs.left.leg && legs.left.foot ? legs.left : legs.right;
  if (sampleLeg.up && sampleLeg.leg && sampleLeg.foot) {
    sampleLeg.up.getWorldPosition(tmpA);
    sampleLeg.leg.getWorldPosition(tmpB);
    sampleLeg.foot.getWorldPosition(tmpC);
    const d1 = tmpA.distanceTo(tmpB);
    const d2 = tmpB.distanceTo(tmpC);
    if (d1 > 0.1) thighLen = d1;
    if (d2 > 0.1) shinLen = d2;
    if (tmpC.y > 0.01) restFootY = tmpC.y;
  }

  const eyeHeight = Number(povSpec?.eyeHeight ?? 1.64);
  const eyeToHipsStanding = clamp(eyeHeight - restHipsY, 0.48, 0.82);
  const backOffsetStanding = Number(povSpec?.bodyBackOffset ?? 0.11);
  const backOffsetSeated = Number(povSpec?.bodySeatedBackOffset ?? 0.14);

  function rotateBoneWorldDelta(bone, deltaWorldQuat) {
    if (!bone || !bone.parent) return;
    bone.parent.getWorldQuaternion(tmpParentW);
    bone.getWorldQuaternion(tmpBoneW);
    tmpNewW.copy(deltaWorldQuat).multiply(tmpBoneW);
    bone.quaternion.copy(tmpParentW.invert().multiply(tmpNewW));
    bone.updateMatrixWorld(true);
  }

  function rotateBoneWorldAxisAngle(bone, axisWorld, angleRad) {
    if (!bone || !bone.parent || Math.abs(angleRad) < 1e-5) return;
    tmpPoseQ1.setFromAxisAngle(axisWorld, angleRad);
    rotateBoneWorldDelta(bone, tmpPoseQ1);
  }

  // Translates a bone by an exact world-space meter offset (handles cm-scaled & rotated Mixamo armatures)
  function translateBoneWorldDelta(bone, deltaWorldVec) {
    if (!bone || !bone.parent) return;
    bone.parent.updateMatrixWorld(true);
    bone.getWorldPosition(tmpWorldPos);
    tmpWorldPos.add(deltaWorldVec);
    bone.parent.worldToLocal(tmpWorldPos);
    bone.position.copy(tmpWorldPos);
    bone.updateMatrixWorld(true);
  }

  // Rotates a local XZ offset by Y-axis yaw into world XZ (right-handed +Y up)
  function rotateLocalXZ(yaw, lx, lz, outVec) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    outVec.set(lx * c + lz * s, 0, -lx * s + lz * c);
    return outVec;
  }

  // Reinforced floor-clearance clamp for seated rigs (protects both foot & toe tips on any character)
  function getLowestFootPointY(chain) {
    chain.foot.getWorldPosition(tmpC);
    let minY = tmpC.y;
    if (chain.toe) {
      chain.toe.getWorldPosition(tmpTip);
      if (tmpTip.y < minY) minY = tmpTip.y;
    }
    return minY;
  }

  function clampSeatedAnklesAboveFloor(minAnkleY, blendWeight) {
    if (blendWeight <= 0.05) return;
    for (let i = 0; i < legSides.length; i++) {
      const { chain } = legSides[i];
      if (!chain.up || !chain.leg || !chain.foot) continue;

      let lowestY = getLowestFootPointY(chain);
      if (lowestY >= minAnkleY) continue;

      // 1. Extend knee forward/upward (+ around bodyRight raises shin & foot toward pedals)
      chain.leg.getWorldPosition(tmpB);
      const effectiveShinSpan = Math.max(0.18, shinLen + (chain.toe ? 0.08 : 0));
      const sinCur1 = clamp((tmpB.y - lowestY) / effectiveShinSpan, -0.95, 0.95);
      const sinDes1 = clamp((tmpB.y - minAnkleY) / effectiveShinSpan, -0.95, 0.95);
      const legLift1 = clamp(Math.asin(sinCur1) - Math.asin(sinDes1), 0, 0.95) * blendWeight;
      if (legLift1 > 1e-4) {
        rotateBoneWorldAxisAngle(chain.leg, tmpBodyRight, legLift1);
      }

      // If toe tips still droop below ankle, dorsiflex foot upward slightly
      if (chain.toe) {
        chain.foot.getWorldPosition(tmpC);
        chain.toe.getWorldPosition(tmpTip);
        if (tmpTip.y < minAnkleY && tmpTip.y < tmpC.y) {
          const toeLift = clamp((minAnkleY - tmpTip.y) / 0.14, 0, 0.55) * blendWeight;
          if (toeLift > 1e-4) {
            rotateBoneWorldAxisAngle(chain.foot, tmpBodyRight, toeLift);
          }
        }
      }

      // 2. If still below minAnkleY, lift thigh slightly upward (+ around bodyRight lifts knee & foot)
      lowestY = getLowestFootPointY(chain);
      if (lowestY < minAnkleY) {
        const deficit = minAnkleY - lowestY;
        const upLift = clamp(deficit / Math.max(0.15, thighLen * 0.85), 0, 0.42) * blendWeight;
        if (upLift > 1e-4) {
          rotateBoneWorldAxisAngle(chain.up, tmpBodyRight, upLift);
        }

        // Final micro knee extension check if toe/foot still dips slightly below minAnkleY
        lowestY = getLowestFootPointY(chain);
        if (lowestY < minAnkleY) {
          chain.leg.getWorldPosition(tmpB);
          const sinCur2 = clamp((tmpB.y - lowestY) / effectiveShinSpan, -0.95, 0.95);
          const sinDes2 = clamp((tmpB.y - minAnkleY) / effectiveShinSpan, -0.95, 0.95);
          const legLift2 = clamp(Math.asin(sinCur2) - Math.asin(sinDes2), 0, 0.55) * blendWeight;
          if (legLift2 > 1e-4) {
            rotateBoneWorldAxisAngle(chain.leg, tmpBodyRight, legLift2);
          }
        }
      }
    }
  }

  function getShoulderWorldPosition(side, outVec) {
    const chain = arms[side];
    if (!chain?.upper || !outVec) return false;
    root.updateMatrixWorld(true);
    chain.upper.getWorldPosition(outVec);
    return true;
  }

  function getHipsWorldPosition(outVec) {
    if (!outVec) return false;
    root.updateMatrixWorld(true);
    if (hipsBone) {
      hipsBone.getWorldPosition(outVec);
    } else {
      root.getWorldPosition(outVec);
    }
    return true;
  }

  function hasCarTransitionClip(kind) {
    return Boolean(kind === "exit" ? exitingEntry : kind === "enter" ? enteringEntry : false);
  }

  function getEyeWorldPosition(outVec) {
    if (!headBone || !outVec) return false;
    root.updateMatrixWorld(true);
    headBone.getWorldPosition(outVec);
    headBone.getWorldQuaternion(tmpBoneW);
    tmpCurDir.copy(restHeadLocalFwd).applyQuaternion(tmpBoneW).normalize();
    tmpDesDir.copy(restHeadLocalUp).applyQuaternion(tmpBoneW).normalize();
    // Place eye +9.5cm up and +13.5cm forward from head base so 105-deg POV lens stays 100% clear of collar/shoulders
    outVec.addScaledVector(tmpDesDir, 0.095).addScaledVector(tmpCurDir, 0.135);
    return true;
  }

  function updateBasePose(
    t,
    camState,
    {
      showHead = false,
      vehicleState = null,
      moveSpeedMps = 0,
      travelDistance = 0,
      moveYaw = null,
      carTransition = null,
    } = {}
  ) {
    const mode = camState.mode || "idle_tense";
    const camYaw = camState.euler.y;
    const camPitch = camState.euler.x;

    // 1. Determine seated state, vehicle anchors & carTransition clip activation
    const hasVehicle = Boolean(vehicleState);
    const vehicleGroundY = hasVehicle
      ? Array.isArray(vehicleState.position)
        ? Number(vehicleState.position[1] ?? 0)
        : Number(vehicleState.position?.y ?? 0)
      : 0;

    let seatPosX = null;
    let seatPosY = null;
    let seatPosZ = null;
    if (vehicleState?.seatWorldPos) {
      if (Array.isArray(vehicleState.seatWorldPos)) {
        seatPosX = Number(vehicleState.seatWorldPos[0]);
        seatPosY = Number(vehicleState.seatWorldPos[1]);
        seatPosZ = Number(vehicleState.seatWorldPos[2]);
      } else {
        seatPosX = Number(vehicleState.seatWorldPos.x);
        seatPosY = Number(vehicleState.seatWorldPos.y);
        seatPosZ = Number(vehicleState.seatWorldPos.z);
      }
    }

    let hasSeatHips = false;
    let seatHipsX = 0;
    let seatHipsY = 0;
    let seatHipsZ = 0;
    if (vehicleState?.seatHipsWorldPos) {
      if (Array.isArray(vehicleState.seatHipsWorldPos)) {
        seatHipsX = Number(vehicleState.seatHipsWorldPos[0]);
        seatHipsY = Number(vehicleState.seatHipsWorldPos[1]);
        seatHipsZ = Number(vehicleState.seatHipsWorldPos[2]);
      } else {
        seatHipsX = Number(vehicleState.seatHipsWorldPos.x);
        seatHipsY = Number(vehicleState.seatHipsWorldPos.y);
        seatHipsZ = Number(vehicleState.seatHipsWorldPos.z);
      }
      hasSeatHips =
        Number.isFinite(seatHipsX) &&
        Number.isFinite(seatHipsY) &&
        Number.isFinite(seatHipsZ);
    }

    const isExitTrans = Boolean(
      hasVehicle && carTransition?.kind === "exit" && exitingEntry
    );
    const isEnterTrans = Boolean(
      hasVehicle && carTransition?.kind === "enter" && enteringEntry
    );
    const isRealCarTrans = isExitTrans || isEnterTrans;
    const transU = isRealCarTrans ? clamp(Number(carTransition.u ?? 0), 0, 1) : 0;

    const isSeatedMode =
      mode === "driving_cockpit" || (mode === "panic_scan" && hasVehicle);
    const isCarTransitionMode = mode === "enter_car" || mode === "exit_car";

    let seatBlend = 0;
    if (isRealCarTrans) {
      seatBlend = isExitTrans
        ? 1 - smoothstep(0.0, 0.5, transU)
        : smoothstep(0.45, 1.0, transU);
    } else if (isSeatedMode || isCarTransitionMode) {
      if (hasVehicle && Number.isFinite(seatPosX) && Number.isFinite(seatPosZ)) {
        const distToSeat = Math.hypot(
          camState.position.x - seatPosX,
          camState.position.z - seatPosZ
        );
        seatBlend = smoothstep(0.92, 0.2, distToSeat);
      } else if (isSeatedMode) {
        seatBlend = 1.0;
      } else {
        seatBlend = smoothstep(eyeHeight - 0.14, 1.0, camState.position.y);
      }
    }

    // 2. Determine locomotion speed & outside-car alignment
    const outsideFactor = 1 - seatBlend;
    const speed = Math.max(0, Number(moveSpeedMps) || 0);
    const dist = Math.max(0, Number(travelDistance) || 0);
    const canLocomote = Boolean(walkEntry || runEntry);
    const rawMoveWeight = canLocomote && speed > 0.12 ? smoothstep(0.12, 0.55, speed) : 0;
    const moveWeight = isRealCarTrans ? 0 : rawMoveWeight * outsideFactor;

    // 3. Resolve deterministic bodyYaw & exact world root placement (zero-slide root motion)
    let standingFacingYaw = camYaw;
    if (
      !isRealCarTrans &&
      moveWeight > 0.001 &&
      moveYaw !== null &&
      moveYaw !== undefined &&
      Number.isFinite(Number(moveYaw))
    ) {
      const mYaw = Number(moveYaw);
      const rawDiff = normalizeAngle(mYaw - camYaw);
      const targetWalkFacing =
        Math.abs(rawDiff) <= 1.85
          ? mYaw
          : camYaw + clamp(normalizeAngle(mYaw + Math.PI - camYaw), -0.65, 0.65);
      standingFacingYaw = lerpAngle(camYaw, targetWalkFacing, moveWeight);
    }
    const standingBodyYaw = standingFacingYaw + Math.PI;

    let seatBodyYaw = camYaw + Math.PI;
    if (hasVehicle) {
      const vehYaw = Number(vehicleState.yaw ?? 0);
      const forwardAxis = vehicleState.forwardAxis === "+z" ? "+z" : "-z";
      seatBodyYaw = vehYaw + (forwardAxis === "+z" ? 0 : Math.PI);
    }

    // Derive fallback seat hips anchor if vehicle GLB lacks Socket_Driver_Seat
    const seatFwdX = Math.sin(seatBodyYaw);
    const seatFwdZ = Math.cos(seatBodyYaw);
    if (!hasSeatHips) {
      const effectiveSeatedBack = backOffsetSeated * 0.72;
      if (Number.isFinite(seatPosX) && Number.isFinite(seatPosZ)) {
        seatHipsX = seatPosX - seatFwdX * effectiveSeatedBack;
        seatHipsZ = seatPosZ - seatFwdZ * effectiveSeatedBack;
        seatHipsY = Math.max(
          vehicleGroundY + 0.34,
          (Number.isFinite(seatPosY) ? seatPosY : camState.position.y) -
            (eyeToHipsStanding - 0.04)
        );
      } else {
        seatHipsX = camState.position.x - seatFwdX * effectiveSeatedBack;
        seatHipsZ = camState.position.z - seatFwdZ * effectiveSeatedBack;
        seatHipsY = Math.max(
          vehicleGroundY + 0.34,
          camState.position.y - (eyeToHipsStanding - 0.04)
        );
      }
    }

    const standingFwdX = Math.sin(standingBodyYaw);
    const standingFwdZ = Math.cos(standingBodyYaw);
    const standingRootX = camState.position.x - standingFwdX * backOffsetStanding;
    const standingRootZ = camState.position.z - standingFwdZ * backOffsetStanding;
    const standingGroundY = Math.max(0, camState.position.y - eyeHeight);

    let bodyYaw = lerpAngle(standingBodyYaw, seatBodyYaw, seatBlend);
    let rootX = lerp(standingRootX, seatHipsX, seatBlend);
    let rootZ = lerp(standingRootZ, seatHipsZ, seatBlend);
    let rootY = lerp(standingGroundY, vehicleGroundY, seatBlend);

    // Precompute car-transition clip weights & exact root-motion anchor (ZERO foot sliding)
    let exitClipT = 0;
    let enterClipT = 0;
    let exitEnterFade = 0;
    let exitEndBlend = 0;
    let enterStartBlend = 0;
    let enterEndBlend = 0;
    let transClipW = 0;

    if (isExitTrans) {
      exitClipT = lerp(0.0, 3.45, transU);
      exitEnterFade = smoothstep(0.0, 0.08, transU);
      exitEndBlend = smoothstep(0.88, 1.0, transU);
      const exitW = exitEnterFade * (1 - exitEndBlend);
      transClipW = exitW;

      bodyYaw = lerpAngle(seatBodyYaw, standingBodyYaw, exitEndBlend);

      // Fixed seat-locked anchor so Exiting Car t=0.00 lands EXACTLY at seatHipsWorldPos
      rotateLocalXZ(seatBodyYaw, exitStartHipsPos.x, exitStartHipsPos.z, tmpA);
      const exitAnchorX = seatHipsX - tmpA.x;
      const exitAnchorZ = seatHipsZ - tmpA.z;

      if (exitEndBlend > 1e-4) {
        // C1 continuous worldHipsXZ handoff while exitW drops 1->0 and bodyYaw turns seat->standing
        rotateLocalXZ(seatBodyYaw, exitEndHipsPos.x, exitEndHipsPos.z, tmpB);
        const exitEndWorldX = exitAnchorX + tmpB.x;
        const exitEndWorldZ = exitAnchorZ + tmpB.z;
        const desiredWorldHipsX = lerp(exitEndWorldX, standingRootX, exitEndBlend);
        const desiredWorldHipsZ = lerp(exitEndWorldZ, standingRootZ, exitEndBlend);
        const blendedLocalX = exitEndHipsPos.x * exitW + restHipsRootX * (1 - exitW);
        const blendedLocalZ = exitEndHipsPos.z * exitW + restHipsRootZ * (1 - exitW);
        rotateLocalXZ(bodyYaw, blendedLocalX, blendedLocalZ, tmpC);
        rootX = desiredWorldHipsX - tmpC.x;
        rootZ = desiredWorldHipsZ - tmpC.z;
      } else {
        rootX = exitAnchorX;
        rootZ = exitAnchorZ;
      }

      // Smooth vertical descent offset while seated -> 0.0 right as left foot plants on asphalt (tClip 1.15..1.75s)
      const exitDropY = lerp(
        seatHipsY - exitStartHipsPos.y,
        0.0,
        smoothstep(1.15, 1.75, exitClipT)
      );
      rootY = vehicleGroundY + exitDropY * exitEnterFade;
    } else if (isEnterTrans) {
      enterClipT = lerp(0.4, 4.2, transU);
      enterStartBlend = smoothstep(0.0, 0.1, transU);
      enterEndBlend = smoothstep(0.88, 1.0, transU);
      const enterW = enterStartBlend * (1 - enterEndBlend);
      transClipW = enterW;

      const enterRootYaw = seatBodyYaw - Math.PI * 0.5;
      const yawFromStart = lerpAngle(standingBodyYaw, enterRootYaw, enterStartBlend);
      bodyYaw = lerpAngle(yawFromStart, seatBodyYaw, enterEndBlend);

      // Fixed seat-locked anchor so Entering Car t=4.20 lands EXACTLY at seatHipsWorldPos
      rotateLocalXZ(enterRootYaw, enterEndHipsPos.x, enterEndHipsPos.z, tmpA);
      const enterAnchorX = seatHipsX - tmpA.x;
      const enterAnchorZ = seatHipsZ - tmpA.z;

      if (enterStartBlend < 1 - 1e-4) {
        // C1 continuous worldHipsXZ handoff from standingRootPos into Entering Car t=0.40
        rotateLocalXZ(enterRootYaw, enterStartHipsPos.x, enterStartHipsPos.z, tmpB);
        const enterStartWorldX = enterAnchorX + tmpB.x;
        const enterStartWorldZ = enterAnchorZ + tmpB.z;
        const desiredWorldHipsX = lerp(standingRootX, enterStartWorldX, enterStartBlend);
        const desiredWorldHipsZ = lerp(standingRootZ, enterStartWorldZ, enterStartBlend);
        const blendedLocalX = enterStartHipsPos.x * enterW + restHipsRootX * (1 - enterW);
        const blendedLocalZ = enterStartHipsPos.z * enterW + restHipsRootZ * (1 - enterW);
        rotateLocalXZ(bodyYaw, blendedLocalX, blendedLocalZ, tmpC);
        rootX = desiredWorldHipsX - tmpC.x;
        rootZ = desiredWorldHipsZ - tmpC.z;
      } else if (enterEndBlend > 1e-4) {
        // Exact algebraic lock: worldHipsXZ stays 100% immovable at seatHipsWorldPos as enterW drops 1->0
        const blendedLocalX = enterEndHipsPos.x * enterW + restHipsRootX * (1 - enterW);
        const blendedLocalZ = enterEndHipsPos.z * enterW + restHipsRootZ * (1 - enterW);
        rotateLocalXZ(bodyYaw, blendedLocalX, blendedLocalZ, tmpC);
        rootX = seatHipsX - tmpC.x;
        rootZ = seatHipsZ - tmpC.z;
      } else {
        rootX = enterAnchorX;
        rootZ = enterAnchorZ;
      }

      // Smooth vertical descent offset only after left foot lifts off asphalt (tClip 2.28..2.95s)
      const enterDropY = lerp(
        0.0,
        seatHipsY - enterEndHipsPos.y,
        smoothstep(2.28, 2.95, enterClipT)
      );
      rootY = vehicleGroundY + enterDropY * (1 - enterEndBlend);
    }

    root.position.set(rootX, rootY, rootZ);
    root.rotation.set(0, bodyYaw, 0);

    // 4. Reset EVERY bone to exact rest pose before clip evaluation (zero leak across out-of-order seeks)
    resetBonesToRestPose();

    // 5. Deterministic AnimationMixer evaluation (idle / walk_slow / run / driving / entering_car / exiting_car)
    const useDrivingClip = Boolean(drivingEntry && !isRealCarTrans && seatBlend > 0.001);

    if (allClipEntries.length > 0) {
      // Invalidate PropertyMixer diff cache so post-mixer posture/IK edits never leak across seeks
      invalidateMixerBindings();
      disableAllActions();

      let idleW = 0;
      let walkW = 0;
      let runW = 0;
      let drivingW = 0;
      let enterW = 0;
      let exitW = 0;

      const addStandingWeights = (share) => {
        if (share <= 1e-4) return;
        const locoW = rawMoveWeight;
        const runFrac =
          runEntry && locoW > 0.001
            ? smoothstep(runThresholdMps * 0.72, runThresholdMps * 1.15, speed)
            : 0;
        let wWalk = 0;
        let wRun = 0;
        if (locoW > 0.001) {
          if (walkEntry) {
            wWalk = locoW * (1 - runFrac);
            wRun = runEntry ? locoW * runFrac : 0;
          } else if (runEntry) {
            wRun = locoW;
          }
        }
        const wIdle = idleEntry ? Math.max(0, 1 - wWalk - wRun) : 0;
        idleW += wIdle * share;
        walkW += wWalk * share;
        runW += wRun * share;
      };

      if (isExitTrans) {
        exitW = transClipW;
        const startShare = 1 - exitEnterFade;
        const endShare = exitEndBlend;
        if (startShare > 1e-4) {
          if (drivingEntry) {
            drivingW += startShare;
          } else if (idleEntry) {
            idleW += startShare;
          }
        }
        addStandingWeights(endShare);
      } else if (isEnterTrans) {
        enterW = transClipW;
        const startShare = 1 - enterStartBlend;
        const endShare = enterEndBlend;
        addStandingWeights(startShare);
        if (endShare > 1e-4) {
          if (drivingEntry) {
            drivingW += endShare;
          } else if (idleEntry) {
            idleW += endShare;
          }
        }
      } else if (useDrivingClip) {
        drivingW = seatBlend;
        addStandingWeights(1 - seatBlend);
      } else {
        addStandingWeights(1.0);
      }

      const totalW = idleW + walkW + runW + drivingW + enterW + exitW;
      if (totalW > 1e-4) {
        if (idleEntry && idleW > 1e-4) {
          idleEntry.action.enabled = true;
          idleEntry.action.setEffectiveWeight(idleW / totalW);
          idleEntry.action.time = wrapClipTime(t, idleEntry.duration);
        }
        if (walkEntry && walkW > 1e-4) {
          walkEntry.action.enabled = true;
          walkEntry.action.setEffectiveWeight(walkW / totalW);
          walkEntry.action.time = wrapClipTime(
            (dist / walkStrideMeters) * walkEntry.duration,
            walkEntry.duration
          );
        }
        if (runEntry && runW > 1e-4) {
          runEntry.action.enabled = true;
          runEntry.action.setEffectiveWeight(runW / totalW);
          runEntry.action.time = wrapClipTime(
            (dist / runStrideMeters) * runEntry.duration,
            runEntry.duration
          );
        }
        if (drivingEntry && drivingW > 1e-4) {
          drivingEntry.action.enabled = true;
          drivingEntry.action.setEffectiveWeight(drivingW / totalW);
          drivingEntry.action.time = wrapClipTime(t, drivingEntry.duration);
        }
        if (enteringEntry && enterW > 1e-4) {
          enteringEntry.action.enabled = true;
          enteringEntry.action.setEffectiveWeight(enterW / totalW);
          enteringEntry.action.time = clamp(enterClipT, 0, enteringEntry.duration);
        }
        if (exitingEntry && exitW > 1e-4) {
          exitingEntry.action.enabled = true;
          exitingEntry.action.setEffectiveWeight(exitW / totalW);
          exitingEntry.action.time = clamp(exitClipT, 0, exitingEntry.duration);
        }
        mixer.update(0);
      }
    }

    root.updateMatrixWorld(true);

    // Body anatomical world axes (Mixamo +Z forward, -X right, +Y up)
    if (isRealCarTrans) {
      tmpPoseQ1.setFromAxisAngle(tmpBodyUp, seatBodyYaw);
      tmpBodyFwd.set(0, 0, 1).applyQuaternion(tmpPoseQ1).normalize();
      tmpBodyRight.set(-1, 0, 0).applyQuaternion(tmpPoseQ1).normalize();
    } else {
      root.getWorldQuaternion(tmpBodyQuat);
      tmpBodyFwd.set(0, 0, 1).applyQuaternion(tmpBodyQuat).normalize();
      tmpBodyRight.set(-1, 0, 0).applyQuaternion(tmpBodyQuat).normalize();
    }
    tmpBodyUp.set(0, 1, 0);

    // 6. Procedural Post-Mixer Layer A+B:
    //    - Real Mixamo Driving clip: exact vertical seat alignment + cabin-floor ankle clamp (1.20x car floor)
    //    - Real Mixamo Entering/Exiting Car: root-motion Y handles transition; align seam smoothly to Driving
    //    - Fallback without Driving clip (e.g. protagonista.glb): full procedural seated leg/hip folding
    //    - Outside car: analytical 2-bone crouch squat with feet planted at y = 0
    const crouchTrigger =
      mode === "crouch"
        ? 1.0
        : smoothstep(eyeHeight - 0.08, 1.36, camState.position.y);
    const rawCrouchAmount = isRealCarTrans
      ? 0
      : clamp((eyeHeight - camState.position.y) / 0.62, 0, 1) * crouchTrigger;
    const crouchWeight = rawCrouchAmount * outsideFactor;

    const floorClearanceY = Number(vehicleState?.floorClearanceY ?? 0.4);
    const seatedTargetHipsY = hasSeatHips
      ? seatHipsY + 0.015
      : Math.max(vehicleGroundY + 0.34, camState.position.y - (eyeToHipsStanding - 0.04));

    let torsoPitchDelta = 0;

    if (isRealCarTrans) {
      // Seamless vertical seam at the Driving boundary (u: 0..0.08 on exit, u: 0.88..1.0 on enter)
      const drivingSeamW = isExitTrans ? 1 - exitEnterFade : enterEndBlend;
      if (drivingSeamW > 0.001 && hipsBone) {
        hipsBone.getWorldPosition(tmpA);
        const hipsDropY = (seatedTargetHipsY - tmpA.y) * drivingSeamW;
        if (Math.abs(hipsDropY) > 1e-4) {
          tmpWorldDelta.set(0, hipsDropY, 0);
          translateBoneWorldDelta(hipsBone, tmpWorldDelta);
        }
        if (drivingSeamW > 0.15) {
          clampSeatedAnklesAboveFloor(vehicleGroundY + floorClearanceY, drivingSeamW);
        }
      }
    } else if (useDrivingClip) {
      // Real Driving clip seated alignment directly onto Socket_Driver_Seat
      let currHipsY = rootY + restHipsY;
      if (hipsBone) {
        hipsBone.getWorldPosition(tmpA);
        currHipsY = tmpA.y;
      }

      const seatedHipsDropY = seatedTargetHipsY - currHipsY;

      const maxLegSpan = thighLen + shinLen;
      const crouchTorsoDrop = 0.085 * rawCrouchAmount;
      const desiredCrouchEyeDrop = Math.max(0, eyeHeight - camState.position.y);
      const crouchDropH =
        crouchWeight > 0.001
          ? clamp(desiredCrouchEyeDrop - crouchTorsoDrop, 0, maxLegSpan * 0.62)
          : 0;
      const hipsDropY = seatedHipsDropY * seatBlend - crouchDropH * crouchWeight;
      const hipsBack = -0.06 * rawCrouchAmount * crouchWeight;
      if (hipsBone && (Math.abs(hipsDropY) > 1e-4 || Math.abs(hipsBack) > 1e-4)) {
        tmpWorldDelta.set(0, hipsDropY, 0).addScaledVector(tmpBodyFwd, hipsBack);
        translateBoneWorldDelta(hipsBone, tmpWorldDelta);
      }

      // Keep feet & toe tips cleanly above interior cabin floor (never protruding underneath)
      if (seatBlend > 0.15) {
        const minAnkleY = lerp(
          standingGroundY + restFootY,
          vehicleGroundY + floorClearanceY,
          seatBlend
        );
        clampSeatedAnklesAboveFloor(minAnkleY, seatBlend);
      }

      // If partially crouched outside car (seatBlend < 1), blend crouch bend cleanly
      if (crouchWeight > 0.001) {
        const spinePitch = -0.2 * crouchWeight;
        const spine1Pitch = -0.16 * crouchWeight;
        const spine2Pitch = -0.08 * crouchWeight;
        torsoPitchDelta = spinePitch + spine1Pitch + spine2Pitch;
        rotateBoneWorldAxisAngle(spineBone, tmpBodyRight, spinePitch);
        rotateBoneWorldAxisAngle(spine1Bone, tmpBodyRight, spine1Pitch);
        rotateBoneWorldAxisAngle(spine2Bone, tmpBodyRight, spine2Pitch);

        if (crouchDropH > 0.004) {
          const D = clamp(
            maxLegSpan - crouchDropH,
            Math.abs(thighLen - shinLen) + 0.08,
            maxLegSpan - 0.001
          );
          const cosThigh = clamp(
            (thighLen * thighLen + D * D - shinLen * shinLen) / (2 * thighLen * D),
            -1,
            1
          );
          const cosGamma = clamp(
            (thighLen * thighLen + shinLen * shinLen - D * D) / (2 * thighLen * shinLen),
            -1,
            1
          );
          const thighPitch = Math.acos(cosThigh) * crouchWeight;
          const strideAtten = lerp(1.0, 0.78, moveWeight);
          const kneeBend = -(Math.PI - Math.acos(cosGamma)) * strideAtten * crouchWeight;
          const footPitch = clamp(-(thighPitch + kneeBend), -0.62, 0.62);
          const kneeSplay = 0.1 * rawCrouchAmount * crouchWeight;

          for (let i = 0; i < legSides.length; i++) {
            const { chain, splaySign } = legSides[i];
            if (!chain.up) continue;
            const legSplayAngle = kneeSplay * splaySign;
            tmpPoseQ1.setFromAxisAngle(tmpBodyRight, thighPitch);
            if (Math.abs(legSplayAngle) > 1e-4) {
              tmpPoseQ2.setFromAxisAngle(tmpBodyUp, legSplayAngle);
              tmpPoseQ1.premultiply(tmpPoseQ2);
            }
            rotateBoneWorldDelta(chain.up, tmpPoseQ1);
            tmpLookRight.copy(tmpBodyRight);
            if (Math.abs(legSplayAngle) > 1e-4) {
              tmpLookRight.applyAxisAngle(tmpBodyUp, legSplayAngle);
            }
            if (chain.leg) rotateBoneWorldAxisAngle(chain.leg, tmpLookRight, kneeBend);
            if (chain.foot) rotateBoneWorldAxisAngle(chain.foot, tmpLookRight, footPitch);
          }
        }
      }
    } else if (seatBlend > 0.001 || crouchWeight > 0.001) {
      // Fallback procedural seated posture (for rigs without Driving clip, e.g. protagonista.glb) + outside crouch squat
      let currHipsY = rootY + restHipsY;
      if (hipsBone) {
        hipsBone.getWorldPosition(tmpA);
        currHipsY = tmpA.y;
      }

      // --- Seated target values ---
      const seatedHipsDropY = seatedTargetHipsY - currHipsY;
      const seatHeightAboveGround = seatedTargetHipsY - vehicleGroundY;
      const lowSedanFactor = clamp((0.55 - seatHeightAboveGround) / 0.22, 0, 1);
      const seatedThighPitch = lerp(1.5, 1.84, lowSedanFactor);
      const seatedKneeBend = lerp(-1.38, -0.62, lowSedanFactor);
      const seatedFootPitch = 0.36;
      const seatedKneeSplay = 0.085;
      const seatedSpinePitch = 0.06;
      const seatedSpine1Pitch = 0.04;

      // --- Crouch target values (analytical 2-bone squat keeps feet planted at y = 0) ---
      const maxLegSpan = thighLen + shinLen;
      const crouchTorsoDrop = 0.085 * rawCrouchAmount;
      const desiredCrouchEyeDrop = Math.max(0, eyeHeight - camState.position.y);
      const crouchDropH = clamp(
        desiredCrouchEyeDrop - crouchTorsoDrop,
        0,
        maxLegSpan * 0.62
      );
      const crouchHipsDropY = -crouchDropH;
      const crouchHipsBack = -0.06 * rawCrouchAmount;

      let crouchThighPitch = 0;
      let crouchKneeBend = 0;
      let crouchFootPitch = 0;
      if (crouchDropH > 0.004) {
        const D = clamp(
          maxLegSpan - crouchDropH,
          Math.abs(thighLen - shinLen) + 0.08,
          maxLegSpan - 0.001
        );
        const cosThigh = clamp(
          (thighLen * thighLen + D * D - shinLen * shinLen) / (2 * thighLen * D),
          -1,
          1
        );
        const cosGamma = clamp(
          (thighLen * thighLen + shinLen * shinLen - D * D) / (2 * thighLen * shinLen),
          -1,
          1
        );
        crouchThighPitch = Math.acos(cosThigh);
        const strideAtten = lerp(1.0, 0.78, moveWeight);
        crouchKneeBend = -(Math.PI - Math.acos(cosGamma)) * strideAtten;
        crouchFootPitch = clamp(-(crouchThighPitch + crouchKneeBend), -0.62, 0.62);
      }
      const crouchKneeSplay = 0.1 * rawCrouchAmount;
      const crouchSpinePitch = -0.2;
      const crouchSpine1Pitch = -0.16;
      const crouchSpine2Pitch = -0.08;

      // --- Combined blended posture (seatBlend + crouchWeight <= 1.0) ---
      const hipsDropY = seatedHipsDropY * seatBlend + crouchHipsDropY * crouchWeight;
      const hipsBack = crouchHipsBack * crouchWeight;
      if (hipsBone && (Math.abs(hipsDropY) > 1e-4 || Math.abs(hipsBack) > 1e-4)) {
        tmpWorldDelta
          .set(0, hipsDropY, 0)
          .addScaledVector(tmpBodyFwd, hipsBack);
        translateBoneWorldDelta(hipsBone, tmpWorldDelta);
      }

      const spinePitch = seatedSpinePitch * seatBlend + crouchSpinePitch * crouchWeight;
      const spine1Pitch = seatedSpine1Pitch * seatBlend + crouchSpine1Pitch * crouchWeight;
      const spine2Pitch = crouchSpine2Pitch * crouchWeight;
      torsoPitchDelta = spinePitch + spine1Pitch + spine2Pitch;

      rotateBoneWorldAxisAngle(spineBone, tmpBodyRight, spinePitch);
      rotateBoneWorldAxisAngle(spine1Bone, tmpBodyRight, spine1Pitch);
      rotateBoneWorldAxisAngle(spine2Bone, tmpBodyRight, spine2Pitch);

      const thighPitch = seatedThighPitch * seatBlend + crouchThighPitch * crouchWeight;
      const baseKneeBend = seatedKneeBend * seatBlend + crouchKneeBend * crouchWeight;
      const footPitch = seatedFootPitch * seatBlend + crouchFootPitch * crouchWeight;
      const kneeSplay = seatedKneeSplay * seatBlend + crouchKneeSplay * crouchWeight;

      const minSeatedAnkleY = lerp(
        standingGroundY + restFootY,
        vehicleGroundY + floorClearanceY,
        seatBlend
      );

      for (let i = 0; i < legSides.length; i++) {
        const { chain, splaySign } = legSides[i];
        if (!chain.up) continue;

        const legSplayAngle = kneeSplay * splaySign;
        tmpPoseQ1.setFromAxisAngle(tmpBodyRight, thighPitch);
        if (Math.abs(legSplayAngle) > 1e-4) {
          tmpPoseQ2.setFromAxisAngle(tmpBodyUp, legSplayAngle);
          tmpPoseQ1.premultiply(tmpPoseQ2);
        }
        rotateBoneWorldDelta(chain.up, tmpPoseQ1);

        let effectiveKneeBend = baseKneeBend;
        if (seatBlend > 0.25 && chain.leg) {
          chain.leg.getWorldPosition(tmpB);
          const belowHoriz = -(thighPitch - Math.PI * 0.5 + effectiveKneeBend);
          if (belowHoriz > 0.01) {
            const maxShinDrop = Math.max(0.03, tmpB.y - minSeatedAnkleY);
            const maxBelowHoriz = Math.asin(clamp(maxShinDrop / Math.max(0.15, shinLen), 0.04, 0.98));
            if (belowHoriz > maxBelowHoriz) {
              effectiveKneeBend = -(thighPitch - Math.PI * 0.5 + maxBelowHoriz);
            }
          }
        }

        tmpLookRight.copy(tmpBodyRight);
        if (Math.abs(legSplayAngle) > 1e-4) {
          tmpLookRight.applyAxisAngle(tmpBodyUp, legSplayAngle);
        }
        if (chain.leg) {
          rotateBoneWorldAxisAngle(chain.leg, tmpLookRight, effectiveKneeBend);
        }
        if (chain.foot) {
          rotateBoneWorldAxisAngle(chain.foot, tmpLookRight, footPitch);
        }
      }
    }

    // 7. Procedural Post-Mixer Layer C: Upper-Spine (18%) + Neck (32%) + Head (50%) Look Rotation
    // Dampen head/spine override during real Entering/Exiting Car clips so Mixamo head/torso motion stays natural
    let torsoForwardYaw = normalizeAngle(bodyYaw - Math.PI);
    if (isRealCarTrans && hipsBone) {
      hipsBone.getWorldQuaternion(tmpBoneW);
      tmpCurDir.copy(restHipsLocalFwd).applyQuaternion(tmpBoneW);
      if (Math.hypot(tmpCurDir.x, tmpCurDir.z) > 0.1) {
        torsoForwardYaw = Math.atan2(-tmpCurDir.x, -tmpCurDir.z);
        // Align look pitch right-axis (fwd x up) to actual torso orientation
        tmpBodyRight
          .set(Math.cos(torsoForwardYaw), 0, -Math.sin(torsoForwardYaw))
          .normalize();
      }
    }

    const lookDamp = isRealCarTrans ? 1 - transClipW * 0.8 : 1.0;
    const relYaw = clamp(normalizeAngle(camYaw - torsoForwardYaw), -1.25, 1.25) * lookDamp;
    const relPitch = clamp(camPitch, -0.45, 0.45) * lookDamp;
    const pitchComp = -torsoPitchDelta * 0.65;

    const hasSpine2 = Boolean(spine2Bone);
    const yW0 = hasSpine2 ? 0.18 : 0.0;
    const yW1 = hasSpine2 ? 0.32 : 0.42;
    const yW2 = hasSpine2 ? 0.5 : 0.58;
    const pW0 = hasSpine2 ? 0.15 : 0.0;
    const pW1 = hasSpine2 ? 0.35 : 0.42;
    const pW2 = hasSpine2 ? 0.5 : 0.58;

    let cumYaw = 0;
    for (let i = 0; i < 3; i++) {
      const bone = lookBones[i];
      if (!bone) continue;
      const dYaw = relYaw * (i === 0 ? yW0 : i === 1 ? yW1 : yW2);
      const dPitch =
        relPitch * (i === 0 ? pW0 : i === 1 ? pW1 : pW2) +
        pitchComp * (i === 0 ? 0.0 : i === 1 ? 0.45 : 0.55);
      if (Math.abs(dYaw) < 1e-5 && Math.abs(dPitch) < 1e-5) {
        cumYaw += dYaw;
        continue;
      }
      // Pitch around horizontally-yawed right axis, then yaw around world +Y (zero unwanted head roll)
      tmpLookRight.copy(tmpBodyRight).applyAxisAngle(tmpBodyUp, cumYaw);
      tmpPoseQ1.setFromAxisAngle(tmpLookRight, dPitch);
      tmpPoseQ2.setFromAxisAngle(tmpBodyUp, dYaw);
      tmpDeltaW.copy(tmpPoseQ2).multiply(tmpPoseQ1);
      rotateBoneWorldDelta(bone, tmpDeltaW);
      cumYaw += dYaw;
    }

    // 8. Clean POV visibility vs full-body Free-Cam / 3rd-person / Security Cam:
    // - showHead === true: full character visible (head + neck scale 1,1,1)
    // - showHead === false (1st-person POV): hide modelRoot during enter/exit car clips or extreme side/rear glances (>73 deg)
    //   where 105-deg FOV would clip the collar/shoulder (matrices stay updated for getEyeWorldPosition/getHipsWorldPosition);
    //   otherwise keep arms/torso visible with head+neck collapsed to 0.0001.
    const rawCamTorsoYawAbs = Math.abs(normalizeAngle(camYaw - torsoForwardYaw));
    if (showHead) {
      modelRoot.visible = true;
      if (headBone) headBone.scale.set(1, 1, 1);
      if (neckBone) neckBone.scale.set(1, 1, 1);
    } else if (isRealCarTrans || rawCamTorsoYawAbs > 1.28) {
      modelRoot.visible = false;
      if (headBone) headBone.scale.set(1, 1, 1);
      if (neckBone) neckBone.scale.set(1, 1, 1);
    } else {
      modelRoot.visible = true;
      if (headBone) headBone.scale.set(0.0001, 0.0001, 0.0001);
      if (neckBone) neckBone.scale.set(0.0001, 0.0001, 0.0001);
    }

    root.updateMatrixWorld(true);
  }

  function clampDirToCone(desiredDir, axisDir, maxCosAngle, outDir) {
    outDir.copy(desiredDir);
    const d = outDir.dot(axisDir);
    if (d >= maxCosAngle) return outDir;
    // Project onto cone boundary smoothly around axisDir
    tmpCross.copy(outDir).addScaledVector(axisDir, -d);
    const perpLen = tmpCross.length();
    const maxSin = Math.sqrt(Math.max(0, 1 - maxCosAngle * maxCosAngle));
    if (perpLen < 1e-6) {
      outDir.copy(axisDir);
      return outDir;
    }
    tmpCross.multiplyScalar(maxSin / perpLen);
    outDir.copy(axisDir).multiplyScalar(maxCosAngle).add(tmpCross).normalize();
    return outDir;
  }

  function solveArmIK(
    side,
    targetWorldPos,
    poleWorldPos,
    desiredHandFwdWorld,
    outHandWorldPos,
    options = null
  ) {
    const chain = arms[side];
    if (!chain?.upper || !chain?.fore || !chain?.hand) {
      if (outHandWorldPos) outHandWorldPos.copy(targetWorldPos);
      return false;
    }

    const ikWeight = clamp(Number(options?.weight ?? 1.0), 0, 1);
    const socketKind = options?.socketKind || null;
    const desiredHandSideWorld = options?.desiredHandSideWorld || null;

    root.updateMatrixWorld(true);

    if (ikWeight <= 1e-4) {
      chain.hand.getWorldPosition(tmpC);
      if (outHandWorldPos) outHandWorldPos.copy(tmpC);
      return true;
    }

    // Snapshot base (standing_idle) local rotations for deterministic blend
    if (ikWeight < 0.9999) {
      tmpBaseUpperQ.copy(chain.upper.quaternion);
      tmpBaseForeQ.copy(chain.fore.quaternion);
      tmpBaseHandQ.copy(chain.hand.quaternion);
    }

    chain.upper.getWorldPosition(tmpA);
    chain.fore.getWorldPosition(tmpB);
    chain.hand.getWorldPosition(tmpC);

    const L1 = tmpA.distanceTo(tmpB);
    const L2 = tmpB.distanceTo(tmpC);
    if (L1 < 1e-4 || L2 < 1e-4) {
      if (outHandWorldPos) outHandWorldPos.copy(targetWorldPos);
      return false;
    }

    const rawDist = tmpA.distanceTo(targetWorldPos);
    const maxReach = (L1 + L2) * 0.992;
    const minReach = Math.max(0.06, Math.abs(L1 - L2) + 0.02);
    const d = clamp(rawDist, minReach, maxReach);

    tmpU.subVectors(targetWorldPos, tmpA);
    if (tmpU.lengthSq() < 1e-8) {
      tmpU.set(0, -1, 0);
    } else {
      tmpU.normalize();
    }

    // Compute torso anatomical axes in world space (Mixamo +Z forward, -X right)
    const sideSign = side === "right" ? 1 : -1;
    root.getWorldQuaternion(tmpBodyQuat);
    tmpBodyFwd.set(0, 0, 1).applyQuaternion(tmpBodyQuat).normalize();
    tmpBodyRight.set(-1, 0, 0).applyQuaternion(tmpBodyQuat).normalize();
    tmpBodyOut.copy(tmpBodyRight).multiplyScalar(sideSign);

    // Anatomical fallback / safety bias direction (down, slightly out and back)
    const outBias =
      socketKind === "door_handle"
        ? 0.2
        : socketKind === "steering"
          ? 0.42
          : socketKind === "ignition"
            ? 0.46
            : socketKind === "phone"
              ? 0.28
              : 0.36;
    const backBias = socketKind === "door_handle" ? 0.36 : 0.22;
    tmpSafeDir
      .set(0, -0.84, 0)
      .addScaledVector(tmpBodyOut, outBias)
      .addScaledVector(tmpBodyFwd, -backBias)
      .normalize();

    // Build orthonormal bend direction V toward pole vector
    tmpPole.subVectors(poleWorldPos, tmpA);
    let proj = tmpPole.dot(tmpU);
    tmpV.copy(tmpPole).addScaledVector(tmpU, -proj);
    if (tmpV.lengthSq() < 1e-5) {
      proj = tmpSafeDir.dot(tmpU);
      tmpV.copy(tmpSafeDir).addScaledVector(tmpU, -proj);
      if (tmpV.lengthSq() < 1e-5) {
        tmpV.copy(tmpBodyOut).addScaledVector(tmpU, -tmpBodyOut.dot(tmpU));
      }
    }
    tmpV.normalize();

    // Guard 1: prevent elbow from flipping upward or toward camera lens
    // (unless arm points nearly straight down, where down is colinear with tmpU)
    if (Math.abs(tmpU.y) < 0.92 && tmpV.y > -0.18) {
      const upExcess = clamp((tmpV.y - -0.18) / 0.85, 0, 1);
      tmpV.lerp(tmpSafeDir, clamp(upExcess * 0.85 + 0.15, 0, 1));
      tmpV.addScaledVector(tmpU, -tmpV.dot(tmpU));
      if (tmpV.lengthSq() > 1e-6) {
        tmpV.normalize();
      } else {
        tmpV.set(0, -1, 0);
      }
    }

    const cosAlpha = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

    tmpBNew.copy(tmpA).addScaledVector(tmpU, L1 * cosAlpha).addScaledVector(tmpV, L1 * sinAlpha);

    // Guard 2: keep elbow outside torso volume and prevent rising above shoulder line
    const otherSide = side === "right" ? "left" : "right";
    if (arms[otherSide]?.upper) {
      arms[otherSide].upper.getWorldPosition(tmpOtherShoulder);
      tmpChestCenter.addVectors(tmpA, tmpOtherShoulder).multiplyScalar(0.5);
    } else {
      tmpChestCenter.copy(tmpA).addScaledVector(tmpBodyOut, -0.17);
    }

    const elbowOutDist = tmpPole.subVectors(tmpBNew, tmpChestCenter).dot(tmpBodyOut);
    const minOutClearance = socketKind === "door_handle" ? 0.06 : 0.1;
    let needsReproject = false;

    if (elbowOutDist < minOutClearance) {
      const pushOut = clamp((minOutClearance - elbowOutDist) * 3.8, 0, 0.85);
      tmpV.addScaledVector(tmpBodyOut, pushOut);
      needsReproject = true;
    }

    // Keep elbow below shoulder height (avoid arm crossing into upper FOV / camera)
    const maxElbowY = tmpA.y + 0.03;
    if (tmpBNew.y > maxElbowY && Math.abs(tmpU.y) < 0.92) {
      const pushDown = clamp((tmpBNew.y - maxElbowY) * 4.5, 0, 0.9);
      tmpV.y -= pushDown;
      needsReproject = true;
    }

    if (needsReproject) {
      tmpV.addScaledVector(tmpU, -tmpV.dot(tmpU));
      if (tmpV.lengthSq() > 1e-6) {
        tmpV.normalize();
        tmpBNew.copy(tmpA).addScaledVector(tmpU, L1 * cosAlpha).addScaledVector(tmpV, L1 * sinAlpha);
      }
    }

    tmpCNew.copy(tmpA).addScaledVector(tmpU, d);

    // 1. Rotate upper arm so elbow lands on BNew
    tmpCurDir.subVectors(tmpB, tmpA).normalize();
    tmpDesDir.subVectors(tmpBNew, tmpA).normalize();
    tmpDeltaW.setFromUnitVectors(tmpCurDir, tmpDesDir);
    rotateBoneWorldDelta(chain.upper, tmpDeltaW);

    // 2. Rotate forearm so wrist lands on CNew
    chain.fore.getWorldPosition(tmpB);
    chain.hand.getWorldPosition(tmpC);
    tmpCurDir.subVectors(tmpC, tmpB).normalize();
    tmpDesDir.subVectors(tmpCNew, tmpB).normalize();
    tmpDeltaW.setFromUnitVectors(tmpCurDir, tmpDesDir);
    rotateBoneWorldDelta(chain.fore, tmpDeltaW);

    // 3. Align hand pointing direction (swing) within anatomical wrist cone
    tmpForeDir.subVectors(tmpCNew, tmpBNew);
    if (tmpForeDir.lengthSq() > 1e-6) {
      tmpForeDir.normalize();
    } else {
      tmpForeDir.copy(tmpU);
    }

    if (chain.tip && desiredHandFwdWorld && desiredHandFwdWorld.lengthSq() > 1e-6) {
      chain.hand.getWorldPosition(tmpC);
      chain.tip.getWorldPosition(tmpTip);
      tmpCurDir.subVectors(tmpTip, tmpC);
      if (tmpCurDir.lengthSq() > 1e-6) {
        tmpCurDir.normalize();
        tmpHandFwd.copy(desiredHandFwdWorld).normalize();
        // Clamp wrist flexion/extension to natural ~78 deg cone around forearm axis
        clampDirToCone(tmpHandFwd, tmpForeDir, 0.21, tmpHandFwd);
        tmpDeltaW.setFromUnitVectors(tmpCurDir, tmpHandFwd);
        rotateBoneWorldDelta(chain.hand, tmpDeltaW);
      }
    }

    // 4. Align palm / thumb-side roll (twist) distributed across forearm (40%) + wrist (60%)
    if (
      chain.tip &&
      chain.index &&
      chain.pinky &&
      desiredHandSideWorld &&
      desiredHandSideWorld.lengthSq() > 1e-6
    ) {
      chain.hand.getWorldPosition(tmpC);
      chain.tip.getWorldPosition(tmpTip);
      tmpTwistAxis.subVectors(tmpTip, tmpC);
      if (tmpTwistAxis.lengthSq() > 1e-6) {
        tmpTwistAxis.normalize();

        chain.index.getWorldPosition(tmpIndex);
        chain.pinky.getWorldPosition(tmpPinky);
        tmpCurSide.subVectors(tmpIndex, tmpPinky);
        tmpCurSide.addScaledVector(tmpTwistAxis, -tmpCurSide.dot(tmpTwistAxis));

        tmpHandSide.copy(desiredHandSideWorld);
        tmpHandSide.addScaledVector(tmpTwistAxis, -tmpHandSide.dot(tmpTwistAxis));

        if (tmpCurSide.lengthSq() > 1e-6 && tmpHandSide.lengthSq() > 1e-6) {
          tmpCurSide.normalize();
          tmpHandSide.normalize();
          const cosT = clamp(tmpCurSide.dot(tmpHandSide), -1, 1);
          const sinT = tmpCross.crossVectors(tmpCurSide, tmpHandSide).dot(tmpTwistAxis);
          const totalTwist = clamp(Math.atan2(sinT, cosT), -Math.PI * 0.85, Math.PI * 0.85);

          // Apply 40% twist along forearm axis (preserves exact wrist position CNew!)
          if (Math.abs(totalTwist) > 1e-4) {
            tmpTwistQuat.setFromAxisAngle(tmpForeDir, totalTwist * 0.4);
            rotateBoneWorldDelta(chain.fore, tmpTwistQuat);

            // Re-measure hand side after forearm pronation/supination and finish on wrist
            chain.hand.getWorldPosition(tmpC);
            chain.tip.getWorldPosition(tmpTip);
            tmpTwistAxis.subVectors(tmpTip, tmpC).normalize();
            chain.index.getWorldPosition(tmpIndex);
            chain.pinky.getWorldPosition(tmpPinky);
            tmpCurSide.subVectors(tmpIndex, tmpPinky);
            tmpCurSide.addScaledVector(tmpTwistAxis, -tmpCurSide.dot(tmpTwistAxis));
            tmpHandSide.copy(desiredHandSideWorld);
            tmpHandSide.addScaledVector(tmpTwistAxis, -tmpHandSide.dot(tmpTwistAxis));
            if (tmpCurSide.lengthSq() > 1e-6 && tmpHandSide.lengthSq() > 1e-6) {
              tmpCurSide.normalize();
              tmpHandSide.normalize();
              const remCos = clamp(tmpCurSide.dot(tmpHandSide), -1, 1);
              const remSin = tmpCross.crossVectors(tmpCurSide, tmpHandSide).dot(tmpTwistAxis);
              const remTwist = clamp(Math.atan2(remSin, remCos), -Math.PI * 0.65, Math.PI * 0.65);
              tmpTwistQuat.setFromAxisAngle(tmpTwistAxis, remTwist);
              rotateBoneWorldDelta(chain.hand, tmpTwistQuat);
            }
          }
        }
      }
    }

    // 5. Optional deterministic blend from standing_idle pose into solved IK pose
    if (ikWeight < 0.9999) {
      tmpSolvedQ.copy(chain.upper.quaternion);
      chain.upper.quaternion.copy(tmpBaseUpperQ).slerp(tmpSolvedQ, ikWeight);
      tmpSolvedQ.copy(chain.fore.quaternion);
      chain.fore.quaternion.copy(tmpBaseForeQ).slerp(tmpSolvedQ, ikWeight);
      tmpSolvedQ.copy(chain.hand.quaternion);
      chain.hand.quaternion.copy(tmpBaseHandQ).slerp(tmpSolvedQ, ikWeight);
      root.updateMatrixWorld(true);
    }

    chain.hand.getWorldPosition(tmpC);
    if (outHandWorldPos) {
      outHandWorldPos.copy(tmpC);
    }
    return true;
  }

  return {
    root,
    getShoulderWorldPosition,
    getHipsWorldPosition,
    hasCarTransitionClip,
    getEyeWorldPosition,
    updateBasePose,
    solveArmIK,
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
