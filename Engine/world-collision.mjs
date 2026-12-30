import * as THREE from "three/webgpu";

const DEFAULT_RADIUS = 0.34;
const DEFAULT_EYE_HEIGHT = 1.64;
const MAX_SOLVER_ITERATIONS = 4;
const PENETRATION_EPSILON = 1e-6;
const STEP_CLEARANCE_Y = 0.22;
const HEAD_TOP_MARGIN_Y = 0.12;
const DEFAULT_VEHICLE_INSET = 0.06;

const VEHICLE_EXEMPT_MODES = new Set([
  "driving_cockpit",
  "enter_car",
  "exit_car",
  "panic_scan",
]);

const STATIC_INCLUDE_RE =
  /parede|fachada|mureta|balcao|cacamba|banco|lixeira|poste|totem|pilar|gaspump|gasdispenser|dumpster|trashcontainer|trashbin|prateleira|caixa_registradora|building|wall|pole/i;

const STATIC_STRICT_EXCLUDE_RE =
  /asfalto|asphalt|patio|calcada|acostamento|terreno|terrain|piso|teto|ceiling|platibanda|faixa|juntas|porta_recepcao_aberta|lamp_|texto_|vidro_|skydome|cabo|pinheiro|bush|shrub|tree|road_|lot_pad|sidewalk|powerlines|plant_|luminaria|quadro|volcone/i;

const MARQUISE_RE = /marquise/i;
const MARQUISE_SOLID_OVERRIDE_RE = /pilar|banco|mureta|poste/i;

const VEHICLE_VFX_EXCLUDE_RE =
  /volcone|headlight|beam|cone|light|mirror|reflector|socket|helper|shadow|droplet|rain|glass_drop/i;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function extractVec3Components(value, out) {
  if (Array.isArray(value) && value.length >= 3) {
    out.x = Number(value[0]) || 0;
    out.y = Number(value[1]) || 0;
    out.z = Number(value[2]) || 0;
    return true;
  }
  if (value && typeof value === "object") {
    out.x = Number(value.x) || 0;
    out.y = Number(value.y) || 0;
    out.z = Number(value.z) || 0;
    return true;
  }
  return false;
}

function isValidBox3(box) {
  return (
    !box.isEmpty() &&
    Number.isFinite(box.min.x) &&
    Number.isFinite(box.min.y) &&
    Number.isFinite(box.min.z) &&
    Number.isFinite(box.max.x) &&
    Number.isFinite(box.max.y) &&
    Number.isFinite(box.max.z)
  );
}

function shouldExcludeByName(name) {
  if (!name) return true;
  if (STATIC_STRICT_EXCLUDE_RE.test(name)) return true;
  if (MARQUISE_RE.test(name) && !MARQUISE_SOLID_OVERRIDE_RE.test(name)) {
    return true;
  }
  return false;
}

function hasExcludedAncestor(node, stopRoot) {
  let cur = node.parent;
  while (cur && cur !== stopRoot) {
    if (cur.name && STATIC_STRICT_EXCLUDE_RE.test(cur.name)) {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

function computeMeshWorldBox(mesh, outBox) {
  const geom = mesh.geometry;
  if (!geom) return false;
  if (!geom.boundingBox) {
    geom.computeBoundingBox();
  }
  if (!geom.boundingBox || geom.boundingBox.isEmpty()) return false;
  outBox.copy(geom.boundingBox).applyMatrix4(mesh.matrixWorld);
  return isValidBox3(outBox);
}

function extractStaticColliders(setRoot, setMeta) {
  const staticBoxes = [];
  const tmpBox = new THREE.Box3();
  let colMeshCount = 0;

  // 1. Explicit Col_* meshes inside setRoot (always preferred and hidden if visible)
  if (setRoot) {
    setRoot.updateMatrixWorld(true);
    setRoot.traverse((child) => {
      if (!child.isMesh || !child.name) return;
      if (!/^Col_/i.test(child.name)) return;
      if (child.visible) {
        child.visible = false;
      }
      if (!computeMeshWorldBox(child, tmpBox)) return;
      colMeshCount += 1;
      staticBoxes.push({
        name: child.name,
        source: "col_mesh",
        minX: tmpBox.min.x,
        maxX: tmpBox.max.x,
        minY: tmpBox.min.y,
        maxY: tmpBox.max.y,
        minZ: tmpBox.min.z,
        maxZ: tmpBox.max.z,
      });
    });
  }

  // 2. Explicit declarative colliders in setMeta.colliders (catalog.json)
  if (Array.isArray(setMeta?.colliders)) {
    for (let i = 0; i < setMeta.colliders.length; i++) {
      const entry = setMeta.colliders[i];
      if (!entry || typeof entry !== "object") continue;
      const rawMinX = Number(entry.minX);
      const rawMaxX = Number(entry.maxX);
      const rawMinZ = Number(entry.minZ);
      const rawMaxZ = Number(entry.maxZ);
      if (
        !isFiniteNumber(rawMinX) ||
        !isFiniteNumber(rawMaxX) ||
        !isFiniteNumber(rawMinZ) ||
        !isFiniteNumber(rawMaxZ)
      ) {
        continue;
      }
      const rawMinY = isFiniteNumber(Number(entry.minY)) ? Number(entry.minY) : 0.0;
      const rawMaxY = isFiniteNumber(Number(entry.maxY)) ? Number(entry.maxY) : 2.6;
      const minX = Math.min(rawMinX, rawMaxX);
      const maxX = Math.max(rawMinX, rawMaxX);
      const minZ = Math.min(rawMinZ, rawMaxZ);
      const maxZ = Math.max(rawMinZ, rawMaxZ);
      const minY = Math.min(rawMinY, rawMaxY);
      const maxY = Math.max(rawMinY, rawMaxY);
      if (maxX - minX <= 1e-4 && maxZ - minZ <= 1e-4) continue;
      staticBoxes.push({
        name: entry.name || `Meta_Collider_${i}`,
        source: "meta",
        minX,
        maxX,
        minY,
        maxY,
        minZ,
        maxZ,
      });
    }
  }

  // 3. Safe automatic extraction for sets without authored Col_* meshes
  if (setRoot && colMeshCount === 0) {
    setRoot.traverse((child) => {
      if (!child.isMesh || !child.geometry) return;
      if (child.userData?.ignoreCollision === true) return;
      const name = child.name || "";
      if (shouldExcludeByName(name)) return;
      if (hasExcludedAncestor(child, setRoot)) return;
      if (!STATIC_INCLUDE_RE.test(name)) return;
      if (!computeMeshWorldBox(child, tmpBox)) return;

      const sizeX = tmpBox.max.x - tmpBox.min.x;
      const sizeZ = tmpBox.max.z - tmpBox.min.z;
      const height = tmpBox.max.y - tmpBox.min.y;
      const areaXZ = sizeX * sizeZ;

      const intersectsHumanBand = tmpBox.max.y > 0.25 && tmpBox.min.y < 1.85;
      const notGiantFloor = areaXZ < 220 || (height > 0.35 && tmpBox.min.y < 1.5);
      const nonDegenerate = Math.max(sizeX, sizeZ) > 0.02 && height > 0.02;

      if (!intersectsHumanBand || !notGiantFloor || !nonDegenerate) return;

      staticBoxes.push({
        name,
        source: "auto_mesh",
        minX: tmpBox.min.x,
        maxX: tmpBox.max.x,
        minY: tmpBox.min.y,
        maxY: tmpBox.max.y,
        minZ: tmpBox.min.z,
        maxZ: tmpBox.max.z,
      });
    });
  }

  return staticBoxes;
}

function normalizeWalkBounds(rawBounds) {
  if (!rawBounds || typeof rawBounds !== "object") return null;
  const minX = Number(rawBounds.minX);
  const maxX = Number(rawBounds.maxX);
  const minZ = Number(rawBounds.minZ);
  const maxZ = Number(rawBounds.maxZ);
  if (
    !isFiniteNumber(minX) ||
    !isFiniteNumber(maxX) ||
    !isFiniteNumber(minZ) ||
    !isFiniteNumber(maxZ)
  ) {
    return null;
  }
  return {
    minX: Math.min(minX, maxX),
    maxX: Math.max(minX, maxX),
    minZ: Math.min(minZ, maxZ),
    maxZ: Math.max(minZ, maxZ),
  };
}

function computeVehicleLocalBounds(vehicleRoot, catalogEntry = {}) {
  const inset = isFiniteNumber(Number(catalogEntry?.collisionInset))
    ? Math.max(0, Number(catalogEntry.collisionInset))
    : DEFAULT_VEHICLE_INSET;

  const explicit = catalogEntry?.collisionBox;
  if (
    explicit &&
    isFiniteNumber(Number(explicit.halfWidth)) &&
    isFiniteNumber(Number(explicit.halfLength))
  ) {
    return {
      halfWidth: Math.max(0.25, Number(explicit.halfWidth)),
      halfLength: Math.max(0.5, Number(explicit.halfLength)),
      centerOffsetX: isFiniteNumber(Number(explicit.centerOffsetX))
        ? Number(explicit.centerOffsetX)
        : 0,
      centerOffsetZ: isFiniteNumber(Number(explicit.centerOffsetZ))
        ? Number(explicit.centerOffsetZ)
        : 0,
      minY: isFiniteNumber(Number(explicit.minY)) ? Number(explicit.minY) : 0,
      maxY: isFiniteNumber(Number(explicit.maxY)) ? Number(explicit.maxY) : 1.55,
    };
  }

  const fallback = {
    halfWidth: 0.89,
    halfLength: 2.14,
    centerOffsetX: 0,
    centerOffsetZ: 0,
    minY: 0,
    maxY: 1.55,
  };

  if (!vehicleRoot) return fallback;

  vehicleRoot.updateMatrixWorld(true);
  const invRootMatrix = new THREE.Matrix4().copy(vehicleRoot.matrixWorld).invert();
  const relMatrix = new THREE.Matrix4();
  const localBox = new THREE.Box3();
  const meshBox = new THREE.Box3();

  const doorName = catalogEntry?.nodes?.doorFL || "Car_Door_FL";

  vehicleRoot.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    if (child.userData?.ignoreCollision === true) return;
    const name = child.name || "";
    if (VEHICLE_VFX_EXCLUDE_RE.test(name)) return;
    if (child.material && child.material.blending === THREE.AdditiveBlending) return;

    // Skip open door swing if registered while door is rotated open
    let cur = child;
    let skipOpenDoor = false;
    while (cur && cur !== vehicleRoot) {
      if (cur.name === doorName && Math.abs(cur.rotation?.y || 0) > 0.05) {
        skipOpenDoor = true;
        break;
      }
      cur = cur.parent;
    }
    if (skipOpenDoor) return;

    if (!child.geometry.boundingBox) {
      child.geometry.computeBoundingBox();
    }
    if (!child.geometry.boundingBox || child.geometry.boundingBox.isEmpty()) return;

    relMatrix.multiplyMatrices(invRootMatrix, child.matrixWorld);
    meshBox.copy(child.geometry.boundingBox).applyMatrix4(relMatrix);
    if (!isValidBox3(meshBox)) return;

    localBox.union(meshBox);
  });

  if (!isValidBox3(localBox)) return fallback;

  const rawHalfWidth = (localBox.max.x - localBox.min.x) * 0.5;
  const rawHalfLength = (localBox.max.z - localBox.min.z) * 0.5;

  return {
    halfWidth: Math.max(0.25, rawHalfWidth - inset),
    halfLength: Math.max(0.5, rawHalfLength - inset),
    centerOffsetX: (localBox.min.x + localBox.max.x) * 0.5,
    centerOffsetZ: (localBox.min.z + localBox.max.z) * 0.5,
    minY: localBox.min.y,
    maxY: Math.max(1.0, localBox.max.y),
  };
}

/**
 * Pure 2D circle vs AABB Minimum Translation Vector (MTV).
 * Returns true if penetrating and writes { pushX, pushZ, penetration } into outMtv.
 */
function resolveCircleVsAABB2D(cx, cz, radius, minX, maxX, minZ, maxZ, outMtv) {
  const closestX = clamp(cx, minX, maxX);
  const closestZ = clamp(cz, minZ, maxZ);
  const dx = cx - closestX;
  const dz = cz - closestZ;
  const distSq = dx * dx + dz * dz;

  if (distSq >= radius * radius) {
    return false;
  }

  if (distSq > 1e-12) {
    const dist = Math.sqrt(distSq);
    const penetration = radius - dist;
    if (penetration <= PENETRATION_EPSILON) return false;
    const invDist = 1 / dist;
    outMtv.pushX = dx * invDist * penetration;
    outMtv.pushZ = dz * invDist * penetration;
    outMtv.penetration = penetration;
    return true;
  }

  // Circle center is inside (or exactly on the border of) the AABB:
  // separate along the nearest face with deterministic tie-break order.
  const distLeft = cx - minX;
  const distRight = maxX - cx;
  const distFront = cz - minZ;
  const distBack = maxZ - cz;

  let minDist = distLeft;
  let axis = 0; // 0: -X, 1: +X, 2: -Z, 3: +Z

  if (distRight < minDist) {
    minDist = distRight;
    axis = 1;
  }
  if (distFront < minDist) {
    minDist = distFront;
    axis = 2;
  }
  if (distBack < minDist) {
    minDist = distBack;
    axis = 3;
  }

  const pushMag = minDist + radius;
  if (axis === 0) {
    outMtv.pushX = -pushMag;
    outMtv.pushZ = 0;
  } else if (axis === 1) {
    outMtv.pushX = pushMag;
    outMtv.pushZ = 0;
  } else if (axis === 2) {
    outMtv.pushX = 0;
    outMtv.pushZ = -pushMag;
  } else {
    outMtv.pushX = 0;
    outMtv.pushZ = pushMag;
  }
  outMtv.penetration = pushMag;
  return true;
}

/**
 * Pure 2D circle vs Y-rotated OBB Minimum Translation Vector (MTV).
 * Follows Three.js right-handed Y rotation:
 *   worldX =  localX * cos(yaw) + localZ * sin(yaw)
 *   worldZ = -localX * sin(yaw) + localZ * cos(yaw)
 */
function resolveCircleVsOBB2D(cx, cz, radius, vx, vz, yaw, obb, outMtv) {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  // World delta -> Vehicle local space (rotate by -yaw)
  const relX = cx - vx;
  const relZ = cz - vz;
  const localX = relX * cosY - relZ * sinY;
  const localZ = relX * sinY + relZ * cosY;

  const minX = obb.centerOffsetX - obb.halfWidth;
  const maxX = obb.centerOffsetX + obb.halfWidth;
  const minZ = obb.centerOffsetZ - obb.halfLength;
  const maxZ = obb.centerOffsetZ + obb.halfLength;

  if (!resolveCircleVsAABB2D(localX, localZ, radius, minX, maxX, minZ, maxZ, outMtv)) {
    return false;
  }

  // Vehicle local MTV -> World space (rotate by +yaw)
  const lpx = outMtv.pushX;
  const lpz = outMtv.pushZ;
  outMtv.pushX = lpx * cosY + lpz * sinY;
  outMtv.pushZ = -lpx * sinY + lpz * cosY;
  return true;
}

function lookupVehicleState(vehicleStates, id) {
  if (!vehicleStates) return null;
  if (vehicleStates instanceof Map) {
    return vehicleStates.get(id) || null;
  }
  if (typeof vehicleStates === "object" && Object.prototype.hasOwnProperty.call(vehicleStates, id)) {
    return vehicleStates[id] || null;
  }
  return null;
}

export function createWorldCollisionSystem({ setRoot = null, setMeta = {}, vehicles = [] } = {}) {
  const staticBoxes = extractStaticColliders(setRoot, setMeta);
  const walkBounds = normalizeWalkBounds(setMeta?.walkBounds);
  const vehicleColliders = new Map();

  function registerVehicle(id, vehicleRoot, catalogEntry = {}) {
    if (!id) {
      throw new Error("registerVehicle requires a non-empty vehicle id");
    }
    const bounds = computeVehicleLocalBounds(vehicleRoot, catalogEntry);
    const record = {
      id: String(id),
      name: `Vehicle_${id}`,
      root: vehicleRoot || null,
      halfWidth: bounds.halfWidth,
      halfLength: bounds.halfLength,
      centerOffsetX: bounds.centerOffsetX,
      centerOffsetZ: bounds.centerOffsetZ,
      minY: bounds.minY,
      maxY: bounds.maxY,
    };
    vehicleColliders.set(record.id, record);
    return {
      id: record.id,
      halfWidth: record.halfWidth,
      halfLength: record.halfLength,
      centerOffsetX: record.centerOffsetX,
      centerOffsetZ: record.centerOffsetZ,
      minY: record.minY,
      maxY: record.maxY,
    };
  }

  // Register initial vehicles (supports Array or Map matching scene-runner vehicleRegistry)
  if (vehicles instanceof Map) {
    for (const [vId, entry] of vehicles.entries()) {
      if (!entry) continue;
      registerVehicle(
        vId,
        entry.root || entry.vehicleRoot || null,
        entry.catalog || entry.catalogEntry || {}
      );
    }
  } else if (Array.isArray(vehicles)) {
    for (const entry of vehicles) {
      if (!entry || !entry.id) continue;
      registerVehicle(
        entry.id,
        entry.root || entry.vehicleRoot || null,
        entry.catalog || entry.catalogEntry || {}
      );
    }
  }

  function resolveCharacterPosition(posVec, options = {}) {
    const srcPos = { x: 0, y: 0, z: 0 };
    extractVec3Components(posVec, srcPos);

    const radius =
      isFiniteNumber(Number(options.radius)) && Number(options.radius) > 0
        ? Number(options.radius)
        : DEFAULT_RADIUS;
    const eyeHeight =
      isFiniteNumber(Number(options.eyeHeight)) && Number(options.eyeHeight) > 0
        ? Number(options.eyeHeight)
        : DEFAULT_EYE_HEIGHT;
    const mode = typeof options.mode === "string" ? options.mode : "idle_tense";
    const activeVehicleId = options.activeVehicleId ? String(options.activeVehicleId) : null;
    const vehicleStates = options.vehicleStates || null;

    let ignoredVehicles = null;
    if (options.ignoreVehicleIds) {
      if (options.ignoreVehicleIds instanceof Set) {
        ignoredVehicles = options.ignoreVehicleIds;
      } else if (Array.isArray(options.ignoreVehicleIds) && options.ignoreVehicleIds.length > 0) {
        ignoredVehicles = new Set(options.ignoreVehicleIds.map((v) => String(v)));
      }
    }

    const isVehicleModeExempt = Boolean(activeVehicleId && VEHICLE_EXEMPT_MODES.has(mode));

    // Character vertical span (supports both eye-level POV positions and ground-level actor feet)
    const footY = srcPos.y >= 0.35 ? Math.max(0, srcPos.y - eyeHeight) : srcPos.y;
    const headY = srcPos.y >= 0.35 ? srcPos.y + HEAD_TOP_MARGIN_Y : srcPos.y + eyeHeight + HEAD_TOP_MARGIN_Y;
    const minBlockY = footY + STEP_CLEARANCE_Y;

    let cx = srcPos.x;
    const cy = srcPos.y;
    let cz = srcPos.z;

    const hits = [];
    const hitSet = new Set();
    const mtv = { pushX: 0, pushZ: 0, penetration: 0 };
    const vehPos = { x: 0, y: 0, z: 0 };

    function recordHit(name) {
      if (!hitSet.has(name)) {
        hitSet.add(name);
        hits.push(name);
      }
    }

    const applyWalkBounds =
      Boolean(walkBounds) &&
      !options.ignoreWalkBounds &&
      mode !== "driving_cockpit" &&
      !isVehicleModeExempt;

    function clampToWalkBounds() {
      if (!applyWalkBounds) return false;
      const minBoundX = walkBounds.minX + radius;
      const maxBoundX = walkBounds.maxX - radius;
      const minBoundZ = walkBounds.minZ + radius;
      const maxBoundZ = walkBounds.maxZ - radius;

      const clampedX =
        minBoundX <= maxBoundX ? clamp(cx, minBoundX, maxBoundX) : (walkBounds.minX + walkBounds.maxX) * 0.5;
      const clampedZ =
        minBoundZ <= maxBoundZ ? clamp(cz, minBoundZ, maxBoundZ) : (walkBounds.minZ + walkBounds.maxZ) * 0.5;

      const dx = clampedX - cx;
      const dz = clampedZ - cz;
      if (Math.abs(dx) > PENETRATION_EPSILON || Math.abs(dz) > PENETRATION_EPSILON) {
        cx = clampedX;
        cz = clampedZ;
        recordHit("WalkBounds");
        return true;
      }
      return false;
    }

    // Apply walkBounds first so obstacle separation retains priority on edges
    clampToWalkBounds();

    // Up to 4 deterministic Gauss-Seidel MTV separation passes
    for (let iter = 0; iter < MAX_SOLVER_ITERATIONS; iter++) {
      let iterMoved = false;

      // A. Static world AABBs
      for (let i = 0; i < staticBoxes.length; i++) {
        const box = staticBoxes[i];
        if (box.maxY <= minBlockY || box.minY >= headY) continue;
        if (
          resolveCircleVsAABB2D(cx, cz, radius, box.minX, box.maxX, box.minZ, box.maxZ, mtv)
        ) {
          cx += mtv.pushX;
          cz += mtv.pushZ;
          iterMoved = true;
          recordHit(box.name);
        }
      }

      // B. Dynamic vehicle OBBs (rotated by live frame yaw)
      for (const [vId, veh] of vehicleColliders.entries()) {
        if (isVehicleModeExempt && vId === activeVehicleId) continue;
        if (ignoredVehicles && ignoredVehicles.has(vId)) continue;

        let vx = 0;
        let vy = 0;
        let vz = 0;
        let yaw = 0;

        const state = lookupVehicleState(vehicleStates, vId);
        if (state && extractVec3Components(state.position, vehPos)) {
          vx = vehPos.x;
          vy = vehPos.y;
          vz = vehPos.z;
          yaw = isFiniteNumber(Number(state.yaw)) ? Number(state.yaw) : 0;
        } else if (veh.root) {
          vx = veh.root.position.x;
          vy = veh.root.position.y;
          vz = veh.root.position.z;
          yaw = veh.root.rotation.y;
        } else {
          continue;
        }

        const worldMinY = vy + veh.minY;
        const worldMaxY = vy + veh.maxY;
        if (worldMaxY <= minBlockY || worldMinY >= headY) continue;

        if (resolveCircleVsOBB2D(cx, cz, radius, vx, vz, yaw, veh, mtv)) {
          cx += mtv.pushX;
          cz += mtv.pushZ;
          iterMoved = true;
          recordHit(veh.name);
        }
      }

      if (!iterMoved) {
        break;
      }
    }

    const pushDistance = Math.hypot(cx - srcPos.x, cz - srcPos.z);
    const outPosition =
      options.out && typeof options.out.set === "function"
        ? options.out.set(cx, cy, cz)
        : new THREE.Vector3(cx, cy, cz);

    return {
      position: outPosition,
      collided: hits.length > 0,
      hits,
      pushDistance,
    };
  }

  function getColliderCount() {
    return staticBoxes.length + vehicleColliders.size;
  }

  function getCollidersSummary() {
    return {
      total: staticBoxes.length + vehicleColliders.size,
      staticCount: staticBoxes.length,
      vehicleCount: vehicleColliders.size,
      walkBounds: walkBounds ? { ...walkBounds } : null,
      staticBoxes: staticBoxes.map((b) => ({
        name: b.name,
        source: b.source,
        minX: Math.round(b.minX * 1000) / 1000,
        maxX: Math.round(b.maxX * 1000) / 1000,
        minY: Math.round(b.minY * 1000) / 1000,
        maxY: Math.round(b.maxY * 1000) / 1000,
        minZ: Math.round(b.minZ * 1000) / 1000,
        maxZ: Math.round(b.maxZ * 1000) / 1000,
      })),
      vehicles: Array.from(vehicleColliders.values()).map((v) => ({
        id: v.id,
        name: v.name,
        halfWidth: Math.round(v.halfWidth * 1000) / 1000,
        halfLength: Math.round(v.halfLength * 1000) / 1000,
        centerOffsetX: Math.round(v.centerOffsetX * 1000) / 1000,
        centerOffsetZ: Math.round(v.centerOffsetZ * 1000) / 1000,
        minY: Math.round(v.minY * 1000) / 1000,
        maxY: Math.round(v.maxY * 1000) / 1000,
      })),
    };
  }

  function dispose() {
    staticBoxes.length = 0;
    vehicleColliders.clear();
  }

  return {
    registerVehicle,
    resolveCharacterPosition,
    getColliderCount,
    getCollidersSummary,
    dispose,
  };
}
