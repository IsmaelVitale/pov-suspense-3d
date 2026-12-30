import * as THREE from "three/webgpu";
import {
  abs,
  clamp,
  cos,
  dot,
  float,
  floor,
  fract,
  length,
  mix,
  normalLocal,
  positionLocal,
  select,
  sin,
  smoothstep,
  uniform,
  uv,
  vec2,
} from "three/tsl";

const noopRaycast = () => {};

function hash01(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function posMod(v, span) {
  return ((v % span) + span) % span;
}

function clampNum(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function resolveWeatherConfig({ weather = "dry", options = {} } = {}) {
  const mode = weather === "rain" || weather === "mist" ? weather : "dry";
  const rainIntensity =
    options.rainIntensity !== undefined
      ? clampNum(Number(options.rainIntensity), 0, 1)
      : mode === "rain"
        ? 0.75
        : 0.0;
  const groundMist =
    options.groundMist !== undefined
      ? Boolean(options.groundMist)
      : mode === "mist" || mode === "rain";
  const windshieldDrops =
    options.windshieldDrops !== undefined
      ? Boolean(options.windshieldDrops)
      : mode === "rain" && rainIntensity > 0.05;
  const insects = options.insects !== undefined ? Boolean(options.insects) : true;
  const dust = options.dust !== undefined ? Boolean(options.dust) : true;

  return {
    weather: mode,
    rainIntensity,
    groundMist,
    windshieldDrops,
    insects,
    dust,
  };
}

function buildMothWingGeometry() {
  // Minimal 2-triangle V-shaped moth silhouette (~2.6cm wingspan)
  const geo = new THREE.BufferGeometry();
  const vertices = new Float32Array([
    0.0, 0.0, 0.008,
    -0.015, 0.006, -0.004,
    0.0, 0.0, -0.01,
    0.0, 0.0, 0.008,
    0.0, 0.0, -0.01,
    0.015, 0.006, -0.004,
  ]);
  geo.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  geo.computeVertexNormals();
  return geo;
}

function createMothsSystem(scene, setMeta) {
  const lamps = Array.isArray(setMeta?.practicalLights)
    ? setMeta.practicalLights.filter((l) => l.nightOnly !== false).slice(0, 3)
    : [];

  const mothsData = [];
  let seed = 1;
  for (let lIdx = 0; lIdx < lamps.length; lIdx++) {
    const pos = lamps[lIdx].position || [0, 3.4, 0];
    const perLamp = 5;
    for (let k = 0; k < perLamp; k++) {
      seed += 1;
      mothsData.push({
        centerX: Number(pos[0]),
        centerY: Number(pos[1]) - 0.16 - hash01(seed * 1.13) * 0.55,
        centerZ: Number(pos[2]),
        radiusX: 0.22 + hash01(seed * 2.17) * 0.62,
        radiusZ: 0.22 + hash01(seed * 3.31) * 0.62,
        omega: (1.5 + hash01(seed * 4.71) * 2.1) * (hash01(seed * 5.09) > 0.5 ? 1 : -1),
        phase: hash01(seed * 6.43) * Math.PI * 2,
        bobAmp: 0.04 + hash01(seed * 7.19) * 0.09,
        bobFreq: 2.2 + hash01(seed * 8.27) * 2.4,
        flapFreq: 24.0 + hash01(seed * 9.37) * 14.0,
        scale: 0.85 + hash01(seed * 10.61) * 0.55,
      });
    }
  }

  if (mothsData.length === 0) {
    return {
      update() {},
      dispose() {},
    };
  }

  const geo = buildMothWingGeometry();
  const uOpacity = uniform(0.0);
  const mat = new THREE.MeshBasicNodeMaterial({
    color: 0xf4ecd8,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  mat.opacityNode = uOpacity;

  const inst = new THREE.InstancedMesh(geo, mat, mothsData.length);
  inst.name = "Weather_Moths_Instanced";
  inst.raycast = noopRaycast;
  inst.frustumCulled = false;
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.visible = false;
  scene.add(inst);

  const dummy = new THREE.Object3D();

  return {
    update(t, { enabled, practicalFactor, rainIntensity }) {
      const envVis = clampNum((practicalFactor - 0.35) / 0.5, 0, 1);
      const rainDamp = clampNum(1.0 - rainIntensity * 0.85, 0, 1);
      const alpha = enabled ? envVis * rainDamp * 0.82 : 0.0;
      uOpacity.value = alpha;
      inst.visible = alpha > 0.02;
      if (!inst.visible) return;

      for (let i = 0; i < mothsData.length; i++) {
        const m = mothsData[i];
        const ang = t * m.omega + m.phase;
        const x = m.centerX + Math.cos(ang) * m.radiusX + Math.sin(ang * 2.3) * 0.06;
        const z = m.centerZ + Math.sin(ang) * m.radiusZ + Math.cos(ang * 1.9) * 0.06;
        const y = m.centerY + Math.sin(t * m.bobFreq + m.phase) * m.bobAmp;

        const tangentYaw = Math.atan2(
          -Math.sin(ang) * m.radiusX * m.omega,
          Math.cos(ang) * m.radiusZ * m.omega
        );
        const flap = 0.35 + 0.65 * Math.abs(Math.sin(t * m.flapFreq + m.phase));

        dummy.position.set(x, y, z);
        dummy.rotation.set(0.15 * Math.sin(t * 6.0 + m.phase), tangentYaw, 0);
        dummy.scale.set(m.scale, m.scale * flap, m.scale);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

function createDustSystem(scene) {
  const COUNT = 72;
  const BOX_XZ = 7.5;
  const BOX_Y = 3.0;

  const particles = [];
  for (let i = 0; i < COUNT; i++) {
    const s = i + 101;
    particles.push({
      x0: hash01(s * 1.31) * BOX_XZ,
      y0: hash01(s * 2.47) * BOX_Y,
      z0: hash01(s * 3.83) * BOX_XZ,
      vx: (hash01(s * 4.19) - 0.5) * 0.14,
      vy: (hash01(s * 5.23) - 0.45) * 0.07,
      vz: (hash01(s * 6.41) - 0.5) * 0.14,
      phase: hash01(s * 7.57) * Math.PI * 2,
      scale: 0.7 + hash01(s * 8.81) * 0.85,
    });
  }

  const geo = new THREE.PlaneGeometry(0.014, 0.014);
  const uOpacity = uniform(0.0);
  const uColor = uniform(new THREE.Color(0xdce8f8));

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const dist = length(uv().sub(vec2(0.5, 0.5)));
  const disc = smoothstep(0.5, 0.1, dist);
  mat.colorNode = uColor;
  mat.opacityNode = disc.mul(uOpacity);

  const inst = new THREE.InstancedMesh(geo, mat, COUNT);
  inst.name = "Weather_Dust_Instanced";
  inst.raycast = noopRaycast;
  inst.frustumCulled = false;
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.visible = false;
  scene.add(inst);

  const dummy = new THREE.Object3D();

  return {
    update(t, camera, { enabled, practicalFactor, fogDensity }) {
      const nightVis = clampNum((practicalFactor - 0.25) / 0.65, 0, 1);
      const alpha = enabled ? (0.04 + nightVis * 0.14 + clampNum(fogDensity / 0.05, 0, 1) * 0.06) : 0.0;
      uOpacity.value = alpha;
      inst.visible = alpha > 0.01;
      if (!inst.visible) return;

      uColor.value.setHex(practicalFactor > 0.7 ? 0xd8e8ff : 0xf2e4cf);

      const cx = camera.position.x;
      const cy = camera.position.y;
      const cz = camera.position.z;

      for (let i = 0; i < COUNT; i++) {
        const p = particles[i];
        const rx = posMod(p.x0 + p.vx * t - cx, BOX_XZ) - BOX_XZ * 0.5;
        const ry = posMod(p.y0 + p.vy * t - cy, BOX_Y) - BOX_Y * 0.5;
        const rz = posMod(p.z0 + p.vz * t - cz, BOX_XZ) - BOX_XZ * 0.5;

        const wx = cx + rx + Math.sin(t * 0.9 + p.phase) * 0.06;
        const wy = Math.max(0.18, cy + ry + Math.cos(t * 0.7 + p.phase) * 0.04);
        const wz = cz + rz;

        // Avoid dust specks right inside the camera near-plane
        const dSq = rx * rx + ry * ry + rz * rz;
        const s = dSq < 0.64 ? 0.0 : p.scale;

        dummy.position.set(wx, wy, wz);
        dummy.quaternion.copy(camera.quaternion);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

function createGroundMistSystem(scene) {
  const COUNT = 20;
  const BOX_XZ = 28.0;

  const wisps = [];
  for (let i = 0; i < COUNT; i++) {
    const s = i + 301;
    wisps.push({
      x0: hash01(s * 1.43) * BOX_XZ,
      z0: hash01(s * 2.71) * BOX_XZ,
      y: 0.36 + hash01(s * 3.17) * 0.48,
      driftX: 0.22 + hash01(s * 4.53) * 0.28,
      driftZ: (hash01(s * 5.61) - 0.5) * 0.14,
      scaleX: 8.5 + hash01(s * 6.89) * 6.5,
      scaleY: 0.85 + hash01(s * 7.33) * 0.65,
      phase: hash01(s * 8.11) * Math.PI * 2,
    });
  }

  const geo = new THREE.PlaneGeometry(1.0, 1.0);
  const uOpacity = uniform(0.0);
  const uColor = uniform(new THREE.Color(0x28384c));
  const uTime = uniform(0.0);

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  });

  const uvNode = uv();
  const centered = uvNode.sub(vec2(0.5, 0.5));
  // Wide Gaussian-like soft falloff so mist sheets merge seamlessly without oval spots
  const radial = smoothstep(0.5, 0.04, length(centered));
  const softBell = radial.mul(radial).mul(radial);
  const wispA = sin(uvNode.x.mul(5.8).add(uTime.mul(0.22))).mul(0.5).add(0.5);
  const wispB = cos(uvNode.y.mul(4.2).sub(uvNode.x.mul(2.4))).mul(0.5).add(0.5);
  const softCloud = softBell.mul(mix(float(0.6), float(1.0), wispA.mul(wispB)));

  mat.colorNode = uColor;
  mat.opacityNode = softCloud.mul(uOpacity);

  const inst = new THREE.InstancedMesh(geo, mat, COUNT);
  inst.name = "Weather_GroundMist_Instanced";
  inst.raycast = noopRaycast;
  inst.renderOrder = 8;
  inst.frustumCulled = false;
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.visible = false;
  scene.add(inst);

  const dummy = new THREE.Object3D();
  const tmpCamFwd = new THREE.Vector3();
  const tmpMistNightTint = new THREE.Color(0x283a52);

  return {
    update(t, camera, { active, fogColorHex, fogDensity, practicalFactor }) {
      // Soft atmospheric ground haze (zero bright glowing puddles/blobs on asphalt)
      const alpha = active
        ? 0.085 + clampNum(fogDensity / 0.05, 0, 1) * 0.045
        : fogDensity >= 0.045
          ? 0.025
          : 0.0;
      uOpacity.value = alpha;
      uTime.value = t;
      inst.visible = alpha > 0.005;
      if (!inst.visible) return;

      // Stay tightly matched to scene fogColor so mist blends organically instead of glowing blue
      uColor.value.setHex(fogColorHex ?? 0x121e2e);
      if (practicalFactor > 0.7) {
        uColor.value.lerp(tmpMistNightTint, 0.24);
      }

      const cx = camera.position.x;
      const cz = camera.position.z;
      camera.getWorldDirection(tmpCamFwd);
      const camYaw = Math.atan2(tmpCamFwd.x, tmpCamFwd.z) + Math.PI;

      for (let i = 0; i < COUNT; i++) {
        const w = wisps[i];
        const rx = posMod(w.x0 + w.driftX * t - cx, BOX_XZ) - BOX_XZ * 0.5;
        const rz = posMod(w.z0 + w.driftZ * t - cz, BOX_XZ) - BOX_XZ * 0.5;
        const dist = Math.hypot(rx, rz);

        // Keep wide clearance around camera/car doors so no mist card ever appears right next to the window
        const nearFade = clampNum((dist - 4.6) / 3.2, 0, 1);
        const farFade = clampNum((BOX_XZ * 0.48 - dist) / 3.8, 0, 1);
        const fade = nearFade * farFade;

        dummy.position.set(cx + rx, w.y + Math.sin(t * 0.45 + w.phase) * 0.05, cz + rz);
        dummy.rotation.set(0, camYaw, 0);
        dummy.scale.set(w.scaleX * fade, w.scaleY * fade, 1.0);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

function createRainSystem(scene) {
  // 320 elongated translucent streaks (9:16 H.264/Reels compression-friendly, zero noisy confetti)
  const COUNT = 320;
  const BOX_XZ = 18.0;
  const BOX_Y = 11.0;

  const drops = [];
  for (let i = 0; i < COUNT; i++) {
    const s = i + 601;
    drops.push({
      x0: hash01(s * 1.19) * BOX_XZ,
      y0: hash01(s * 2.39) * BOX_Y,
      z0: hash01(s * 3.73) * BOX_XZ,
      speed: 9.8 + hash01(s * 4.61) * 4.2,
      windX: 1.35 + hash01(s * 5.17) * 0.55,
      lenScale: 0.75 + hash01(s * 6.29) * 0.65,
      thickScale: 0.8 + hash01(s * 7.43) * 0.45,
    });
  }

  const geo = new THREE.PlaneGeometry(0.0085, 0.48);
  const uOpacity = uniform(0.0);
  const uColor = uniform(new THREE.Color(0x94aac2));

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: true,
  });

  const uvNode = uv();
  const xSoft = smoothstep(0.5, 0.08, abs(uvNode.x.sub(0.5)));
  const ySoft = smoothstep(0.0, 0.25, uvNode.y).mul(smoothstep(1.0, 0.3, uvNode.y));
  mat.colorNode = uColor;
  mat.opacityNode = xSoft.mul(ySoft).mul(uOpacity);

  const inst = new THREE.InstancedMesh(geo, mat, COUNT);
  inst.name = "Weather_Rain_Instanced";
  inst.raycast = noopRaycast;
  inst.renderOrder = 11;
  inst.frustumCulled = false;
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.visible = false;
  scene.add(inst);

  const dummy = new THREE.Object3D();
  const tmpCamFwd = new THREE.Vector3();
  const tmpWorld = new THREE.Vector3();
  const tmpVehLocal = new THREE.Vector3();
  const vehInvPool = [];

  return {
    update(t, camera, vehicles, { rainIntensity, practicalFactor }) {
      const alpha = rainIntensity > 0.01 ? (0.16 + practicalFactor * 0.09) * rainIntensity : 0.0;
      uOpacity.value = alpha;
      inst.visible = alpha > 0.01;
      if (!inst.visible) return;

      uColor.value.setHex(practicalFactor > 0.65 ? 0x8ea4bc : 0xb8c6d4);

      const cx = camera.position.x;
      const cy = camera.position.y;
      const cz = camera.position.z;
      camera.getWorldDirection(tmpCamFwd);
      const camYaw = Math.atan2(tmpCamFwd.x, tmpCamFwd.z) + Math.PI;
      const cosYaw = Math.cos(camYaw);

      // Reuse pre-allocated inverse world matrices for vehicle cabin rain exclusion (zero per-frame alloc)
      let activeVehCount = 0;
      if (Array.isArray(vehicles)) {
        for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
          const vRoot = vehicles[vIdx];
          if (!vRoot) continue;
          if (activeVehCount >= vehInvPool.length) {
            vehInvPool.push(new THREE.Matrix4());
          }
          vehInvPool[activeVehCount].copy(vRoot.matrixWorld).invert();
          activeVehCount += 1;
        }
      }

      for (let i = 0; i < COUNT; i++) {
        const d = drops[i];
        const rx = posMod(d.x0 + d.windX * t - cx, BOX_XZ) - BOX_XZ * 0.5;
        const ry = posMod(d.y0 - d.speed * t - (cy - 1.5), BOX_Y) - 1.5;
        const rz = posMod(d.z0 - cz, BOX_XZ) - BOX_XZ * 0.5;

        const wx = cx + rx;
        const wy = cy + ry;
        const wz = cz + rz;

        let hide = false;
        // Keep near-camera clearance so drops never clip lens
        if (rx * rx + rz * rz < 1.15) {
          hide = true;
        }
        // Exclude vehicle interiors so rain never falls inside the car cabin
        if (!hide && activeVehCount > 0) {
          tmpWorld.set(wx, wy, wz);
          for (let vIdx = 0; vIdx < activeVehCount; vIdx++) {
            tmpVehLocal.copy(tmpWorld).applyMatrix4(vehInvPool[vIdx]);
            if (
              Math.abs(tmpVehLocal.x) < 1.05 &&
              Math.abs(tmpVehLocal.z) < 2.15 &&
              tmpVehLocal.y > -0.2 &&
              tmpVehLocal.y < 1.65
            ) {
              hide = true;
              break;
            }
          }
        }

        const windRight = d.windX * cosYaw;
        const rainRoll = Math.atan2(windRight, d.speed);
        dummy.position.set(wx, wy, wz);
        // Vertical billboard facing camera with yaw-coherent wind slant
        dummy.rotation.set(0, camYaw, rainRoll);
        if (hide) {
          dummy.scale.set(0, 0, 0);
        } else {
          dummy.scale.set(d.thickScale, d.lenScale, 1.0);
        }
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

function createWindshieldRaindropsMaterial({ maskLo = 0.78, maskHi = 0.86 } = {}) {
  const uTime = uniform(0.0);
  const uOpacity = uniform(0.0);
  const uDropColor = uniform(new THREE.Color(0xdceeff));

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    fog: false,
  });

  // Clean axis-aligned projection (no diagonal shear!):
  // windshield/rear glass (|normal.z| >= |normal.x|) uses pure X; side windows use pure Z
  const isFrontRear = abs(normalLocal.z).greaterThanEqual(abs(normalLocal.x));
  const gX = select(isFrontRear, positionLocal.x, positionLocal.z);
  const gY = positionLocal.y;
  const p = vec2(gX, gY);

  // Layer 1: Realistic translucent sliding water droplets (rim highlight + dark glass refraction body, never snowy white blobs)
  const gridScale = vec2(20.0, 8.5);
  const st = p.mul(gridScale);
  const colId = floor(st.x);
  const colShift = fract(sin(colId.mul(127.1)).mul(43758.5453));
  const stShifted = vec2(st.x, st.y.add(colShift.mul(5.5)));

  const cellId = floor(stShifted);
  const cellSeed = fract(sin(dot(cellId, vec2(127.1, 311.7))).mul(43758.5453));
  const cellUv = fract(stShifted).sub(vec2(0.5, 0.5));

  // Sparse realistic density (~42% of columns) so road visibility stays crystal clear
  const dropPresent = smoothstep(0.54, 0.6, cellSeed);

  // Deterministic stick-slip downward slide strictly from uTime (t = frame / 30)
  const speed = float(0.34).add(cellSeed.mul(0.46));
  const phase = uTime.mul(speed).add(cellSeed.mul(6.283));
  const slideRaw = fract(phase.mul(0.24));
  const stickSlip = slideRaw.add(sin(phase.mul(2.0)).mul(0.038));
  const dropY = float(0.42).sub(stickSlip.mul(0.84));
  const dropX = sin(cellId.y.mul(19.3).add(cellSeed.mul(11.0)))
    .mul(0.24)
    .add(sin(stickSlip.mul(9.0).add(cellSeed.mul(6.0))).mul(0.025));

  // Elongated vertical teardrop (narrow X, taller Y)
  const relX = cellUv.x.sub(dropX);
  const relY = cellUv.y.sub(dropY);
  const teardropVec = vec2(relX.mul(1.35), relY.mul(1.9));
  const dropDist = length(teardropVec);
  const dropBody = smoothstep(0.115, 0.055, dropDist).mul(dropPresent);
  // Crisp thin specular crescent strictly along the lower edge of the water drop
  const crescentDist = length(vec2(relX.mul(1.45), relY.add(0.028).mul(2.4)));
  const lowerRim = smoothstep(0.075, 0.025, crescentDist).mul(dropBody);

  // Subtle wet trail behind the sliding drop
  const trailMaskY = smoothstep(dropY, dropY.add(0.03), cellUv.y).mul(
    smoothstep(dropY.add(0.42), dropY.add(0.05), cellUv.y)
  );
  const trailWidth = smoothstep(0.028, 0.008, abs(relX));
  const trailBeads = smoothstep(0.55, 0.94, sin(cellUv.y.mul(36.0).add(cellSeed.mul(20.0))));
  const trail = trailMaskY
    .mul(trailWidth)
    .mul(mix(float(0.18), float(0.55), trailBeads))
    .mul(dropPresent)
    .mul(0.26);

  // Layer 2: Very sparse, tiny glassy micro-beads (never a snowy dotted pattern!)
  const fineSt = p.mul(vec2(38.0, 38.0));
  const fineId = floor(fineSt);
  const fineHash = fract(sin(dot(fineId, vec2(269.5, 183.3))).mul(43758.5453));
  const fineUv = fract(fineSt).sub(vec2(0.5, 0.5));
  const fineOff = vec2(
    fract(fineHash.mul(17.3)).sub(0.5).mul(0.45),
    fract(fineHash.mul(31.7)).sub(0.5).mul(0.45)
  );
  const fineDist = length(fineUv.sub(fineOff));
  const finePresent = smoothstep(0.84, 0.88, fineHash);
  const fineDrop = smoothstep(0.085, 0.03, fineDist).mul(finePresent).mul(0.22);

  // Keep drops strictly on glass above the lower dash/sill edge (pivot-independent via per-mesh bounds)
  const heightMask = smoothstep(float(maskLo), float(maskHi), positionLocal.y);
  const combinedAlpha = clamp(dropBody.mul(0.48).add(lowerRim.mul(0.42)).add(trail).add(fineDrop), 0.0, 0.85)
    .mul(heightMask)
    .mul(uOpacity);

  // Water drop body is dark translucent slate; only lower crescent catches dim specular light
  const waterBodyColor = uDropColor.mul(0.32);
  const waterRimColor = uDropColor.mul(1.15);
  const dropColor = mix(waterBodyColor, waterRimColor, clamp(lowerRim.mul(1.4), 0.0, 1.0));
  mat.colorNode = dropColor;
  mat.opacityNode = combinedAlpha;

  return {
    material: mat,
    setState({ t, opacity, colorHex }) {
      uTime.value = Number(t) || 0;
      uOpacity.value = clampNum(Number(opacity) || 0, 0, 1);
      if (colorHex !== undefined) {
        uDropColor.value.setHex(colorHex);
      }
    },
    dispose() {
      mat.dispose();
    },
  };
}

function attachVehicleRaindrops(vehicleRoots) {
  const overlays = [];
  const rainMatCache = new Map();

  for (const vRoot of vehicleRoots) {
    if (!vRoot) continue;
    const glassMeshes = [];
    vRoot.traverse((child) => {
      if (!child.isMesh || !child.material) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      const isGlass = mats.some(
        (m) => m && (m.transparent || (typeof m.opacity === "number" && m.opacity < 0.92))
      );
      if (isGlass && !/Numberplate|Badge|Decal/i.test(child.name || "")) {
        glassMeshes.push(child);
      }
    });

    for (const glass of glassMeshes) {
      let maskLo = 0.78;
      let maskHi = 0.86;
      if (glass.geometry) {
        if (!glass.geometry.boundingBox) {
          glass.geometry.computeBoundingBox();
        }
        const bb = glass.geometry.boundingBox;
        if (bb && !bb.isEmpty()) {
          const minY = bb.min.y;
          const maxY = bb.max.y;
          const h = Math.max(0.01, maxY - minY);
          if (minY < 0.5 && maxY > 1.0) {
            maskLo = 0.78;
            maskHi = 0.86;
          } else {
            maskLo = minY + h * 0.04;
            maskHi = minY + h * 0.12;
          }
        }
      }

      const matKey = `${maskLo.toFixed(3)}:${maskHi.toFixed(3)}`;
      let rainMatEntry = rainMatCache.get(matKey);
      if (!rainMatEntry) {
        rainMatEntry = createWindshieldRaindropsMaterial({ maskLo, maskHi });
        rainMatCache.set(matKey, rainMatEntry);
      }

      const overlay = new THREE.Mesh(glass.geometry, rainMatEntry.material);
      overlay.name = `${glass.name}_Raindrops`;
      overlay.raycast = noopRaycast;
      overlay.position.copy(glass.position);
      overlay.quaternion.copy(glass.quaternion);
      overlay.scale.copy(glass.scale);
      overlay.renderOrder = 14;
      overlay.castShadow = false;
      overlay.receiveShadow = false;
      overlay.visible = false;
      if (glass.parent) {
        glass.parent.add(overlay);
      } else {
        vRoot.add(overlay);
      }
      overlays.push(overlay);
    }
  }

  return {
    update(t, { enabled, rainIntensity, practicalFactor, headlightsOn }) {
      const active = enabled && rainIntensity > 0.05 && overlays.length > 0;
      const opacity = active ? (0.28 + practicalFactor * 0.14) * clampNum(rainIntensity, 0, 1) : 0.0;
      const colorHex =
        practicalFactor > 0.55 ? (headlightsOn ? 0xc2b098 : 0x8ea6be) : 0xb8c8d8;

      for (const rainMatEntry of rainMatCache.values()) {
        rainMatEntry.setState({ t, opacity, colorHex });
      }
      for (const ov of overlays) {
        ov.visible = opacity > 0.01;
      }
    },
    dispose() {
      for (const rainMatEntry of rainMatCache.values()) {
        rainMatEntry.dispose();
      }
      rainMatCache.clear();
    },
  };
}

export function createWeatherSystem(
  scene,
  {
    setMeta = null,
    vehicleRoots = [],
    initialWeather = "dry",
    initialOptions = {},
  } = {}
) {
  let lastOptions = { ...(initialOptions || {}) };
  let config = resolveWeatherConfig({
    weather: initialWeather,
    options: lastOptions,
  });

  const isExterior = (setMeta?.type || "exterior") === "exterior";
  const moths = isExterior ? createMothsSystem(scene, setMeta) : { update() {}, dispose() {} };
  const dust = createDustSystem(scene);
  const groundMist = isExterior ? createGroundMistSystem(scene) : { update() {}, dispose() {} };
  const rain = isExterior ? createRainSystem(scene) : { update() {}, dispose() {} };
  const windshieldDrops = isExterior
    ? attachVehicleRaindrops(vehicleRoots)
    : { update() {}, dispose() {} };

  return {
    get state() {
      return { ...config };
    },
    setWeather({ weather, options } = {}) {
      const weatherChanged = weather !== undefined && weather !== config.weather;
      const nextWeather = weather !== undefined ? weather : config.weather;
      if (weatherChanged) {
        lastOptions = { ...(options || {}) };
      } else {
        lastOptions = { ...lastOptions, ...(options || {}) };
      }
      config = resolveWeatherConfig({
        weather: nextWeather,
        options: lastOptions,
      });
      return this.state;
    },
    update(t, camera, { practicalFactor = 1.0, fogDensity = 0.0, fogColorHex = 0x121e2e, headlightsOn = false } = {}) {
      moths.update(t, {
        enabled: config.insects,
        practicalFactor,
        rainIntensity: config.rainIntensity,
      });
      dust.update(t, camera, {
        enabled: config.dust,
        practicalFactor,
        fogDensity,
      });
      groundMist.update(t, camera, {
        active: config.groundMist,
        fogColorHex,
        fogDensity,
        practicalFactor,
      });
      rain.update(t, camera, vehicleRoots, {
        rainIntensity: config.rainIntensity,
        practicalFactor,
      });
      windshieldDrops.update(t, {
        enabled: config.windshieldDrops,
        rainIntensity: config.rainIntensity,
        practicalFactor,
        headlightsOn,
      });
    },
    dispose() {
      moths.dispose();
      dust.dispose();
      groundMist.dispose();
      rain.dispose();
      windshieldDrops.dispose();
    },
  };
}
