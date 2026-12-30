import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { applyF2FModelStyle } from "./style-preset.mjs";

const noopRaycast = () => {};

const DEFAULT_SCATTER_ASSETS = {
  pineA: "assets/props/scatter_pine_a.glb",
  pineB: "assets/props/scatter_pine_b.glb",
  bush: "assets/props/scatter_bush.glb",
  rock: "assets/props/scatter_rock.glb",
};

const DEFAULT_EXCLUDE_BOXES = [
  // Main highway asphalt + clean gravel shoulder
  { minX: -6.2, maxX: 6.2, minZ: -280, maxZ: 60 },
  // Default motel / gas station forecourt, sidewalk & building footprint (+X side)
  { minX: 4.0, maxX: 24.5, minZ: -19.5, maxZ: 18.0 },
];

const FOLIAGE_HINT_RE =
  /leaf|leaves|foliage|needle|branch|frond|twig|shrub|bush|alpha|canopy/i;
const SOLID_SURFACE_RE = /bark|trunk|wood|stem|log|rock|stone|boulder/i;

function hashSeed(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) {
    return (Math.floor(seed * 2654435761) ^ 0x9e3779b9) >>> 0;
  }
  const str = String(seed ?? "pov-scatter-2026");
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministic 32-bit Mulberry32 PRNG (zero Math.random() usage).
 */
function createSeededRng(seedValue) {
  let state = hashSeed(seedValue) || 1;
  return function next01() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeBox(box) {
  if (Array.isArray(box) && box.length >= 4) {
    const x0 = Number(box[0]);
    const x1 = Number(box[1]);
    const z0 = Number(box[2]);
    const z1 = Number(box[3]);
    return {
      minX: Math.min(x0, x1),
      maxX: Math.max(x0, x1),
      minZ: Math.min(z0, z1),
      maxZ: Math.max(z0, z1),
    };
  }
  if (box && typeof box === "object") {
    const x0 = Number(box.minX ?? 0);
    const x1 = Number(box.maxX ?? 0);
    const z0 = Number(box.minZ ?? 0);
    const z1 = Number(box.maxZ ?? 0);
    return {
      minX: Math.min(x0, x1),
      maxX: Math.max(x0, x1),
      minZ: Math.min(z0, z1),
      maxZ: Math.max(z0, z1),
    };
  }
  return null;
}

function isPointExcluded(x, z, excludeBoxes, margin = 0) {
  for (let i = 0; i < excludeBoxes.length; i++) {
    const b = excludeBoxes[i];
    if (
      x >= b.minX - margin &&
      x <= b.maxX + margin &&
      z >= b.minZ - margin &&
      z <= b.maxZ + margin
    ) {
      return true;
    }
  }
  return false;
}

function isTooClose(x, z, placements, minDistSq) {
  if (minDistSq <= 0) return false;
  for (let i = 0; i < placements.length; i++) {
    const dx = x - placements[i].x;
    const dz = z - placements[i].z;
    if (dx * dx + dz * dz < minDistSq) {
      return true;
    }
  }
  return false;
}

function pickWeightedZone(zones, rng) {
  let total = 0;
  for (let i = 0; i < zones.length; i++) {
    total += Math.max(0.001, Number(zones[i].weight ?? 1));
  }
  let r = rng() * total;
  for (let i = 0; i < zones.length; i++) {
    r -= Math.max(0.001, Number(zones[i].weight ?? 1));
    if (r <= 0) return zones[i];
  }
  return zones[zones.length - 1];
}

function sampleZonePoint(zone, rng) {
  let ux = rng();
  if (zone.biasTo === "maxX") {
    ux = 1 - ux * ux;
  } else if (zone.biasTo === "minX") {
    ux = ux * ux;
  }
  const uz = rng();
  const x = zone.minX + (zone.maxX - zone.minX) * ux;
  const z = zone.minZ + (zone.maxZ - zone.minZ) * uz;
  return { x, z };
}

function buildDefaultPineZones(zMin, zMax) {
  return [
    // Front organic treeline along left (-X) side of highway
    { minX: -16.5, maxX: -9.5, minZ: zMin, maxZ: zMax, weight: 0.27 },
    // Back forest depth row along left (-X) side
    { minX: -34.0, maxX: -16.0, minZ: zMin, maxZ: zMax, weight: 0.22 },
    // Front organic treeline along right (+X) side (clipped by motel/station excludeBoxes)
    { minX: 10.5, maxX: 17.5, minZ: zMin, maxZ: zMax, weight: 0.19 },
    // Back forest depth row along right (+X) side (also closes horizon behind building)
    { minX: 17.0, maxX: 36.0, minZ: zMin, maxZ: zMax, weight: 0.20 },
    // Background cluster directly behind the lone streetlight (z = -20..-32)
    { minX: 7.4, maxX: 21.5, minZ: Math.max(zMin, -32.0), maxZ: Math.min(zMax, -20.4), weight: 0.08 },
    { minX: -22.0, maxX: -9.5, minZ: Math.max(zMin, -32.0), maxZ: Math.min(zMax, -20.0), weight: 0.04 },
  ].filter((z) => z.maxZ > z.minZ && z.maxX > z.minX);
}

function buildDefaultBushZones(zMin, zMax) {
  return [
    // Left roadside dirt/grass edge outside clean shoulder (|x| >= 6.8)
    { minX: -13.0, maxX: -6.8, minZ: zMin, maxZ: zMax, weight: 0.36, biasTo: "maxX" },
    // Left outer forest fringe
    { minX: -19.5, maxX: -11.5, minZ: zMin, maxZ: zMax, weight: 0.16 },
    // Right roadside outside clean shoulder & forecourt (clipped by excludeBoxes)
    { minX: 6.8, maxX: 14.0, minZ: zMin, maxZ: zMax, weight: 0.28, biasTo: "minX" },
    // North & south perimeter margins outside motel/station forecourt
    { minX: 6.8, maxX: 18.5, minZ: Math.max(zMin, -34.0), maxZ: -19.8, weight: 0.10 },
    { minX: 6.8, maxX: 18.5, minZ: 18.2, maxZ: Math.min(zMax, 34.0), weight: 0.10 },
  ].filter((z) => z.maxZ > z.minZ && z.maxX > z.minX);
}

function buildDefaultRockZones(zMin, zMax) {
  return [
    // Left shoulder/grass transition (|x| >= 6.2)
    { minX: -9.4, maxX: -6.2, minZ: zMin, maxZ: zMax, weight: 0.44, biasTo: "maxX" },
    // Right shoulder/grass transition (clipped by forecourt excludeBoxes)
    { minX: 6.2, maxX: 9.6, minZ: zMin, maxZ: zMax, weight: 0.36, biasTo: "minX" },
    // North & south gravel aprons bordering forecourt
    { minX: 6.2, maxX: 15.0, minZ: Math.max(zMin, -30.0), maxZ: -19.6, weight: 0.10 },
    { minX: 6.2, maxX: 15.0, minZ: 18.1, maxZ: Math.min(zMax, 30.0), weight: 0.10 },
  ].filter((z) => z.maxZ > z.minZ && z.maxX > z.minX);
}

function collectMaterialTextures(mat, textureSet) {
  if (!mat) return;
  const textureKeys = [
    "map",
    "alphaMap",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "aoMap",
    "emissiveMap",
    "bumpMap",
    "displacementMap",
  ];
  for (let i = 0; i < textureKeys.length; i++) {
    const tex = mat[textureKeys[i]];
    if (tex && tex.isTexture) {
      textureSet.add(tex);
    }
  }
}

function prepareScatterMaterial(mat, { isFoliageAsset, meshName }) {
  if (!mat) return;
  const matName = mat.name || "";
  const isSolidByName = SOLID_SURFACE_RE.test(matName);
  const isFoliageByName =
    isFoliageAsset &&
    !isSolidByName &&
    Boolean(mat.map) &&
    (FOLIAGE_HINT_RE.test(matName) || FOLIAGE_HINT_RE.test(meshName || ""));

  const hasAlphaCutout =
    Boolean(mat.alphaMap) ||
    Boolean(mat.transparent) ||
    (typeof mat.alphaTest === "number" && mat.alphaTest > 0) ||
    isFoliageByName;

  if (hasAlphaCutout) {
    mat.alphaTest = Math.max(Number(mat.alphaTest) || 0, 0.38);
    mat.transparent = false;
    mat.depthWrite = true;
    mat.side = THREE.DoubleSide;
    // applyF2FModelStyle skips transparent materials; enforce matte F2F PBR on foliage too
    if ("roughness" in mat && mat.roughness < 0.72) {
      mat.roughness = 0.88;
    }
    if ("metalness" in mat && mat.metalness > 0.12) {
      mat.metalness = 0.0;
    }
  } else {
    if ("roughness" in mat && mat.roughness < 0.72) {
      mat.roughness = 0.84;
    }
    if ("metalness" in mat && mat.metalness > 0.15) {
      mat.metalness = 0.08;
    }
  }

  mat.needsUpdate = true;
}

/**
 * Loads a real textured GLB and extracts all submesh parts (geometry, material, world transform).
 * Returns null silently on load failure (never falls back to flat primitives).
 */
async function loadScatterAssetParts(
  loader,
  url,
  { isFoliageAsset = false, disposableGeometries, disposableMaterials, disposableTextures }
) {
  if (!url || typeof url !== "string") return null;
  try {
    const gltf = await loader.loadAsync(url);
    if (!gltf?.scene) return null;

    gltf.scene.updateMatrixWorld(true);
    applyF2FModelStyle(gltf.scene, { isVehicle: false });

    const parts = [];
    gltf.scene.traverse((child) => {
      if (!child.isMesh || !child.geometry || !child.material) return;

      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (let i = 0; i < materials.length; i++) {
        const mat = materials[i];
        prepareScatterMaterial(mat, { isFoliageAsset, meshName: child.name });
        disposableMaterials.add(mat);
        collectMaterialTextures(mat, disposableTextures);
      }

      disposableGeometries.add(child.geometry);
      parts.push({
        name: child.name || `part_${parts.length}`,
        geometry: child.geometry,
        material: child.material,
        localMatrix: child.matrixWorld.clone(),
      });
    });

    return parts.length > 0 ? parts : null;
  } catch {
    return null;
  }
}

/**
 * Creates 1 THREE.InstancedMesh per submesh part of a loaded GLB asset,
 * composing each instance matrix as worldInstanceMatrix * child.matrixWorld.
 */
function buildInstancedLayerFromParts({
  parts,
  placements,
  layerPrefix,
  castShadow,
  receiveShadow,
  group,
  createdMeshes,
}) {
  if (!parts || parts.length === 0 || !placements || placements.length === 0) {
    return [];
  }

  const count = placements.length;
  const dummy = new THREE.Object3D();
  const instanceMatrix = new THREE.Matrix4();
  const tmpColor = new THREE.Color();
  const layerMeshes = [];

  for (let pIdx = 0; pIdx < parts.length; pIdx++) {
    const part = parts[pIdx];
    const instanced = new THREE.InstancedMesh(part.geometry, part.material, count);
    instanced.name = `${layerPrefix}_${pIdx}_${part.name}`;
    instanced.castShadow = Boolean(castShadow);
    instanced.receiveShadow = Boolean(receiveShadow);
    instanced.frustumCulled = false;
    instanced.raycast = noopRaycast;

    for (let i = 0; i < count; i++) {
      const p = placements[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rotX, p.rotY, p.rotZ);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();

      instanceMatrix.multiplyMatrices(dummy.matrix, part.localMatrix);
      instanced.setMatrixAt(i, instanceMatrix);

      if (p.shade !== undefined) {
        tmpColor.setRGB(p.shade, p.shade, p.shade);
        instanced.setColorAt(i, tmpColor);
      }
    }

    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) {
      instanced.instanceColor.needsUpdate = true;
    }

    group.add(instanced);
    createdMeshes.push(instanced);
    layerMeshes.push(instanced);
  }

  return layerMeshes;
}

/**
 * Creates deterministic environmental scatter layers using real textured Poly Haven CC0 GLBs
 * rendered via THREE.InstancedMesh (1 draw call per GLB submesh, zero flat primitives,
 * zero Math.random(), zero asphalt/forecourt intrusions).
 *
 * @param {THREE.Scene | THREE.Object3D} scene
 * @param {object} [config]
 * @returns {Promise<{
 *   group: THREE.Group,
 *   instanceCount: number,
 *   drawCalls: number,
 *   layers: {
 *     pinesA: THREE.InstancedMesh[],
 *     pinesB: THREE.InstancedMesh[],
 *     pines: THREE.InstancedMesh[],
 *     bushes: THREE.InstancedMesh[],
 *     rocks: THREE.InstancedMesh[],
 *   },
 *   counts: {
 *     pines: number,
 *     pinesA: number,
 *     pinesB: number,
 *     bushes: number,
 *     rocks: number,
 *   },
 *   dispose: () => void,
 * }>}
 */
export async function createInstanceScatter(scene, config = {}) {
  const group = new THREE.Group();
  group.name = config.name || "Environment_InstanceScatter";

  const emptyResult = () => {
    if (scene && typeof scene.add === "function") {
      scene.add(group);
    }
    return {
      group,
      instanceCount: 0,
      drawCalls: 0,
      layers: {
        pinesA: [],
        pinesB: [],
        pines: [],
        bushes: [],
        rocks: [],
      },
      counts: {
        pines: 0,
        pinesA: 0,
        pinesB: 0,
        bushes: 0,
        rocks: 0,
      },
      dispose() {
        if (group.parent) group.parent.remove(group);
      },
    };
  };

  if (config.enabled === false) {
    return emptyResult();
  }

  const rng = createSeededRng(config.seed ?? 202605);
  const loader = config.loader || new GLTFLoader();
  const assets = {
    ...DEFAULT_SCATTER_ASSETS,
    ...(config.assets || {}),
  };

  const zMin = Array.isArray(config.zRange) ? Number(config.zRange[0]) : -115;
  const zMax = Array.isArray(config.zRange) ? Number(config.zRange[1]) : 36;
  const pineZMin = Array.isArray(config.pineZRange) ? Number(config.pineZRange[0]) : -235;
  const pineZMax = Array.isArray(config.pineZRange) ? Number(config.pineZRange[1]) : 42;

  const groundY = Number(config.groundY ?? 0);
  const getGroundY = typeof config.getGroundY === "function" ? config.getGroundY : () => groundY;

  const rawExclude = Array.isArray(config.excludeBoxes)
    ? config.excludeBoxes
    : DEFAULT_EXCLUDE_BOXES;
  const rawExtra = Array.isArray(config.extraExcludeBoxes) ? config.extraExcludeBoxes : [];
  const excludeBoxes = [...rawExclude, ...rawExtra].map(normalizeBox).filter(Boolean);

  const pineTarget = Math.max(0, Math.floor(Number(config.pineCount ?? 0)));
  const bushTarget = Math.max(0, Math.floor(Number(config.bushCount ?? 56)));
  const rockTarget = Math.max(0, Math.floor(Number(config.rockCount ?? 48)));

  const pineScaleMin = Array.isArray(config.pineScaleRange)
    ? Number(config.pineScaleRange[0])
    : 0.78;
  const pineScaleMax = Array.isArray(config.pineScaleRange)
    ? Number(config.pineScaleRange[1])
    : 1.32;
  const bushScaleMin = Array.isArray(config.bushScaleRange)
    ? Number(config.bushScaleRange[0])
    : 0.65;
  const bushScaleMax = Array.isArray(config.bushScaleRange)
    ? Number(config.bushScaleRange[1])
    : 1.35;
  const rockScaleMin = Array.isArray(config.rockScaleRange)
    ? Number(config.rockScaleRange[0])
    : 0.55;
  const rockScaleMax = Array.isArray(config.rockScaleRange)
    ? Number(config.rockScaleRange[1])
    : 1.35;

  const pineZones =
    Array.isArray(config.pineZones) && config.pineZones.length > 0
      ? config.pineZones
      : buildDefaultPineZones(pineZMin, pineZMax);
  const bushZones =
    Array.isArray(config.bushZones) && config.bushZones.length > 0
      ? config.bushZones
      : buildDefaultBushZones(zMin, zMax);
  const rockZones =
    Array.isArray(config.rockZones) && config.rockZones.length > 0
      ? config.rockZones
      : buildDefaultRockZones(zMin, zMax);

  const disposableGeometries = new Set();
  const disposableMaterials = new Set();
  const disposableTextures = new Set();
  const createdMeshes = [];

  // Load only the GLBs needed by active layers (in parallel); silently skip any missing GLB
  const [pineAParts, pineBParts, bushParts, rockParts] = await Promise.all([
    pineTarget > 0
      ? loadScatterAssetParts(loader, assets.pineA, {
          isFoliageAsset: true,
          disposableGeometries,
          disposableMaterials,
          disposableTextures,
        })
      : Promise.resolve(null),
    pineTarget > 0
      ? loadScatterAssetParts(loader, assets.pineB, {
          isFoliageAsset: true,
          disposableGeometries,
          disposableMaterials,
          disposableTextures,
        })
      : Promise.resolve(null),
    bushTarget > 0
      ? loadScatterAssetParts(loader, assets.bush, {
          isFoliageAsset: true,
          disposableGeometries,
          disposableMaterials,
          disposableTextures,
        })
      : Promise.resolve(null),
    rockTarget > 0
      ? loadScatterAssetParts(loader, assets.rock, {
          isFoliageAsset: false,
          disposableGeometries,
          disposableMaterials,
          disposableTextures,
        })
      : Promise.resolve(null),
  ]);

  // Layer 1: Real pine / fir trees (2 organic treeline rows + cluster behind fog streetlight)
  let pineAMeshes = [];
  let pineBMeshes = [];
  const pineAPlacements = [];
  const pineBPlacements = [];
  const allPinePlacements = [];

  if (pineTarget > 0 && pineZones.length > 0 && (pineAParts || pineBParts)) {
    const maxAttempts = pineTarget * 28;
    const strictMinDistSq = 3.2 * 3.2;
    const relaxedMinDistSq = 2.1 * 2.1;

    for (
      let attempt = 0;
      attempt < maxAttempts && allPinePlacements.length < pineTarget;
      attempt++
    ) {
      const zone = pickWeightedZone(pineZones, rng);
      const { x, z } = sampleZonePoint(zone, rng);
      const baseScale = pineScaleMin + (pineScaleMax - pineScaleMin) * rng();
      const sx = baseScale * (0.94 + rng() * 0.12);
      const sy = baseScale * (0.94 + rng() * 0.14);
      const sz = baseScale * (0.94 + rng() * 0.12);
      const margin = 1.05 * baseScale;

      if (isPointExcluded(x, z, excludeBoxes, margin)) continue;
      const minDistSq = attempt < maxAttempts * 0.65 ? strictMinDistSq : relaxedMinDistSq;
      if (isTooClose(x, z, allPinePlacements, minDistSq)) continue;

      const baseY = getGroundY(x, z);
      const sinkY =
        config.pineYOffset !== undefined
          ? Number(config.pineYOffset)
          : Math.abs(x) <= 15.5
            ? -0.15
            : -0.18;

      const placement = {
        x,
        y: baseY + sinkY,
        z,
        rotX: (rng() - 0.5) * 0.08,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.08,
        sx,
        sy,
        sz,
        shade: 0.90 + rng() * 0.15,
      };

      allPinePlacements.push(placement);
      if (pineAParts && pineBParts) {
        if (rng() < 0.52) {
          pineAPlacements.push(placement);
        } else {
          pineBPlacements.push(placement);
        }
      } else if (pineAParts) {
        pineAPlacements.push(placement);
      } else {
        pineBPlacements.push(placement);
      }
    }

    pineAMeshes = buildInstancedLayerFromParts({
      parts: pineAParts,
      placements: pineAPlacements,
      layerPrefix: "Scatter_PineA_Instanced",
      castShadow: true,
      receiveShadow: true,
      group,
      createdMeshes,
    });
    pineBMeshes = buildInstancedLayerFromParts({
      parts: pineBParts,
      placements: pineBPlacements,
      layerPrefix: "Scatter_PineB_Instanced",
      castShadow: true,
      receiveShadow: true,
      group,
      createdMeshes,
    });
  }

  // Layer 2: Real textured roadside bushes (outside asphalt & clean shoulder: |x| >= 6.8)
  let bushMeshes = [];
  const bushPlacements = [];
  if (bushTarget > 0 && bushZones.length > 0 && bushParts) {
    const maxAttempts = bushTarget * 24;
    const minDistSq = 0.85 * 0.85;

    for (
      let attempt = 0;
      attempt < maxAttempts && bushPlacements.length < bushTarget;
      attempt++
    ) {
      const zone = pickWeightedZone(bushZones, rng);
      const { x, z } = sampleZonePoint(zone, rng);
      if (Math.abs(x) < 6.8) continue;

      const baseScale = bushScaleMin + (bushScaleMax - bushScaleMin) * rng();
      const sx = baseScale * (0.92 + rng() * 0.16);
      const sy = baseScale * (0.88 + rng() * 0.24);
      const sz = baseScale * (0.92 + rng() * 0.16);
      const margin = 0.42 * Math.max(sx, sz);

      if (isPointExcluded(x, z, excludeBoxes, margin)) continue;
      if (attempt < maxAttempts * 0.7 && isTooClose(x, z, bushPlacements, minDistSq)) continue;

      bushPlacements.push({
        x,
        y: getGroundY(x, z) - 0.04,
        z,
        rotX: (rng() - 0.5) * 0.14,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.14,
        sx,
        sy,
        sz,
        shade: 0.88 + rng() * 0.18,
      });
    }

    bushMeshes = buildInstancedLayerFromParts({
      parts: bushParts,
      placements: bushPlacements,
      layerPrefix: "Scatter_Bush_Instanced",
      castShadow: false,
      receiveShadow: true,
      group,
      createdMeshes,
    });
  }

  // Layer 3: Real sculpted roadside boulders/rocks (shoulder/grass transition: |x| >= 6.2)
  let rockMeshes = [];
  const rockPlacements = [];
  if (rockTarget > 0 && rockZones.length > 0 && rockParts) {
    const maxAttempts = rockTarget * 24;
    const minDistSq = 0.65 * 0.65;

    for (
      let attempt = 0;
      attempt < maxAttempts && rockPlacements.length < rockTarget;
      attempt++
    ) {
      const zone = pickWeightedZone(rockZones, rng);
      const { x, z } = sampleZonePoint(zone, rng);
      if (Math.abs(x) < 6.2) continue;

      const baseScale = rockScaleMin + (rockScaleMax - rockScaleMin) * rng();
      const sx = baseScale * (0.84 + rng() * 0.40);
      const sy = baseScale * (0.62 + rng() * 0.42);
      const sz = baseScale * (0.84 + rng() * 0.40);
      const margin = 0.28 * Math.max(sx, sz);

      if (isPointExcluded(x, z, excludeBoxes, margin)) continue;
      if (attempt < maxAttempts * 0.7 && isTooClose(x, z, rockPlacements, minDistSq)) continue;

      rockPlacements.push({
        x,
        y: getGroundY(x, z) - 0.04,
        z,
        rotX: (rng() - 0.5) * 0.32,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.32,
        sx,
        sy,
        sz,
        shade: 0.86 + rng() * 0.20,
      });
    }

    rockMeshes = buildInstancedLayerFromParts({
      parts: rockParts,
      placements: rockPlacements,
      layerPrefix: "Scatter_Rock_Instanced",
      castShadow: false,
      receiveShadow: true,
      group,
      createdMeshes,
    });
  }

  if (scene && typeof scene.add === "function") {
    scene.add(group);
  }

  const pineAPlaced = pineAPlacements.length;
  const pineBPlaced = pineBPlacements.length;
  const pinePlaced = pineAPlaced + pineBPlaced;
  const bushPlaced = bushPlacements.length;
  const rockPlaced = rockPlacements.length;
  const instanceCount = pinePlaced + bushPlaced + rockPlaced;
  const drawCalls = createdMeshes.length;

  return {
    group,
    instanceCount,
    drawCalls,
    layers: {
      pinesA: pineAMeshes,
      pinesB: pineBMeshes,
      pines: [...pineAMeshes, ...pineBMeshes],
      bushes: bushMeshes,
      rocks: rockMeshes,
    },
    counts: {
      pines: pinePlaced,
      pinesA: pineAPlaced,
      pinesB: pineBPlaced,
      bushes: bushPlaced,
      rocks: rockPlaced,
    },
    dispose() {
      for (const mesh of createdMeshes) {
        mesh.dispose?.();
      }
      for (const geo of disposableGeometries) {
        geo.dispose?.();
      }
      for (const mat of disposableMaterials) {
        mat.dispose?.();
      }
      for (const tex of disposableTextures) {
        tex.dispose?.();
      }
      if (group.parent) {
        group.parent.remove(group);
      }
    },
  };
}
