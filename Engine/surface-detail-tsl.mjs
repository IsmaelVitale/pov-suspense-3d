import * as THREE from "three/webgpu";
import {
  Fn,
  clamp,
  dot,
  float,
  floor,
  fract,
  materialColor,
  materialRoughness,
  mix,
  positionWorld,
  reflector,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";

const noopRaycast = () => {};

function clampNum(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

// Deterministic 3D hash (Dave Hoskins, trig-free for f32 stability at large world coordinates)
const hash31 = Fn(([pIn]) => {
  const p = fract(pIn.mul(0.1031)).toVar();
  p.addAssign(dot(p, p.yzx.add(33.33)));
  return fract(p.x.add(p.y).mul(p.z));
});

// Smooth C1 deterministic 3D value noise in world space (zero time, zero Math.random)
const valueNoise3D = Fn(([p]) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));

  const n000 = hash31(i);
  const n100 = hash31(i.add(vec3(1.0, 0.0, 0.0)));
  const n010 = hash31(i.add(vec3(0.0, 1.0, 0.0)));
  const n110 = hash31(i.add(vec3(1.0, 1.0, 0.0)));
  const n001 = hash31(i.add(vec3(0.0, 0.0, 1.0)));
  const n101 = hash31(i.add(vec3(1.0, 0.0, 1.0)));
  const n011 = hash31(i.add(vec3(0.0, 1.0, 1.0)));
  const n111 = hash31(i.add(vec3(1.0, 1.0, 1.0)));

  const nx00 = mix(n000, n100, u.x);
  const nx10 = mix(n010, n110, u.x);
  const nx01 = mix(n001, n101, u.x);
  const nx11 = mix(n011, n111, u.x);

  const nxy0 = mix(nx00, nx10, u.y);
  const nxy1 = mix(nx01, nx11, u.y);

  return mix(nxy0, nxy1, u.z);
});

// Multi-scale world-space surface weathering field: returns vec2(albedoFbm, roughFbm)
const evalSurfaceWeathering = Fn(([worldPos, macroScale, midScale, microScale]) => {
  // Small non-integer offset prevents flat y = 0 roads/floors from sitting on lattice boundaries
  const p = worldPos.add(vec3(3.17, 7.43, 11.29));

  const nMacro = valueNoise3D(p.mul(macroScale));
  const nMid = valueNoise3D(p.mul(midScale).add(vec3(17.3, 9.1, 23.7)));
  const nMicro = valueNoise3D(p.mul(microScale).add(vec3(41.2, 13.8, 5.4)));

  const albedoFbm = nMacro.mul(0.52).add(nMid.mul(0.33)).add(nMicro.mul(0.15));

  const nRoughMacro = valueNoise3D(
    p.mul(macroScale.mul(0.82)).add(vec3(73.1, 29.4, 51.9))
  );
  const roughRaw = nRoughMacro.mul(0.55).add(nMid.mul(0.3)).add(nMicro.mul(0.15));
  // Subtle physical correlation: darker/worn patches trend slightly smoother, dusty patches rougher
  const roughFbm = mix(roughRaw, albedoFbm, 0.35);

  return vec2(albedoFbm, roughFbm);
});

function isSkyDomeOrExcludedObject(obj) {
  if (!obj) return true;
  if (obj.userData?.isSkyDome || obj.userData?.skipSurfaceDetailTSL) return true;
  const name = obj.name || "";
  if (/skydome/i.test(name)) return true;
  if (/^(Weather_|POV_Flashlight_|Headlight_VolCone_|Practical_FogCone_)/i.test(name)) {
    return true;
  }
  return false;
}

function isCompatibleMatteMaterial(mat) {
  if (!mat || !mat.isMaterial) return false;
  if (mat.userData?.__surfaceDetailEnhanced) return false;
  if (mat.wireframe) return false;

  // Support MeshStandardMaterial, MeshPhysicalMaterial (subclass), and MeshStandardNodeMaterial
  const isStandardFamily = Boolean(
    mat.isMeshStandardMaterial || mat.isMeshStandardNodeMaterial
  );
  if (!isStandardFamily) return false;

  // Skip transparent / glass / transmissive materials
  if (mat.transparent) return false;
  if (typeof mat.opacity === "number" && mat.opacity < 0.95) return false;
  if (typeof mat.transmission === "number" && mat.transmission > 0.01) return false;

  // Skip emissive fixtures / signs (even if emissiveIntensity is currently 0 in daylight)
  if (mat.emissiveMap) return false;
  if (mat.emissive) {
    const emissiveSum = mat.emissive.r + mat.emissive.g + mat.emissive.b;
    if (emissiveSum > 0.05) return false;
  }

  // Skip physical materials relying on advanced features not represented on MeshStandardNodeMaterial
  if (mat.isMeshPhysicalMaterial) {
    if (
      (mat.clearcoat && mat.clearcoat > 0.01) ||
      (mat.sheen && mat.sheen > 0.01) ||
      (mat.iridescence && mat.iridescence > 0.01) ||
      (mat.anisotropy && mat.anisotropy > 0.01) ||
      mat.clearcoatMap ||
      mat.clearcoatNormalMap ||
      mat.sheenColorMap ||
      mat.transmissionMap ||
      mat.specularIntensityMap
    ) {
      return false;
    }
  }

  // Skip custom-patched shaders or node materials that already have custom color/roughness graphs
  if (mat.isNodeMaterial) {
    if (
      mat.colorNode !== null ||
      mat.roughnessNode !== null ||
      mat.fragmentNode !== null ||
      mat.outputNode !== null
    ) {
      return false;
    }
  } else if (
    mat.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey
  ) {
    return false;
  }

  return true;
}

/**
 * Enhances compatible opaque matte PBR materials under `setRoot` with deterministic
 * world-space TSL procedural weathering:
 *  - Subtle albedo wear/grime variation (±6% to ±10%, preserving existing `map` & alphaTest)
 *  - Procedural matte roughness variation locked inside the Fears to Fathom range (0.72..0.95)
 *  - Preserves `normalMap`, `normalScale`, `bumpMap`, `aoMap`, `roughnessMap`, `metalness`,
 *    `side`, `vertexColors`, `alphaTest`, and UV transforms.
 *
 * @param {THREE.Object3D} setRoot
 * @param {Object} [options]
 * @param {number} [options.albedoVariation=0.08]
 * @param {number} [options.roughnessMin=0.72]
 * @param {number} [options.roughnessMax=0.95]
 * @param {number} [options.roughnessVariation=0.12]
 * @param {number} [options.macroScale=0.42]
 * @param {number} [options.midScale=1.65]
 * @param {number} [options.microScale=5.8]
 * @returns {{ enhancedCount: number, enhancedMeshCount: number, skippedCount: number, dispose: () => void }}
 */
export function enhanceSetMaterialsTSL(setRoot, options = {}) {
  if (!setRoot || typeof setRoot.traverse !== "function") {
    return {
      enhancedCount: 0,
      enhancedMeshCount: 0,
      skippedCount: 0,
      dispose() {},
    };
  }

  const albedoVariation = clampNum(Number(options.albedoVariation ?? 0.08), 0.0, 0.15);
  const roughnessMin = clampNum(Number(options.roughnessMin ?? 0.72), 0.55, 0.92);
  const roughnessMax = clampNum(
    Number(options.roughnessMax ?? 0.95),
    Math.min(0.98, roughnessMin + 0.05),
    0.99
  );
  const roughnessVariation = clampNum(
    Number(options.roughnessVariation ?? 0.12),
    0.0,
    0.25
  );
  const macroScale = Math.max(0.05, Number(options.macroScale ?? 0.42));
  const midScale = Math.max(0.2, Number(options.midScale ?? 1.65));
  const microScale = Math.max(0.5, Number(options.microScale ?? 5.8));

  // Shared deterministic TSL sub-graphs so WebGPU reuses compiled shader pipelines efficiently
  const weatheringNode = evalSurfaceWeathering(
    positionWorld,
    float(macroScale),
    float(midScale),
    float(microScale)
  );

  const albedoSigned = smoothstep(0.2, 0.8, weatheringNode.x).mul(2.0).sub(1.0);
  const albedoFactor = float(1.0).add(albedoSigned.mul(albedoVariation));

  // materialColor resolves to (color * map) vec4 when map is present, or (color) vec3 otherwise
  const colorNodeWithMap = vec4(
    materialColor.rgb.mul(albedoFactor),
    materialColor.a
  );
  const colorNodeNoMap = materialColor.mul(albedoFactor);

  // Center base roughness slightly inside F2F bounds so procedural variation reads across [0.72..0.95]
  const baseRoughLow = Math.min(roughnessMax - 0.02, roughnessMin + 0.05);
  const baseRoughHigh = Math.max(baseRoughLow, roughnessMax - 0.03);
  const baseRough = clamp(
    materialRoughness,
    float(baseRoughLow),
    float(baseRoughHigh)
  );
  const roughSigned = smoothstep(0.22, 0.78, weatheringNode.y).mul(2.0).sub(1.0);
  const proceduralRoughnessNode = clamp(
    baseRough.add(roughSigned.mul(roughnessVariation)),
    float(roughnessMin),
    float(roughnessMax)
  );

  const convertedBySource = new Map();
  const createdMaterials = [];
  const modifiedExistingNodeMaterials = [];
  const meshBindings = [];
  let skippedCount = 0;

  function convertOrEnhanceMaterial(sourceMat) {
    if (convertedBySource.has(sourceMat)) {
      return convertedBySource.get(sourceMat);
    }

    const hasMap = Boolean(sourceMat.map && sourceMat.map.isTexture);

    // If the source is already a clean MeshStandardNodeMaterial, attach TSL nodes in place
    if (sourceMat.isMeshStandardNodeMaterial) {
      const prevState = {
        material: sourceMat,
        colorNode: sourceMat.colorNode,
        roughnessNode: sourceMat.roughnessNode,
      };
      sourceMat.colorNode = hasMap ? colorNodeWithMap : colorNodeNoMap;
      sourceMat.roughnessNode = proceduralRoughnessNode;
      sourceMat.userData = {
        ...(sourceMat.userData || {}),
        __surfaceDetailEnhanced: true,
      };
      sourceMat.needsUpdate = true;
      modifiedExistingNodeMaterials.push(prevState);
      convertedBySource.set(sourceMat, sourceMat);
      return sourceMat;
    }

    // Convert MeshStandardMaterial / compatible MeshPhysicalMaterial -> MeshStandardNodeMaterial
    const nodeMat = new THREE.MeshStandardNodeMaterial();
    nodeMat.copy(sourceMat);

    // Explicitly reinforce critical properties preserved from source material
    nodeMat.side = sourceMat.side;
    nodeMat.vertexColors = Boolean(sourceMat.vertexColors);
    nodeMat.metalness = typeof sourceMat.metalness === "number" ? sourceMat.metalness : 0.0;
    nodeMat.roughness = typeof sourceMat.roughness === "number" ? sourceMat.roughness : 0.85;
    if (sourceMat.map) nodeMat.map = sourceMat.map;
    if (sourceMat.normalMap) {
      nodeMat.normalMap = sourceMat.normalMap;
      nodeMat.normalMapType = sourceMat.normalMapType;
      if (sourceMat.normalScale && nodeMat.normalScale) {
        nodeMat.normalScale.copy(sourceMat.normalScale);
      }
    }
    if (sourceMat.bumpMap) {
      nodeMat.bumpMap = sourceMat.bumpMap;
      nodeMat.bumpScale = sourceMat.bumpScale;
    }
    if (sourceMat.roughnessMap) nodeMat.roughnessMap = sourceMat.roughnessMap;
    if (sourceMat.metalnessMap) nodeMat.metalnessMap = sourceMat.metalnessMap;
    if (sourceMat.aoMap) {
      nodeMat.aoMap = sourceMat.aoMap;
      nodeMat.aoMapIntensity = sourceMat.aoMapIntensity;
    }
    if (sourceMat.alphaMap) nodeMat.alphaMap = sourceMat.alphaMap;
    if (typeof sourceMat.alphaTest === "number") nodeMat.alphaTest = sourceMat.alphaTest;

    // Leave normalNode = null so MeshStandardNodeMaterial's built-in materialNormal handles
    // normalMap + normalScale + normalMapType + bumpMap automatically.
    nodeMat.colorNode = hasMap ? colorNodeWithMap : colorNodeNoMap;
    nodeMat.roughnessNode = proceduralRoughnessNode;
    nodeMat.userData = {
      ...(sourceMat.userData || {}),
      __surfaceDetailEnhanced: true,
    };
    nodeMat.needsUpdate = true;

    createdMaterials.push(nodeMat);
    convertedBySource.set(sourceMat, nodeMat);
    return nodeMat;
  }

  let enhancedMeshCount = 0;

  setRoot.traverse((child) => {
    if (!child.isMesh) return;
    if (isSkyDomeOrExcludedObject(child)) {
      skippedCount += 1;
      return;
    }

    const isArray = Array.isArray(child.material);
    const materials = isArray ? child.material : [child.material];
    let meshTouched = false;

    for (let i = 0; i < materials.length; i++) {
      const mat = materials[i];
      if (!isCompatibleMatteMaterial(mat)) {
        skippedCount += 1;
        continue;
      }

      try {
        const enhanced = convertOrEnhanceMaterial(mat);
        if (enhanced !== mat) {
          if (isArray) {
            child.material[i] = enhanced;
          } else {
            child.material = enhanced;
          }
          meshBindings.push({
            mesh: child,
            isArray,
            index: i,
            originalMat: mat,
            enhancedMat: enhanced,
          });
        }
        meshTouched = true;
      } catch {
        skippedCount += 1;
      }
    }

    if (meshTouched) {
      enhancedMeshCount += 1;
    }
  });

  const enhancedCount = convertedBySource.size;
  let disposed = false;

  return {
    enhancedCount,
    enhancedMeshCount,
    skippedCount,
    dispose() {
      if (disposed) return;
      disposed = true;

      for (const binding of meshBindings) {
        if (binding.isArray) {
          if (
            Array.isArray(binding.mesh.material) &&
            binding.mesh.material[binding.index] === binding.enhancedMat
          ) {
            binding.mesh.material[binding.index] = binding.originalMat;
          }
        } else if (binding.mesh.material === binding.enhancedMat) {
          binding.mesh.material = binding.originalMat;
        }
      }

      for (const prev of modifiedExistingNodeMaterials) {
        prev.material.colorNode = prev.colorNode;
        prev.material.roughnessNode = prev.roughnessNode;
        if (prev.material.userData) {
          delete prev.material.userData.__surfaceDetailEnhanced;
        }
        prev.material.needsUpdate = true;
      }

      // Only dispose materials created by this helper (never shared GLB textures)
      for (const mat of createdMaterials) {
        mat.dispose();
      }
    },
  };
}

/**
 * Creates a functional planar rearview mirror mounted inside a vehicle cabin (e.g. `carro_01`)
 * using Three.js r188 TSL `reflector()` with a dark matte housing and subtle night dimming.
 * Safely falls back to a dark matte mirror surface if `reflector()` is unavailable or throws.
 *
 * @param {THREE.Object3D} vehicleRoot
 * @param {Object} [options]
 * @param {"-z"|"+z"} [options.forwardAxis="-z"]
 * @param {string} [options.driverEyeName="Socket_Driver_Eye"]
 * @param {number} [options.resolutionScale=0.35]
 * @param {number} [options.width=0.205]
 * @param {number} [options.height=0.056]
 * @param {[number,number,number]} [options.position] Explicit local position override in vehicleRoot
 * @param {[number,number,number]} [options.eyeOffset] Offset relative to Socket_Driver_Eye ([dx, dy, dzForward])
 * @param {number} [options.yaw] Mirror yaw tilt in radians (aimed toward driver seat)
 * @param {number} [options.pitch] Mirror pitch tilt in radians (aimed toward rear window)
 * @param {number} [options.tint=0xc8d4df] Subtle automotive glass tint hex
 * @param {number} [options.nightDim=0.62] Night anti-glare dimming multiplier
 * @param {boolean} [options.visible=true] Initial visibility
 * @returns {{
 *   mirrorGroup: THREE.Group,
 *   reflectorNode: Object | null,
 *   setVisible: (visible: boolean) => void,
 *   setNightDim: (dim: number) => void,
 *   dispose: () => void
 * }}
 */
export function createRearviewMirrorReflector(vehicleRoot, options = {}) {
  const mirrorGroup = new THREE.Group();
  mirrorGroup.name = "Vehicle_Rearview_Mirror";
  mirrorGroup.userData.skipSurfaceDetailTSL = true;

  if (!vehicleRoot || typeof vehicleRoot.add !== "function") {
    return {
      mirrorGroup,
      reflectorNode: null,
      setVisible(visible) {
        mirrorGroup.visible = Boolean(visible);
      },
      setNightDim() {},
      dispose() {},
    };
  }

  const fwdSign = (options.forwardAxis || "-z") === "+z" ? 1 : -1;
  const width = clampNum(Number(options.width ?? 0.205), 0.12, 0.32);
  const height = clampNum(Number(options.height ?? 0.056), 0.038, 0.1);
  const resolutionScale = clampNum(Number(options.resolutionScale ?? 0.35), 0.15, 0.75);
  const tintHex = options.tint ?? 0xc8d4df;
  const initialNightDim = clampNum(Number(options.nightDim ?? 0.62), 0.15, 1.0);

  // Compute safe interior mount position near top of windshield:
  // 1) Explicit options.position, 2) Socket_Rearview_Mirror inside vehicle GLB, 3) Safe eyeOffset fallback
  const mountPos = new THREE.Vector3();
  if (Array.isArray(options.position) && options.position.length === 3) {
    mountPos.set(
      Number(options.position[0]),
      Number(options.position[1]),
      Number(options.position[2])
    );
  } else {
    const mirrorSocketName = options.mirrorSocketName || "Socket_Rearview_Mirror";
    const mirrorSocketNode = vehicleRoot.getObjectByName(mirrorSocketName);
    if (mirrorSocketNode) {
      vehicleRoot.updateMatrixWorld(true);
      mirrorSocketNode.getWorldPosition(mountPos);
      vehicleRoot.worldToLocal(mountPos);
    } else {
      const driverEyeName = options.driverEyeName || "Socket_Driver_Eye";
      const driverEyeNode = vehicleRoot.getObjectByName(driverEyeName);
      const eyeOffset =
        Array.isArray(options.eyeOffset) && options.eyeOffset.length === 3
          ? options.eyeOffset
          : [0.24, 0.07, 0.25];

      if (driverEyeNode) {
        vehicleRoot.updateMatrixWorld(true);
        driverEyeNode.getWorldPosition(mountPos);
        vehicleRoot.worldToLocal(mountPos);
        mountPos.x += Number(eyeOffset[0]) * (fwdSign < 0 ? 1 : -1);
        mountPos.y += Number(eyeOffset[1]);
        mountPos.z += Number(eyeOffset[2]) * fwdSign;
      } else {
        // Safe fallback inside cabin top-center windshield bounds
        mountPos.set(-0.055 * (fwdSign < 0 ? 1 : -1), 1.265, 0.355 * fwdSign);
      }
    }
  }

  mirrorGroup.position.copy(mountPos);

  // PlaneGeometry & ReflectorNode share local +Z normal.
  // For -Z forward vehicles, +Z naturally faces back toward driver; apply slight optical aim
  // so reflected ray passes straight out the rear window toward the road behind.
  const baseYaw = fwdSign < 0 ? 0 : Math.PI;
  const aimYaw =
    options.yaw !== undefined
      ? Number(options.yaw)
      : fwdSign < 0
        ? -0.175
        : 0.175;
  const aimPitch = options.pitch !== undefined ? Number(options.pitch) : 0.145;
  mirrorGroup.rotation.order = "YXZ";
  mirrorGroup.rotation.set(aimPitch, baseYaw + aimYaw, 0);

  // Dark matte F2F housing, bezel, stalk, and windshield button mount
  const frameDepth = 0.016;
  const bezelPad = 0.013;
  const frameGeo = new THREE.BoxGeometry(
    width + bezelPad,
    height + bezelPad,
    frameDepth
  );
  const stalkGeo = new THREE.CylinderGeometry(0.0055, 0.0075, 0.036, 8);
  const mountGeo = new THREE.BoxGeometry(0.028, 0.014, 0.026);
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x15171b,
    roughness: 0.9,
    metalness: 0.05,
  });

  const frameMesh = new THREE.Mesh(frameGeo, frameMat);
  frameMesh.name = "Vehicle_Rearview_Housing";
  frameMesh.position.set(0, 0, -(frameDepth * 0.5 + 0.0012));
  frameMesh.castShadow = false;
  frameMesh.receiveShadow = false;
  frameMesh.raycast = noopRaycast;
  frameMesh.userData.skipSurfaceDetailTSL = true;
  mirrorGroup.add(frameMesh);

  const stalkMesh = new THREE.Mesh(stalkGeo, frameMat);
  stalkMesh.name = "Vehicle_Rearview_Stalk";
  stalkMesh.position.set(0, height * 0.5 + 0.016, -0.012);
  stalkMesh.rotation.x = 0.22;
  stalkMesh.castShadow = false;
  stalkMesh.receiveShadow = false;
  stalkMesh.raycast = noopRaycast;
  stalkMesh.userData.skipSurfaceDetailTSL = true;
  mirrorGroup.add(stalkMesh);

  const mountMesh = new THREE.Mesh(mountGeo, frameMat);
  mountMesh.name = "Vehicle_Rearview_Mount";
  mountMesh.position.set(0, height * 0.5 + 0.032, -0.016);
  mountMesh.castShadow = false;
  mountMesh.receiveShadow = false;
  mountMesh.raycast = noopRaycast;
  mountMesh.userData.skipSurfaceDetailTSL = true;
  mirrorGroup.add(mountMesh);

  // Reflective mirror glass plane (TSL planar reflector with safe darkened fallback)
  const mirrorGeo = new THREE.PlaneGeometry(width, height);
  let reflectorNode = null;
  let mirrorMat = null;
  let uNightDim = null;

  try {
    reflectorNode = reflector({
      resolutionScale,
      bounces: false,
      generateMipmaps: false,
    });

    const uTint = uniform(new THREE.Color(tintHex));
    uNightDim = uniform(initialNightDim);

    // Subtle darkened edge vignette simulating chamfered automotive glass inside the bezel
    const uvNode = uv();
    const edgeX = smoothstep(0.0, 0.045, uvNode.x).mul(
      smoothstep(0.0, 0.045, float(1.0).sub(uvNode.x))
    );
    const edgeY = smoothstep(0.0, 0.09, uvNode.y).mul(
      smoothstep(0.0, 0.09, float(1.0).sub(uvNode.y))
    );
    const glassEdge = mix(float(0.68), float(1.0), edgeX.mul(edgeY));

    mirrorMat = new THREE.MeshBasicNodeMaterial({
      toneMapped: true,
    });
    mirrorMat.colorNode = reflectorNode.rgb
      .mul(uTint)
      .mul(uNightDim)
      .mul(glassEdge);
  } catch {
    reflectorNode = null;
    uNightDim = null;
    mirrorMat = new THREE.MeshStandardMaterial({
      color: 0x1c232d,
      roughness: 0.42,
      metalness: 0.25,
    });
  }

  const mirrorMesh = new THREE.Mesh(mirrorGeo, mirrorMat);
  mirrorMesh.name = "Vehicle_Rearview_Glass";
  mirrorMesh.castShadow = false;
  mirrorMesh.receiveShadow = false;
  mirrorMesh.raycast = noopRaycast;
  mirrorMesh.userData.skipSurfaceDetailTSL = true;

  if (reflectorNode?.target) {
    mirrorMesh.add(reflectorNode.target);
  }
  mirrorGroup.add(mirrorMesh);

  mirrorGroup.visible = options.visible !== false;
  vehicleRoot.add(mirrorGroup);

  let disposed = false;

  return {
    mirrorGroup,
    reflectorNode,
    setVisible(visible) {
      mirrorGroup.visible = Boolean(visible);
    },
    setNightDim(dim) {
      if (uNightDim) {
        uNightDim.value = clampNum(Number(dim), 0.15, 1.0);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (mirrorGroup.parent) {
        mirrorGroup.parent.remove(mirrorGroup);
      }
      reflectorNode?.dispose?.();
      mirrorGeo.dispose();
      frameGeo.dispose();
      stalkGeo.dispose();
      mountGeo.dispose();
      mirrorMat?.dispose?.();
      frameMat.dispose();
    },
  };
}
