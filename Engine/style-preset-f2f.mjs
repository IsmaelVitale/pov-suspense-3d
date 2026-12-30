import * as THREE from "three/webgpu";
import {
  clamp,
  dot,
  float,
  floor,
  fract,
  length,
  mix,
  pass,
  screenUV,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";

export const F2F_DEFAULTS = {
  backgroundColor: 0x05080d,
  fogColor: 0x05080d,
  fogDensity: 0.13,
  ambientSkyColor: 0x223247,
  ambientGroundColor: 0x07090d,
  ambientIntensity: 0.14,
  exposure: 0.92,
  barrelStrength: 0.14,
  chromaStrength: 0.0045,
  colorLevels: 36.0,
  posterizeMix: 0.45,
  grainStrength: 0.055,
  vignetteStrength: 0.72,
};

export function configureF2FRenderer(renderer, width, height, overrides = {}) {
  const cfg = { ...F2F_DEFAULTS, ...overrides };

  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = cfg.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
}

export function configureF2FSceneAtmosphere(scene, overrides = {}) {
  const cfg = { ...F2F_DEFAULTS, ...overrides };

  scene.background = new THREE.Color(cfg.backgroundColor);
  scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);

  const hemiLight = new THREE.HemisphereLight(
    cfg.ambientSkyColor,
    cfg.ambientGroundColor,
    cfg.ambientIntensity
  );
  scene.add(hemiLight);

  return { hemiLight };
}

export function createF2FFlashlight(scene, options = {}) {
  const intensity = options.intensity ?? 9.5;
  const distance = options.distance ?? 24;
  const angle = options.angle ?? Math.PI * 0.22;
  const penumbra = options.penumbra ?? 0.65;
  const colorHex = options.color ?? 0xddeeff;

  const spotLight = new THREE.SpotLight(
    colorHex,
    intensity,
    distance,
    angle,
    penumbra,
    1.6
  );
  spotLight.castShadow = true;
  spotLight.shadow.mapSize.set(1024, 1024);
  spotLight.shadow.camera.near = 0.2;
  spotLight.shadow.camera.far = distance;
  spotLight.shadow.bias = -0.0005;

  const target = new THREE.Object3D();
  scene.add(spotLight);
  scene.add(target);
  spotLight.target = target;

  return {
    light: spotLight,
    target,
    baseIntensity: intensity,
  };
}

export function createF2FPracticalLight(scene, {
  position = [0, 2.4, -3],
  color = 0xff9e44,
  intensity = 3.2,
  distance = 9.0,
} = {}) {
  const light = new THREE.PointLight(color, intensity, distance, 1.8);
  light.position.set(position[0], position[1], position[2]);
  light.castShadow = false;
  scene.add(light);
  return light;
}

export function applyF2FModelStyle(rootObject, { pixelatedTextures = false } = {}) {
  rootObject.traverse((child) => {
    if (child.isSkinnedMesh) {
      child.frustumCulled = false;
    }

    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;

      const materials = Array.isArray(child.material)
        ? child.material
        : [child.material];

      for (const mat of materials) {
        if (!mat) continue;

        if ("roughness" in mat && mat.roughness < 0.55) {
          mat.roughness = 0.72;
        }
        if ("metalness" in mat && mat.metalness > 0.35) {
          mat.metalness = 0.15;
        }

        if (pixelatedTextures && mat.map) {
          mat.map.magFilter = THREE.NearestFilter;
          mat.map.minFilter = THREE.LinearMipmapLinearFilter;
          mat.map.needsUpdate = true;
        }
      }
    }
  });
}

export function createF2FPostPipeline(renderer, scene, camera, overrides = {}) {
  const cfg = { ...F2F_DEFAULTS, ...overrides };

  const uFrame = uniform(0.0);
  const uBarrelStrength = uniform(cfg.barrelStrength);
  const uChromaStrength = uniform(cfg.chromaStrength);
  const uColorLevels = uniform(cfg.colorLevels);
  const uPosterizeMix = uniform(cfg.posterizeMix);
  const uGrainStrength = uniform(cfg.grainStrength);
  const uVignetteStrength = uniform(cfg.vignetteStrength);

  const pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const colorNode = scenePass.getTextureNode("output");

  const centered = screenUV.sub(vec2(0.5, 0.5));
  const distSq = dot(centered, centered);
  const radialScale = float(1.0).add(distSq.mul(uBarrelStrength));
  const distortedUV = centered.mul(radialScale).add(vec2(0.5, 0.5));

  const chromaOffset = centered.mul(uChromaStrength);
  const uvMin = vec2(0.0, 0.0);
  const uvMax = vec2(1.0, 1.0);

  const uvR = clamp(distortedUV.add(chromaOffset), uvMin, uvMax);
  const uvG = clamp(distortedUV, uvMin, uvMax);
  const uvB = clamp(distortedUV.sub(chromaOffset), uvMin, uvMax);

  const sampleR = colorNode.sample(uvR).r;
  const sampleG = colorNode.sample(uvG).g;
  const sampleB = colorNode.sample(uvB).b;
  const rawRgb = vec3(sampleR, sampleG, sampleB);

  const quantizedRgb = floor(rawRgb.mul(uColorLevels)).div(uColorLevels);
  const retroRgb = mix(rawRgb, quantizedRgb, uPosterizeMix);

  const grainSeed = dot(
    screenUV.add(vec2(uFrame.mul(0.0131), uFrame.mul(0.0277))),
    vec2(12.9898, 78.233)
  );
  const noise = fract(sin(grainSeed).mul(43758.5453));
  const grainDelta = noise.sub(0.5).mul(uGrainStrength);

  const vigDist = length(centered);
  const vigFactor = smoothstep(0.86, 0.22, vigDist);
  const vigWeight = mix(float(1.0), vigFactor, uVignetteStrength);

  const finalRgb = clamp(
    retroRgb.add(vec3(grainDelta, grainDelta, grainDelta)).mul(vigWeight),
    vec3(0.0, 0.0, 0.0),
    vec3(1.0, 1.0, 1.0)
  );

  pipeline.outputNode = vec4(finalRgb, 1.0);

  return {
    pipeline,
    uniforms: {
      uFrame,
      uBarrelStrength,
      uChromaStrength,
      uColorLevels,
      uPosterizeMix,
      uGrainStrength,
      uVignetteStrength,
    },
    setFrame(frameIndex) {
      uFrame.value = Number(frameIndex);
    },
    setTension(tension) {
      const t = Math.max(0, Math.min(1, tension));
      uChromaStrength.value = cfg.chromaStrength + t * 0.004;
      uGrainStrength.value = cfg.grainStrength + t * 0.035;
      uVignetteStrength.value = Math.min(0.92, cfg.vignetteStrength + t * 0.14);
    },
  };
}