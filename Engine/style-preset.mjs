import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  abs,
  clamp,
  cubeTexture,
  dot,
  equirectUV,
  float,
  floor,
  int,
  interleavedGradientNoise,
  length,
  luminance,
  min,
  mix,
  normalView,
  normalize,
  pass,
  perspectiveDepthToViewZ,
  positionLocal,
  positionViewDirection,
  pow,
  renderOutput,
  screenCoordinate,
  screenSize,
  screenUV,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { bloom } from "three/addons/tsl/display/BloomNode.js";

export const EPISODE_PRESETS = {
  madrugada_neblina: {
    label: "Madrugada com Neblina",
    mood: "night_suspense",
    timeOfDay: 2.2,
    fog: "medium",
    weather: "mist",
    weatherOptions: {
      insects: true,
      dust: true,
      groundMist: true,
      windshieldDrops: false,
    },
  },
  noite_chuvosa: {
    label: "Noite Chuvosa",
    mood: "night_suspense",
    timeOfDay: 1.25,
    fog: "subtle",
    weather: "rain",
    weatherOptions: {
      insects: false,
      dust: false,
      groundMist: true,
      windshieldDrops: true,
      rainIntensity: 0.9,
    },
  },
  fim_de_tarde_seco: {
    label: "Fim de Tarde Seco",
    mood: "dusk_golden",
    timeOfDay: 18.0,
    fog: "subtle",
    weather: "dry",
    weatherOptions: {
      insects: true,
      dust: true,
      groundMist: false,
      windshieldDrops: false,
    },
  },
  dia_claro: {
    label: "Dia Claro (Auditoria)",
    mood: "day_harsh",
    timeOfDay: 13.0,
    fog: "none",
    weather: "dry",
    weatherOptions: {
      insects: false,
      dust: true,
      groundMist: false,
      windshieldDrops: false,
    },
  },
};

export const MOOD_PRESETS = {
  day_harsh: {
    label: "Dia Claro",
    defaultHour: 13.0,
    skyZenith: 0x6b8cae,
    skyHorizon: 0xd9c7ad,
    skyGround: 0x4b463d,
    scatterColor: 0xfff1d6,
    scatterStrength: 0.38,
    environmentIntensity: 0.46,
    backgroundColor: 0xc9bca8,
    fogColor: 0xcfc3b0,
    hemiSky: 0xdbeafe,
    hemiGround: 0x5c5448,
    hemiIntensity: 0.72,
    sunColor: 0xffe4be,
    sunIntensity: 3.1,
    sunPosition: [42, 24, -28],
    exposure: 1.0,
    barrelStrength: 0.11,
    chromaStrength: 0.0024,
    colorLevels: 72.0,
    posterizeMix: 0.05,
    grainStrength: 0.009,
    vignetteStrength: 0.28,
    bloomStrength: 0.1,
    bloomRadius: 0.3,
    bloomThreshold: 1.35,
    aoStrength: 0.52,
    dofBokehScale: 0.9,
    shadowTint: [1.0, 1.0, 1.0],
    shadowLift: 0.004,
    contrast: 1.02,
    saturation: 0.96,
    ditherStrength: 1.0,
    isNight: false,
    practicalFactor: 0.0,
  },
  day_overcast: {
    label: "Dia Nublado",
    defaultHour: 11.0,
    skyZenith: 0x7d8b96,
    skyHorizon: 0xbcc4ca,
    skyGround: 0x3f4448,
    scatterColor: 0xd8e0e6,
    scatterStrength: 0.22,
    environmentIntensity: 0.44,
    backgroundColor: 0xaab4bc,
    fogColor: 0xb3bcc3,
    hemiSky: 0xd4dee6,
    hemiGround: 0x4b5157,
    hemiIntensity: 0.82,
    sunColor: 0xdde7f0,
    sunIntensity: 1.65,
    sunPosition: [26, 38, -20],
    exposure: 0.98,
    barrelStrength: 0.12,
    chromaStrength: 0.0026,
    colorLevels: 64.0,
    posterizeMix: 0.06,
    grainStrength: 0.011,
    vignetteStrength: 0.34,
    bloomStrength: 0.12,
    bloomRadius: 0.32,
    bloomThreshold: 1.3,
    aoStrength: 0.58,
    dofBokehScale: 0.95,
    shadowTint: [0.97, 0.99, 1.02],
    shadowLift: 0.006,
    contrast: 1.02,
    saturation: 0.92,
    ditherStrength: 1.0,
    isNight: false,
    practicalFactor: 0.0,
  },
  dawn_mist: {
    label: "Amanhecer",
    defaultHour: 6.25,
    skyZenith: 0x334b6b,
    skyHorizon: 0xd9946c,
    skyGround: 0x262426,
    scatterColor: 0xffa86b,
    scatterStrength: 0.62,
    environmentIntensity: 0.36,
    backgroundColor: 0x9b7968,
    fogColor: 0xa58374,
    hemiSky: 0xdcb8a2,
    hemiGround: 0x342f2e,
    hemiIntensity: 0.56,
    sunColor: 0xffb27d,
    sunIntensity: 1.85,
    sunPosition: [52, 11, -18],
    exposure: 0.98,
    barrelStrength: 0.11,
    chromaStrength: 0.0028,
    colorLevels: 60.0,
    posterizeMix: 0.07,
    grainStrength: 0.013,
    vignetteStrength: 0.38,
    bloomStrength: 0.16,
    bloomRadius: 0.34,
    bloomThreshold: 1.24,
    aoStrength: 0.62,
    dofBokehScale: 1.0,
    shadowTint: [0.96, 0.98, 1.03],
    shadowLift: 0.006,
    contrast: 1.03,
    saturation: 0.94,
    ditherStrength: 1.1,
    isNight: false,
    practicalFactor: 0.45,
  },
  dusk_golden: {
    label: "Fim de Tarde",
    defaultHour: 18.0,
    skyZenith: 0x263757,
    skyHorizon: 0xcf8b67,
    skyGround: 0x231e1f,
    scatterColor: 0xff9b5c,
    scatterStrength: 0.68,
    environmentIntensity: 0.36,
    backgroundColor: 0x866d64,
    fogColor: 0x8f776c,
    hemiSky: 0xbec0ca,
    hemiGround: 0x332d2e,
    hemiIntensity: 0.54,
    sunColor: 0xffb882,
    sunIntensity: 1.75,
    sunPosition: [-50, 10, -24],
    exposure: 0.96,
    barrelStrength: 0.11,
    chromaStrength: 0.0028,
    colorLevels: 58.0,
    posterizeMix: 0.08,
    grainStrength: 0.014,
    vignetteStrength: 0.42,
    bloomStrength: 0.14,
    bloomRadius: 0.34,
    bloomThreshold: 1.38,
    aoStrength: 0.64,
    dofBokehScale: 1.05,
    shadowTint: [0.96, 0.98, 1.04],
    shadowLift: 0.006,
    contrast: 1.03,
    saturation: 0.86,
    ditherStrength: 1.1,
    isNight: false,
    practicalFactor: 0.65,
  },
  interior_fluorescent: {
    label: "Interior Fluorescente",
    defaultHour: 22.0,
    skyZenith: 0x10161a,
    skyHorizon: 0x1a2226,
    skyGround: 0x0b0e10,
    scatterColor: 0x1c2830,
    scatterStrength: 0.0,
    environmentIntensity: 0.22,
    backgroundColor: 0x12181c,
    fogColor: 0x141b20,
    hemiSky: 0xd8f3dc,
    hemiGround: 0x1a1f24,
    hemiIntensity: 0.26,
    sunColor: 0xdbeafe,
    sunIntensity: 0.45,
    sunPosition: [4, 12, 4],
    exposure: 1.0,
    barrelStrength: 0.13,
    chromaStrength: 0.0032,
    colorLevels: 54.0,
    posterizeMix: 0.09,
    grainStrength: 0.016,
    vignetteStrength: 0.52,
    bloomStrength: 0.18,
    bloomRadius: 0.34,
    bloomThreshold: 1.38,
    aoStrength: 0.74,
    dofBokehScale: 1.1,
    shadowTint: [0.94, 1.01, 0.98],
    shadowLift: 0.012,
    contrast: 1.04,
    saturation: 0.88,
    ditherStrength: 1.2,
    isNight: false,
    practicalFactor: 1.0,
  },
  night_suspense: {
    label: "Madrugada / Noite",
    defaultHour: 2.2,
    skyZenith: 0x050912,
    skyHorizon: 0x132031,
    skyGround: 0x04070c,
    scatterColor: 0x365278,
    scatterStrength: 0.16,
    environmentIntensity: 0.24,
    backgroundColor: 0x0b1320,
    fogColor: 0x121e2e,
    hemiSky: 0x2d4363,
    hemiGround: 0x10151c,
    hemiIntensity: 0.28,
    sunColor: 0x7a9bc4,
    sunIntensity: 0.42,
    sunPosition: [-22, 32, -30],
    exposure: 1.04,
    barrelStrength: 0.11,
    chromaStrength: 0.0032,
    colorLevels: 56.0,
    posterizeMix: 0.09,
    grainStrength: 0.017,
    vignetteStrength: 0.5,
    bloomStrength: 0.16,
    bloomRadius: 0.34,
    bloomThreshold: 1.45,
    aoStrength: 0.68,
    dofBokehScale: 1.1,
    shadowTint: [0.92, 0.97, 1.06],
    shadowLift: 0.013,
    contrast: 1.04,
    saturation: 0.9,
    ditherStrength: 1.25,
    isNight: true,
    practicalFactor: 1.0,
  },
};

const TIME_OF_DAY_STOPS = [
  {
    hour: 0.0,
    skyZenith: 0x050912,
    skyHorizon: 0x132031,
    skyGround: 0x04070c,
    scatterColor: 0x365278,
    scatterStrength: 0.16,
    environmentIntensity: 0.24,
    backgroundColor: 0x0b1320,
    fogColor: 0x121e2e,
    hemiSky: 0x2d4363,
    hemiGround: 0x10151c,
    hemiIntensity: 0.28,
    sunColor: 0x7a9bc4,
    sunIntensity: 0.42,
    exposure: 1.04,
    practicalFactor: 1.0,
    chromaStrength: 0.0032,
    colorLevels: 56.0,
    posterizeMix: 0.09,
    grainStrength: 0.017,
    vignetteStrength: 0.5,
  },
  {
    hour: 4.8,
    skyZenith: 0x070d19,
    skyHorizon: 0x1a283d,
    skyGround: 0x06080c,
    scatterColor: 0x456085,
    scatterStrength: 0.2,
    environmentIntensity: 0.26,
    backgroundColor: 0x0c1420,
    fogColor: 0x152233,
    hemiSky: 0x3b5375,
    hemiGround: 0x141a22,
    hemiIntensity: 0.32,
    sunColor: 0x8aaad0,
    sunIntensity: 0.5,
    exposure: 1.02,
    practicalFactor: 0.95,
    chromaStrength: 0.0031,
    colorLevels: 58.0,
    posterizeMix: 0.09,
    grainStrength: 0.016,
    vignetteStrength: 0.48,
  },
  {
    hour: 6.3,
    skyZenith: 0x334b6b,
    skyHorizon: 0xd9946c,
    skyGround: 0x262426,
    scatterColor: 0xffa86b,
    scatterStrength: 0.62,
    environmentIntensity: 0.36,
    backgroundColor: 0x9b7968,
    fogColor: 0xa58374,
    hemiSky: 0xdcb8a2,
    hemiGround: 0x342f2e,
    hemiIntensity: 0.56,
    sunColor: 0xffb27d,
    sunIntensity: 1.85,
    exposure: 0.98,
    practicalFactor: 0.38,
    chromaStrength: 0.0028,
    colorLevels: 60.0,
    posterizeMix: 0.07,
    grainStrength: 0.013,
    vignetteStrength: 0.38,
  },
  {
    hour: 9.0,
    skyZenith: 0x6285a8,
    skyHorizon: 0xd2cabd,
    skyGround: 0x45433c,
    scatterColor: 0xffecd0,
    scatterStrength: 0.42,
    environmentIntensity: 0.44,
    backgroundColor: 0xc2b9ac,
    fogColor: 0xc8c0b4,
    hemiSky: 0xd9e6f2,
    hemiGround: 0x524e45,
    hemiIntensity: 0.7,
    sunColor: 0xffe9ca,
    sunIntensity: 2.65,
    exposure: 0.99,
    practicalFactor: 0.0,
    chromaStrength: 0.0025,
    colorLevels: 68.0,
    posterizeMix: 0.06,
    grainStrength: 0.01,
    vignetteStrength: 0.3,
  },
  {
    hour: 13.0,
    skyZenith: 0x6b8cae,
    skyHorizon: 0xd9c7ad,
    skyGround: 0x4b463d,
    scatterColor: 0xfff1d6,
    scatterStrength: 0.38,
    environmentIntensity: 0.46,
    backgroundColor: 0xc9bca8,
    fogColor: 0xcfc3b0,
    hemiSky: 0xdbeafe,
    hemiGround: 0x5c5448,
    hemiIntensity: 0.72,
    sunColor: 0xffe4be,
    sunIntensity: 3.1,
    exposure: 1.0,
    practicalFactor: 0.0,
    chromaStrength: 0.0024,
    colorLevels: 72.0,
    posterizeMix: 0.05,
    grainStrength: 0.009,
    vignetteStrength: 0.28,
  },
  {
    hour: 16.5,
    skyZenith: 0x567396,
    skyHorizon: 0xdba982,
    skyGround: 0x413933,
    scatterColor: 0xffbe7d,
    scatterStrength: 0.54,
    environmentIntensity: 0.42,
    backgroundColor: 0xb9987e,
    fogColor: 0xc09f86,
    hemiSky: 0xe3cab5,
    hemiGround: 0x4d433c,
    hemiIntensity: 0.64,
    sunColor: 0xffc68f,
    sunIntensity: 2.55,
    exposure: 0.99,
    practicalFactor: 0.1,
    chromaStrength: 0.0026,
    colorLevels: 64.0,
    posterizeMix: 0.06,
    grainStrength: 0.011,
    vignetteStrength: 0.34,
  },
  {
    hour: 18.2,
    skyZenith: 0x263757,
    skyHorizon: 0xcf8b67,
    skyGround: 0x231e1f,
    scatterColor: 0xff9b5c,
    scatterStrength: 0.68,
    environmentIntensity: 0.36,
    backgroundColor: 0x866d64,
    fogColor: 0x8f776c,
    hemiSky: 0xbec0ca,
    hemiGround: 0x332d2e,
    hemiIntensity: 0.54,
    sunColor: 0xffb882,
    sunIntensity: 1.75,
    exposure: 0.96,
    practicalFactor: 0.68,
    chromaStrength: 0.0028,
    colorLevels: 58.0,
    posterizeMix: 0.08,
    grainStrength: 0.014,
    vignetteStrength: 0.42,
  },
  {
    hour: 19.6,
    skyZenith: 0x0b1324,
    skyHorizon: 0x24344d,
    skyGround: 0x080a0f,
    scatterColor: 0x4a648a,
    scatterStrength: 0.24,
    environmentIntensity: 0.28,
    backgroundColor: 0x111b2b,
    fogColor: 0x172438,
    hemiSky: 0x3b5375,
    hemiGround: 0x141a22,
    hemiIntensity: 0.34,
    sunColor: 0x80a0c9,
    sunIntensity: 0.55,
    exposure: 1.02,
    practicalFactor: 0.96,
    chromaStrength: 0.0031,
    colorLevels: 56.0,
    posterizeMix: 0.09,
    grainStrength: 0.016,
    vignetteStrength: 0.48,
  },
  {
    hour: 21.2,
    skyZenith: 0x050912,
    skyHorizon: 0x132031,
    skyGround: 0x04070c,
    scatterColor: 0x365278,
    scatterStrength: 0.16,
    environmentIntensity: 0.24,
    backgroundColor: 0x0b1320,
    fogColor: 0x121e2e,
    hemiSky: 0x2d4363,
    hemiGround: 0x10151c,
    hemiIntensity: 0.28,
    sunColor: 0x7a9bc4,
    sunIntensity: 0.42,
    exposure: 1.04,
    practicalFactor: 1.0,
    chromaStrength: 0.0032,
    colorLevels: 56.0,
    posterizeMix: 0.09,
    grainStrength: 0.017,
    vignetteStrength: 0.5,
  },
  {
    hour: 24.0,
    skyZenith: 0x050912,
    skyHorizon: 0x132031,
    skyGround: 0x04070c,
    scatterColor: 0x365278,
    scatterStrength: 0.16,
    environmentIntensity: 0.24,
    backgroundColor: 0x0b1320,
    fogColor: 0x121e2e,
    hemiSky: 0x2d4363,
    hemiGround: 0x10151c,
    hemiIntensity: 0.28,
    sunColor: 0x7a9bc4,
    sunIntensity: 0.42,
    exposure: 1.04,
    practicalFactor: 1.0,
    chromaStrength: 0.0032,
    colorLevels: 56.0,
    posterizeMix: 0.09,
    grainStrength: 0.017,
    vignetteStrength: 0.5,
  },
];

function lerpNum(a, b, t) {
  return a + (b - a) * t;
}

function lerpHex(hexA, hexB, t) {
  const ca = new THREE.Color(hexA);
  const cb = new THREE.Color(hexB);
  ca.lerp(cb, t);
  return ca.getHex();
}

function normalizeHour(h) {
  const v = Number(h);
  if (!Number.isFinite(v)) return 12.0;
  return ((v % 24) + 24) % 24;
}

export function evaluateEnvironmentForTimeOfDay(hour) {
  const h = normalizeHour(hour);
  let prev = TIME_OF_DAY_STOPS[0];
  let next = TIME_OF_DAY_STOPS[TIME_OF_DAY_STOPS.length - 1];

  for (let i = 0; i < TIME_OF_DAY_STOPS.length - 1; i++) {
    const a = TIME_OF_DAY_STOPS[i];
    const b = TIME_OF_DAY_STOPS[i + 1];
    if (h >= a.hour && h <= b.hour) {
      prev = a;
      next = b;
      break;
    }
  }

  const span = Math.max(0.0001, next.hour - prev.hour);
  const u = Math.max(0, Math.min(1, (h - prev.hour) / span));
  const smooth = u * u * (3 - 2 * u);

  // Deterministic solar/lunar arc across the sky
  const isDayArc = h >= 5.5 && h <= 19.0;
  let sunPosition;
  if (isDayArc) {
    const dayProgress = (h - 5.5) / (19.0 - 5.5); // 0 = east horizon, 0.5 = noon, 1 = west horizon
    const elevAngle = Math.sin(dayProgress * Math.PI);
    const sx = Math.cos(dayProgress * Math.PI) * 56;
    const sy = 6 + elevAngle * 46;
    const sz = -22 - Math.sin(dayProgress * Math.PI) * 14;
    sunPosition = [sx, sy, sz];
  } else {
    const nightHour = h < 5.5 ? h + 5.0 : h - 19.0; // [0..10.5]
    const nightProgress = Math.max(0, Math.min(1, nightHour / 10.5));
    const mx = -28 + nightProgress * 44;
    const my = 22 + Math.sin(nightProgress * Math.PI) * 16;
    const mz = -30;
    sunPosition = [mx, my, mz];
  }

  const isNight = h < 5.8 || h >= 19.0;
  const practicalFactor = lerpNum(prev.practicalFactor, next.practicalFactor, smooth);

  return {
    label: `Horário ${String(Math.floor(h)).padStart(2, "0")}:${String(
      Math.floor((h % 1) * 60)
    ).padStart(2, "0")}`,
    defaultHour: h,
    skyZenith: lerpHex(prev.skyZenith, next.skyZenith, smooth),
    skyHorizon: lerpHex(prev.skyHorizon, next.skyHorizon, smooth),
    skyGround: lerpHex(prev.skyGround, next.skyGround, smooth),
    scatterColor: lerpHex(prev.scatterColor, next.scatterColor, smooth),
    scatterStrength: lerpNum(prev.scatterStrength, next.scatterStrength, smooth),
    environmentIntensity: lerpNum(prev.environmentIntensity, next.environmentIntensity, smooth),
    backgroundColor: lerpHex(prev.backgroundColor, next.backgroundColor, smooth),
    fogColor: lerpHex(prev.fogColor, next.fogColor, smooth),
    hemiSky: lerpHex(prev.hemiSky, next.hemiSky, smooth),
    hemiGround: lerpHex(prev.hemiGround, next.hemiGround, smooth),
    hemiIntensity: lerpNum(prev.hemiIntensity, next.hemiIntensity, smooth),
    sunColor: lerpHex(prev.sunColor, next.sunColor, smooth),
    sunIntensity: lerpNum(prev.sunIntensity, next.sunIntensity, smooth),
    sunPosition,
    exposure: lerpNum(prev.exposure, next.exposure, smooth),
    barrelStrength: 0.11,
    chromaStrength: lerpNum(prev.chromaStrength, next.chromaStrength, smooth),
    colorLevels: lerpNum(prev.colorLevels, next.colorLevels, smooth),
    posterizeMix: lerpNum(prev.posterizeMix, next.posterizeMix, smooth),
    grainStrength: lerpNum(prev.grainStrength, next.grainStrength, smooth),
    vignetteStrength: lerpNum(prev.vignetteStrength, next.vignetteStrength, smooth),
    bloomStrength: lerpNum(0.1, 0.16, practicalFactor),
    bloomRadius: lerpNum(0.32, 0.34, practicalFactor),
    bloomThreshold: lerpNum(1.38, 1.45, practicalFactor),
    aoStrength: lerpNum(0.58, 0.72, practicalFactor),
    dofBokehScale: lerpNum(0.95, 1.1, practicalFactor),
    shadowTint: [
      lerpNum(0.97, 0.92, practicalFactor),
      lerpNum(0.98, 0.97, practicalFactor),
      lerpNum(1.02, 1.06, practicalFactor),
    ],
    shadowLift: lerpNum(0.004, 0.013, practicalFactor),
    contrast: lerpNum(1.02, 1.04, practicalFactor),
    saturation: lerpNum(0.93, 0.9, practicalFactor),
    ditherStrength: lerpNum(1.0, 1.35, practicalFactor),
    isNight,
    practicalFactor,
  };
}

export function resolveMoodParameters({ moodId = "day_overcast", timeOfDay = null } = {}) {
  if (timeOfDay !== null && timeOfDay !== undefined && Number.isFinite(Number(timeOfDay))) {
    return evaluateEnvironmentForTimeOfDay(Number(timeOfDay));
  }
  return MOOD_PRESETS[moodId] || MOOD_PRESETS.day_overcast;
}

export function getFogDensity(fogMode, setType = "exterior") {
  if (!fogMode || fogMode === "none") {
    return 0;
  }
  if (setType === "interior") {
    if (fogMode === "subtle") return 0.025;
    if (fogMode === "medium") return 0.065;
    if (fogMode === "heavy") return 0.12;
    return 0;
  }
  if (fogMode === "subtle") return 0.0055;
  if (fogMode === "medium") return 0.032;
  if (fogMode === "heavy") return 0.052;
  return 0;
}

export function configureRenderer(renderer, width, height, moodId = "day_overcast", timeOfDay = null) {
  const mood = resolveMoodParameters({ moodId, timeOfDay });

  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = mood.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
}

function resolveNormalizedSunDir(sunPosition, out = new THREE.Vector3()) {
  if (Array.isArray(sunPosition) && sunPosition.length >= 3) {
    out.set(
      Number(sunPosition[0]) || 0,
      Number(sunPosition[1]) || 0,
      Number(sunPosition[2]) || 0
    );
  } else {
    out.set(0, 30, -25);
  }
  if (out.lengthSq() < 1e-6) {
    out.set(0, 1, 0);
  } else {
    out.normalize();
  }
  return out;
}

const HDRI_ENVIRONMENT_PATHS = {
  day: "assets/hdri/day_2k.hdr",
  dusk: "assets/hdri/dusk_2k.hdr",
  night: "assets/hdri/night_2k.hdr",
};

function smoothstepRange(edge0, edge1, x) {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const u = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return u * u * (3 - 2 * u);
}

export function computeHdriEnvironmentParams({
  mood,
  moodId = "day_overcast",
  timeOfDay = null,
} = {}) {
  let dayWeight = 0;
  let duskWeight = 0;
  let nightWeight = 0;
  let exposureMult = 1.0;
  let envIntensity = Number(mood?.environmentIntensity ?? 0.34);

  const hasNumericHour =
    timeOfDay !== null && timeOfDay !== undefined && Number.isFinite(Number(timeOfDay));

  if (hasNumericHour) {
    const h = normalizeHour(Number(timeOfDay));
    if (h < 4.8) {
      nightWeight = 1.0;
    } else if (h < 6.3) {
      const t = smoothstepRange(4.8, 6.3, h);
      nightWeight = 1.0 - t;
      duskWeight = t;
    } else if (h < 8.5) {
      const t = smoothstepRange(6.3, 8.5, h);
      duskWeight = 1.0 - t;
      dayWeight = t;
    } else if (h < 16.0) {
      dayWeight = 1.0;
    } else if (h < 18.0) {
      const t = smoothstepRange(16.0, 18.0, h);
      dayWeight = 1.0 - t;
      duskWeight = t;
    } else if (h <= 18.4) {
      duskWeight = 1.0;
    } else if (h < 20.2) {
      const t = smoothstepRange(18.4, 20.2, h);
      duskWeight = 1.0 - t;
      nightWeight = t;
    } else {
      nightWeight = 1.0;
    }
    exposureMult = 1.0;
    // Calibrated matte F2F PMREM IBL intensity for the real 2K Poly Haven HDRIs
    envIntensity = dayWeight * 0.34 + duskWeight * 0.24 + nightWeight * 0.11;
  } else {
    switch (moodId) {
      case "day_harsh":
        dayWeight = 1.0;
        exposureMult = 1.0;
        envIntensity = 0.34;
        break;
      case "day_overcast":
        dayWeight = 1.0;
        exposureMult = 0.82;
        envIntensity = 0.32;
        break;
      case "dawn_mist":
        dayWeight = 0.15;
        duskWeight = 0.85;
        exposureMult = 0.96;
        envIntensity = 0.25;
        break;
      case "dusk_golden":
        duskWeight = 1.0;
        exposureMult = 1.0;
        envIntensity = 0.24;
        break;
      case "interior_fluorescent":
        nightWeight = 1.0;
        exposureMult = 0.85;
        envIntensity = 0.16;
        break;
      case "night_suspense":
      default:
        if (mood?.isNight) {
          nightWeight = 1.0;
          exposureMult = 1.0;
          envIntensity = 0.11;
        } else {
          dayWeight = 1.0;
          exposureMult = 0.88;
          envIntensity = 0.32;
        }
        break;
    }
  }

  let dominant = "night";
  if (dayWeight >= duskWeight && dayWeight >= nightWeight) {
    dominant = "day";
  } else if (duskWeight >= nightWeight) {
    dominant = "dusk";
  }

  return {
    dayWeight,
    duskWeight,
    nightWeight,
    exposure: exposureMult,
    environmentIntensity: envIntensity,
    dominant,
  };
}

function computeHorizonFogParams(fogDensity) {
  const d = Math.max(0, Number(fogDensity) || 0);
  if (d <= 1e-6) {
    return {
      horizonBlend: 0.0,
      horizonTop: 0.12,
      upperVeil: 0.0,
    };
  }
  // Matches FogExp2 transmittance at far horizon (~260m) so ground in fog merges seamlessly into sky
  const horizonBlend = Math.min(1.0, 1.0 - Math.exp(-Math.pow(d * 260.0, 2)));
  const fogNorm = Math.max(0, Math.min(1, d / 0.052));
  const horizonTop = lerpNum(0.11, 0.42, Math.sqrt(fogNorm));
  const upperVeil = fogNorm * fogNorm * 0.34;
  return {
    horizonBlend,
    horizonTop,
    upperVeil,
  };
}

export function createProceduralSkyDome(mood, initialFogDensity = 0) {
  const skyGeo = new THREE.SphereGeometry(380, 32, 20);
  const skyMat = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });

  // 1x1 linear HalfFloat placeholder until loadHdriEnvironments() binds the real 2K Poly Haven HDRIs
  const placeholderData = new Uint16Array([0, 0, 0, 15360]);
  const placeholderTex = new THREE.DataTexture(
    placeholderData,
    1,
    1,
    THREE.RGBAFormat,
    THREE.HalfFloatType
  );
  placeholderTex.colorSpace = THREE.LinearSRGBColorSpace;
  placeholderTex.minFilter = THREE.LinearFilter;
  placeholderTex.magFilter = THREE.LinearFilter;
  placeholderTex.generateMipmaps = false;
  placeholderTex.needsUpdate = true;

  const uSkyZenith = uniform(new THREE.Color(mood.skyZenith));
  const uSkyHorizon = uniform(new THREE.Color(mood.skyHorizon));
  const uSkyGround = uniform(new THREE.Color(mood.skyGround));
  const uSunDir = uniform(resolveNormalizedSunDir(mood.sunPosition));
  const uScatterColor = uniform(
    new THREE.Color(mood.scatterColor ?? mood.sunColor ?? mood.skyHorizon)
  );
  const uScatterStrength = uniform(
    Number(mood.scatterStrength ?? (mood.isNight ? 0.16 : 0.35))
  );

  // Real HDRI SkyDome blending uniforms
  const uHdriEnabled = uniform(0.0);
  const uHdriDayWeight = uniform(mood.isNight ? 0.0 : 1.0);
  const uHdriDuskWeight = uniform(0.0);
  const uHdriNightWeight = uniform(mood.isNight ? 1.0 : 0.0);
  const uHdriExposure = uniform(1.0);

  // Smooth horizon fog fusion uniforms
  const initFogParams = computeHorizonFogParams(initialFogDensity);
  const uFogColor = uniform(new THREE.Color(mood.fogColor ?? mood.skyHorizon));
  const uFogHorizonBlend = uniform(initFogParams.horizonBlend);
  const uFogHorizonTop = uniform(initFogParams.horizonTop);
  const uFogUpperVeil = uniform(initFogParams.upperVeil);

  const viewDir = positionLocal.normalize();
  const dirY = viewDir.y;
  const upperFactor = smoothstep(0.0, 0.55, dirY);
  const lowerFactor = smoothstep(-0.18, 0.02, dirY);

  const upperGradient = mix(uSkyHorizon, uSkyZenith, upperFactor);
  const baseSky = mix(uSkyGround, upperGradient, lowerFactor);

  // Procedural fallback atmospheric scattering halo
  const sunDot = clamp(dot(viewDir, normalize(uSunDir)), 0.0, 1.0);
  const broadScatter = pow(sunDot, 4.0).mul(0.45);
  const coreHalo = pow(sunDot, 24.0).mul(0.55);
  const horizonBand = smoothstep(-0.08, 0.06, dirY).mul(smoothstep(0.75, 0.04, dirY));
  const elevationLift = smoothstep(-0.04, 0.12, dirY).mul(0.35);
  const scatterMask = clamp(horizonBand.add(elevationLift), 0.0, 1.0);
  const scatterAmount = broadScatter.add(coreHalo).mul(scatterMask).mul(uScatterStrength);
  const proceduralSky = baseSky.add(uScatterColor.mul(scatterAmount));

  // Real equirectangular HDRI sky projection (explicit level 0 prevents atan2 wrap seams)
  const skyUv = equirectUV(viewDir);
  const dayTexNode = texture(placeholderTex, skyUv, 0);
  const duskTexNode = texture(placeholderTex, skyUv, 0);
  const nightTexNode = texture(placeholderTex, skyUv, 0);

  // Per-HDRI radiance calibration (measured linear p50: day=0.345, dusk=0.935, night=0.127)
  const hdriBlended = dayTexNode.rgb
    .mul(0.96)
    .mul(uHdriDayWeight)
    .add(duskTexNode.rgb.mul(0.46).mul(uHdriDuskWeight))
    .add(nightTexNode.rgb.mul(0.14).mul(uHdriNightWeight))
    .mul(uHdriExposure);
  // Soft radiance cap keeps day_2k.hdr solar peak from blowing out HDR bloom
  const hdriClamped = min(hdriBlended, vec3(6.5, 6.5, 6.5));

  const skyRgb = mix(proceduralSky, hdriClamped, uHdriEnabled);

  // Smooth horizon fog fusion (dirY in [-0.04, uFogHorizonTop]) -> zero hard horizon seam
  const horizonT = float(1.0).sub(smoothstep(float(-0.04), uFogHorizonTop, dirY));
  const horizonCurve = pow(clamp(horizonT, 0.0, 1.0), 1.65);
  const fogMix = clamp(
    horizonCurve.mul(uFogHorizonBlend).max(uFogUpperVeil),
    0.0,
    1.0
  );

  skyMat.colorNode = mix(skyRgb, uFogColor, fogMix);

  const mesh = new THREE.Mesh(skyGeo, skyMat);
  mesh.name = "Procedural_SkyDome";
  mesh.frustumCulled = false;

  return {
    mesh,
    setHdriTextures({ day, dusk, night } = {}) {
      if (!day || !dusk || !night) return false;
      dayTexNode.value = day;
      duskTexNode.value = dusk;
      nightTexNode.value = night;
      uHdriEnabled.value = 1.0;
      return true;
    },
    setHdriWeights({ dayWeight = 0, duskWeight = 0, nightWeight = 0, exposure = 1.0 } = {}) {
      uHdriDayWeight.value = Number(dayWeight) || 0;
      uHdriDuskWeight.value = Number(duskWeight) || 0;
      uHdriNightWeight.value = Number(nightWeight) || 0;
      uHdriExposure.value = Math.max(0.01, Number(exposure) || 1.0);
    },
    setFogBlend(fogColorHex, fogDensity) {
      if (fogColorHex !== undefined && fogColorHex !== null) {
        uFogColor.value.setHex(fogColorHex);
      }
      const fp = computeHorizonFogParams(fogDensity);
      uFogHorizonBlend.value = fp.horizonBlend;
      uFogHorizonTop.value = fp.horizonTop;
      uFogUpperVeil.value = fp.upperVeil;
    },
    setColors(nextMood) {
      uSkyZenith.value.setHex(nextMood.skyZenith);
      uSkyHorizon.value.setHex(nextMood.skyHorizon);
      uSkyGround.value.setHex(nextMood.skyGround);
      resolveNormalizedSunDir(nextMood.sunPosition, uSunDir.value);
      uScatterColor.value.setHex(
        nextMood.scatterColor ?? nextMood.sunColor ?? nextMood.skyHorizon
      );
      uScatterStrength.value = Number(
        nextMood.scatterStrength ?? (nextMood.isNight ? 0.16 : 0.35)
      );
      if (nextMood.fogColor !== undefined) {
        uFogColor.value.setHex(nextMood.fogColor);
      }
    },
    dispose() {
      skyGeo.dispose();
      skyMat.dispose();
      placeholderTex.dispose();
    },
  };
}

function createProceduralEnvironmentIBL(renderer, initialMood, { setType = "exterior" } = {}) {
  if (!renderer || typeof THREE.PMREMGenerator !== "function") {
    return null;
  }
  if (typeof renderer.hasInitialized === "function" && !renderer.hasInitialized()) {
    return null;
  }

  let pmremGenerator = null;
  try {
    pmremGenerator = new THREE.PMREMGenerator(renderer);
  } catch {
    return null;
  }

  const envScene = new THREE.Scene();
  const envGeo = new THREE.SphereGeometry(20, 24, 16);
  const envMat = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });

  const uSkyZenith = uniform(new THREE.Color(initialMood.skyZenith));
  const uSkyHorizon = uniform(new THREE.Color(initialMood.skyHorizon));
  const uSkyGround = uniform(new THREE.Color(initialMood.skyGround));
  const uSunDir = uniform(resolveNormalizedSunDir(initialMood.sunPosition));
  const uScatterColor = uniform(
    new THREE.Color(initialMood.scatterColor ?? initialMood.sunColor ?? initialMood.skyHorizon)
  );
  const initScatter =
    setType === "interior"
      ? 0.0
      : Number(initialMood.scatterStrength ?? (initialMood.isNight ? 0.16 : 0.35));
  const uScatterStrength = uniform(initScatter);

  const viewDir = positionLocal.normalize();
  const dirY = viewDir.y;
  const upperFactor = smoothstep(0.0, 0.58, dirY);
  const lowerFactor = smoothstep(-0.22, 0.04, dirY);
  const upperGradient = mix(uSkyHorizon, uSkyZenith, upperFactor);
  const baseDome = mix(uSkyGround, upperGradient, lowerFactor);

  // Calibrated directional sky/sun scatter lobe for physically grounded matte IBL
  const sunDot = clamp(dot(viewDir, normalize(uSunDir)), 0.0, 1.0);
  const iblScatter = pow(sunDot, 5.0)
    .mul(0.55)
    .add(pow(sunDot, 22.0).mul(0.65))
    .mul(smoothstep(-0.08, 0.08, dirY))
    .mul(uScatterStrength);

  envMat.colorNode = baseDome.add(uScatterColor.mul(iblScatter));

  const envDome = new THREE.Mesh(envGeo, envMat);
  envDome.name = "Procedural_IBL_Dome";
  envScene.add(envDome);

  let pmremTarget = null;
  let lastBakeKey = "";
  const tmpSunDir = new THREE.Vector3();

  function buildBakeKey(mood, scatterVal) {
    resolveNormalizedSunDir(mood.sunPosition, tmpSunDir);
    const sx = Math.round(tmpSunDir.x * 100);
    const sy = Math.round(tmpSunDir.y * 100);
    const sz = Math.round(tmpSunDir.z * 100);
    const scHex = mood.scatterColor ?? mood.sunColor ?? mood.skyHorizon;
    return `${mood.skyZenith}|${mood.skyHorizon}|${mood.skyGround}|${scHex}|${Math.round(
      scatterVal * 100
    )}|${sx},${sy},${sz}`;
  }

  function update(nextMood) {
    const scatterVal =
      setType === "interior"
        ? 0.0
        : Number(nextMood.scatterStrength ?? (nextMood.isNight ? 0.16 : 0.35));
    const key = buildBakeKey(nextMood, scatterVal);
    if (key === lastBakeKey && pmremTarget) {
      return pmremTarget.texture;
    }

    uSkyZenith.value.setHex(nextMood.skyZenith);
    uSkyHorizon.value.setHex(nextMood.skyHorizon);
    uSkyGround.value.setHex(nextMood.skyGround);
    resolveNormalizedSunDir(nextMood.sunPosition, uSunDir.value);
    uScatterColor.value.setHex(
      nextMood.scatterColor ?? nextMood.sunColor ?? nextMood.skyHorizon
    );
    uScatterStrength.value = scatterVal;

    try {
      // Reuse pmremTarget so scene.environment keeps the exact same texture reference (zero shader recompile)
      pmremTarget = pmremGenerator.fromScene(envScene, 0.04, 0.1, 60, {
        size: 128,
        renderTarget: pmremTarget,
      });
      lastBakeKey = key;
      return pmremTarget.texture;
    } catch {
      return pmremTarget?.texture || null;
    }
  }

  return {
    get texture() {
      return pmremTarget?.texture || null;
    },
    update,
    dispose() {
      pmremTarget?.dispose?.();
      pmremTarget = null;
      pmremGenerator?.dispose?.();
      pmremGenerator = null;
      envGeo.dispose();
      envMat.dispose();
    },
  };
}

export function evaluateDeterministicFlicker(t, seed = 1.0) {
  const time = Number(t) || 0;
  const phase = time + seed * 1.37;
  const cycle = ((phase % 3.6) + 3.6) % 3.6;
  // Mostly steady fluorescent output (1.0) with brief eerie electrical dips
  if (cycle > 1.45 && cycle < 2.05) {
    const wave = Math.sin(phase * 47.0) * Math.cos(phase * 23.0);
    if (wave > 0.22) return 0.18;
    if (wave < -0.35) return 0.52;
    return 0.86;
  }
  if (cycle > 2.95 && cycle < 3.12) {
    return 0.34;
  }
  // Micro 60Hz hum variation (imperceptible flutter)
  return 0.96 + 0.04 * Math.sin(phase * 31.4);
}

export function createVolumetricBeamMesh({
  length: beamLen = 14.0,
  radius = 2.0,
  color = 0xfff0d4,
  opacity = 0.0,
  name = "Volumetric_Beam",
} = {}) {
  // Cone tip at origin (0,0,0), expanding smoothly along -Z
  const geo = new THREE.ConeGeometry(radius, beamLen, 24, 1, true);
  geo.translate(0, -beamLen * 0.5, 0);
  geo.rotateX(Math.PI / 2);

  const uBeamColor = uniform(new THREE.Color(color));
  const uBeamOpacity = uniform(Number(opacity) || 0.0);

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: false,
  });

  const uvNode = uv();
  // uv.y = 1 at tip, 0 at far base
  const along = float(1.0).sub(uvNode.y);
  const tipFade = smoothstep(0.0, 0.14, along);
  const endFade = pow(smoothstep(1.0, 0.04, along), 1.45);

  // Soft Fresnel edge attenuation so volumetric beam never has hard polygon silhouette
  const viewDot = abs(dot(normalize(normalView), normalize(positionViewDirection)));
  const edgeFade = pow(clamp(viewDot, 0.0, 1.0), 1.85);

  const alpha = tipFade.mul(endFade).mul(edgeFade).mul(uBeamOpacity);
  mat.colorNode = uBeamColor;
  mat.opacityNode = alpha;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.renderOrder = 12;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.visible = opacity > 0.0005;

  return {
    mesh,
    setOpacity(val) {
      const next = Math.max(0, Number(val) || 0);
      uBeamOpacity.value = next;
      mesh.visible = next > 0.0008;
    },
    setColor(hex) {
      uBeamColor.value.setHex(hex);
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

function createPracticalFogCone({
  radius = 3.2,
  height = 3.6,
  color = 0xd8f0ff,
  isOverheadCanopy = true,
  name = "Practical_FogCone",
} = {}) {
  // Overhead canopy lights get a wide soft frustum (no pointy triangle apex);
  // open-air/wall lights get an isotropic radial mist halo sphere (zero silhouette edges from any angle)
  const geo = isOverheadCanopy
    ? new THREE.CylinderGeometry(0.65, radius, height, 24, 1, true)
    : new THREE.SphereGeometry(Math.min(2.3, radius * 0.72), 20, 14);
  if (isOverheadCanopy) {
    geo.translate(0, -height * 0.5, 0);
  }

  const uColor = uniform(new THREE.Color(color));
  const uOpacity = uniform(0.0);

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: isOverheadCanopy ? THREE.DoubleSide : THREE.FrontSide,
    blending: THREE.AdditiveBlending,
    fog: false,
  });

  const viewDot = abs(dot(normalize(normalView), normalize(positionViewDirection)));
  if (isOverheadCanopy) {
    const uvNode = uv();
    const along = float(1.0).sub(uvNode.y);
    const topFade = smoothstep(0.0, 0.28, along);
    const bottomFade = pow(smoothstep(1.0, 0.05, along), 1.65);
    const edgeFade = pow(clamp(viewDot, 0.0, 1.0), 2.4);
    mat.opacityNode = topFade.mul(bottomFade).mul(edgeFade).mul(uOpacity);
  } else {
    // Smooth isotropic radial mist scattering around point source
    const radialSoft = pow(clamp(viewDot, 0.0, 1.0), 3.4);
    mat.opacityNode = radialSoft.mul(uOpacity);
  }

  mat.colorNode = uColor;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.renderOrder = 10;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.visible = false;

  return {
    mesh,
    setOpacity(val) {
      const next = Math.max(0, Number(val) || 0);
      uOpacity.value = next;
      mesh.visible = next > 0.0008;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

export function setupLightingAndAtmosphere(
  scene,
  {
    moodId = "day_overcast",
    timeOfDay = null,
    fogMode = "subtle",
    fogDensityOverride = null,
    setMeta = null,
    renderer = null,
  } = {}
) {
  let currentMoodId = moodId;
  let currentTimeOfDay = timeOfDay;
  let currentFogMode = fogMode;
  let currentFogDensityOverride = fogDensityOverride;
  let currentMood = resolveMoodParameters({ moodId: currentMoodId, timeOfDay: currentTimeOfDay });

  const setType = setMeta?.type || "exterior";
  const lastAnchor = new THREE.Vector3(0, 0, 0);

  scene.background = new THREE.Color(currentMood.backgroundColor);

  // Keep FogExp2 always attached (density=0 when off) so live fog toggling never triggers WebGPU shader recompile
  const initialFogDensity =
    currentFogDensityOverride !== null && currentFogDensityOverride !== undefined
      ? Math.max(0, Number(currentFogDensityOverride))
      : getFogDensity(currentFogMode, setType);
  const sceneFog = new THREE.FogExp2(currentMood.fogColor, initialFogDensity);
  scene.fog = sceneFog;

  let skyDomeController = null;
  if (setType === "exterior") {
    skyDomeController = createProceduralSkyDome(currentMood, initialFogDensity);
    scene.add(skyDomeController.mesh);
  }

  // Real 2K Poly Haven HDRI textures & pre-baked PMREM render targets (populated by loadHdriEnvironments())
  const hdriTextures = { day: null, dusk: null, night: null };
  const hdriPmremTargets = { day: null, dusk: null, night: null };
  let hdriEnvNode = null;
  let hdriLoaded = false;
  let hdriLoadPromise = null;
  let currentHdriParams = computeHdriEnvironmentParams({
    mood: currentMood,
    moodId: currentMoodId,
    timeOfDay: currentTimeOfDay,
  });

  // Offline deterministic procedural PMREM IBL (safe fallback until/if real HDRIs fail to load)
  const iblController = createProceduralEnvironmentIBL(renderer, currentMood, { setType });
  if (iblController) {
    const initialEnvTexture = iblController.update(currentMood);
    if (initialEnvTexture) {
      scene.environment = initialEnvTexture;
    }
  }
  const initialEnvIntensity = Number(
    currentMood.environmentIntensity ?? (currentMood.isNight ? 0.24 : 0.44)
  );
  scene.environmentIntensity = initialEnvIntensity;

  function syncHdriAndEnvironment(mood, fogDensity) {
    currentHdriParams = computeHdriEnvironmentParams({
      mood,
      moodId: currentMoodId,
      timeOfDay: currentTimeOfDay,
    });

    if (skyDomeController) {
      skyDomeController.setColors(mood);
      skyDomeController.setHdriWeights(currentHdriParams);
      skyDomeController.setFogBlend(mood.fogColor, fogDensity);
    }

    if (hdriLoaded) {
      const target = hdriPmremTargets[currentHdriParams.dominant] || hdriPmremTargets.night;
      const nextEnvTex = target?.texture || null;
      if (nextEnvTex) {
        if (hdriEnvNode) {
          hdriEnvNode.value = nextEnvTex;
          if (scene.environmentNode !== hdriEnvNode) {
            scene.environmentNode = hdriEnvNode;
          }
        }
        scene.environment = nextEnvTex;
      }
      scene.environmentIntensity = currentHdriParams.environmentIntensity;
      return;
    }

    if (iblController) {
      const nextEnvTexture = iblController.update(mood);
      if (nextEnvTexture && scene.environment !== nextEnvTexture) {
        scene.environment = nextEnvTexture;
      }
    }
    scene.environmentIntensity = Number(
      mood.environmentIntensity ?? (mood.isNight ? 0.24 : 0.44)
    );
  }

  async function loadHdriEnvironments(customPaths = null) {
    if (hdriLoaded) return true;
    if (hdriLoadPromise) return hdriLoadPromise;

    hdriLoadPromise = (async () => {
      if (!renderer || typeof THREE.PMREMGenerator !== "function") {
        return false;
      }
      if (typeof renderer.hasInitialized === "function" && !renderer.hasInitialized()) {
        return false;
      }

      const paths = { ...HDRI_ENVIRONMENT_PATHS, ...(customPaths || {}) };
      const hdrLoader = new HDRLoader();
      let pmremGen = null;

      try {
        const [dayTex, duskTex, nightTex] = await Promise.all([
          hdrLoader.loadAsync(paths.day),
          hdrLoader.loadAsync(paths.dusk),
          hdrLoader.loadAsync(paths.night),
        ]);

        const loadedMap = { day: dayTex, dusk: duskTex, night: nightTex };
        for (const tex of Object.values(loadedMap)) {
          tex.mapping = THREE.EquirectangularReflectionMapping;
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.generateMipmaps = false;
          tex.needsUpdate = true;
        }

        pmremGen = new THREE.PMREMGenerator(renderer);
        if (typeof pmremGen.compileEquirectangularShader === "function") {
          pmremGen.compileEquirectangularShader();
        }

        hdriPmremTargets.day = pmremGen.fromEquirectangular(dayTex);
        hdriPmremTargets.dusk = pmremGen.fromEquirectangular(duskTex);
        hdriPmremTargets.night = pmremGen.fromEquirectangular(nightTex);
        pmremGen.dispose();
        pmremGen = null;

        hdriTextures.day = dayTex;
        hdriTextures.dusk = duskTex;
        hdriTextures.night = nightTex;

        // Single reusable TextureNode/CubeTextureNode on scene.environmentNode -> zero shader recompile on swap
        const initDominant = computeHdriEnvironmentParams({
          mood: currentMood,
          moodId: currentMoodId,
          timeOfDay: currentTimeOfDay,
        }).dominant;
        const initPmremTex = (hdriPmremTargets[initDominant] || hdriPmremTargets.night).texture;
        hdriEnvNode = initPmremTex.isCubeTexture
          ? cubeTexture(initPmremTex)
          : texture(initPmremTex);
        scene.environmentNode = hdriEnvNode;
        scene.environment = initPmremTex;

        skyDomeController?.setHdriTextures(hdriTextures);
        hdriLoaded = true;
        syncHdriAndEnvironment(currentMood, sceneFog.density);
        return true;
      } catch {
        pmremGen?.dispose?.();
        // Clean fallback: keep procedural SkyDome & procedural PMREM IBL
        for (const key of ["day", "dusk", "night"]) {
          hdriPmremTargets[key]?.dispose?.();
          hdriPmremTargets[key] = null;
          hdriTextures[key]?.dispose?.();
          hdriTextures[key] = null;
        }
        hdriLoaded = false;
        return false;
      }
    })();

    return hdriLoadPromise;
  }

  const hemiLight = new THREE.HemisphereLight(
    currentMood.hemiSky,
    currentMood.hemiGround,
    currentMood.hemiIntensity
  );
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(currentMood.sunColor, currentMood.sunIntensity);
  sunLight.position.set(
    currentMood.sunPosition[0],
    currentMood.sunPosition[1],
    currentMood.sunPosition[2]
  );

  // Calibrated directional sun shadow frustum (tight texel density + anti-acne bias/normalBias for 13h & 18h)
  if (setType === "exterior") {
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 135;
    const d = 30;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.camera.updateProjectionMatrix();
    sunLight.shadow.bias = -0.00065;
    sunLight.shadow.normalBias = 0.068;
    sunLight.shadow.radius = 1.6;
  }
  let useSunShadow = !currentMood.isNight && setType === "exterior";
  sunLight.castShadow = useSunShadow;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Instantiate all set practical lights once; modulate intensity dynamically by practicalFactor + deterministic flicker
  const practicalLightEntries = [];
  const setEmissiveEntries = [];
  const clonedEmissiveMaterials = [];
  let lastEvalTime = 0;

  if (Array.isArray(setMeta?.practicalLights)) {
    for (let i = 0; i < setMeta.practicalLights.length; i++) {
      const spec = setMeta.practicalLights[i];
      const baseIntensity = Number(spec.intensity ?? 2.2);
      const factor = spec.nightOnly ? (currentMood.practicalFactor ?? (currentMood.isNight ? 1 : 0)) : 1.0;
      const pColor = spec.color || 0xff9e44;
      const pLight = new THREE.PointLight(
        pColor,
        baseIntensity * factor,
        spec.distance ?? 12.0,
        1.8
      );
      const pos = spec.position || [0, 2.5, 0];
      pLight.position.set(pos[0], pos[1], pos[2]);
      pLight.castShadow = false;
      // Keep practical lights always visible for WebGPU LightsNode pipeline stability; toggle strictly via intensity
      pLight.visible = true;
      pLight.name = spec.name || "Practical_Light";
      scene.add(pLight);

      // Soft atmospheric fog-scatter volume only for overhead fixtures (or explicit fogHalo: true)
      // Avoids floating orbs in open air on lights without a visible bulb/hood (e.g., road_sign)
      const isOverheadCanopy = /canopy|ceiling|overhead|fluor/i.test(spec.name || "");
      const wantsFogHalo = spec.fogHalo !== undefined ? Boolean(spec.fogHalo) : isOverheadCanopy;
      let fogCone = null;
      if (wantsFogHalo) {
        fogCone = createPracticalFogCone({
          radius: Math.min(3.4, (spec.distance ?? 14.0) * 0.2),
          height: Math.max(2.2, pos[1] - 0.15),
          color: pColor,
          isOverheadCanopy,
          name: `FogCone_${spec.name || i}`,
        });
        fogCone.mesh.position.set(pos[0], pos[1], pos[2]);
        scene.add(fogCone.mesh);
      }

      practicalLightEntries.push({
        name: spec.name || `practical_${i}`,
        light: pLight,
        fogCone,
        isOverheadCanopy,
        baseIntensity,
        nightOnly: Boolean(spec.nightOnly),
        flicker: Boolean(spec.flicker),
        flickerSeed: i + 1.0,
        currentFlickerMult: 1.0,
      });
    }
  }

  function updatePracticalAndEmissiveOutputs(t = lastEvalTime) {
    lastEvalTime = Number(t) || 0;
    const practicalFactor =
      currentMood.practicalFactor ?? (currentMood.isNight ? 1.0 : 0.0);
    const fogScatter = Math.max(0, Math.min(1, sceneFog.density / 0.048));

    for (const entry of practicalLightEntries) {
      const baseFactor = entry.nightOnly ? practicalFactor : 1.0;
      const flickMult =
        entry.flicker && baseFactor > 0.1
          ? evaluateDeterministicFlicker(lastEvalTime, entry.flickerSeed)
          : 1.0;
      entry.currentFlickerMult = flickMult;

      const targetIntensity = entry.baseIntensity * baseFactor * flickMult;
      entry.light.intensity = targetIntensity;

      // Subtle atmospheric mist halo under overhead practical lights (0 in clear air, unmistakable in heavy fog)
      if (entry.fogCone) {
        const coneStrength = entry.isOverheadCanopy ? 0.1 : 0.055;
        const coneOpacity = baseFactor * fogScatter * coneStrength * flickMult;
        entry.fogCone.setOpacity(coneOpacity);
      }
    }

    for (const em of setEmissiveEntries) {
      const flickMult =
        em.flickerEntry && practicalFactor > 0.1
          ? (em.flickerEntry.currentFlickerMult ?? 1.0)
          : 1.0;
      // Turn off emissive fixtures cleanly in daylight (practicalFactor = 0), light up at dusk/night
      const nextIntensity = em.baseEmissiveIntensity * practicalFactor * flickMult;
      em.material.emissiveIntensity = nextIntensity;
    }
  }

  function bindSetEmissiveLamps(setRoot) {
    if (!setRoot) return;
    setRoot.updateMatrixWorld(true);

    const emissiveBindings = [];
    const usersByMat = new Map();
    const tmpBox = new THREE.Box3();

    setRoot.traverse((child) => {
      if (!child.isMesh || !child.material) return;
      const isArray = Array.isArray(child.material);
      const mats = isArray ? child.material : [child.material];

      let worldCenter = null;
      for (let mIdx = 0; mIdx < mats.length; mIdx++) {
        const mat = mats[mIdx];
        if (!mat || !mat.emissive) continue;
        const emSum = mat.emissive.r + mat.emissive.g + mat.emissive.b;
        if (emSum <= 0.05) continue;

        if (!worldCenter) {
          worldCenter = new THREE.Vector3();
          if (child.geometry) {
            if (!child.geometry.boundingBox) {
              child.geometry.computeBoundingBox();
            }
            if (child.geometry.boundingBox && !child.geometry.boundingBox.isEmpty()) {
              tmpBox.copy(child.geometry.boundingBox).applyMatrix4(child.matrixWorld);
              tmpBox.getCenter(worldCenter);
            } else {
              child.getWorldPosition(worldCenter);
            }
          } else {
            child.getWorldPosition(worldCenter);
          }
        }

        const binding = {
          mesh: child,
          mat,
          matIndex: mIdx,
          isArray,
          baseEmissiveIntensity: Number(mat.emissiveIntensity ?? 1.0),
          worldPos: worldCenter,
        };
        emissiveBindings.push(binding);

        if (!usersByMat.has(mat)) {
          usersByMat.set(mat, []);
        }
        usersByMat.get(mat).push(binding);
      }
    });

    const pairedBindings = new Set();
    const seenMaterials = new Set();

    // Spatially pair each flickering practical light to its nearest emissive fixture mesh
    for (let pIdx = 0; pIdx < practicalLightEntries.length; pIdx++) {
      const pEntry = practicalLightEntries[pIdx];
      if (!pEntry.flicker) continue;

      let bestBinding = null;
      let bestDistSq = Infinity;
      for (const binding of emissiveBindings) {
        if (pairedBindings.has(binding)) continue;
        const distSq = binding.worldPos.distanceToSquared(pEntry.light.position);
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestBinding = binding;
        }
      }

      if (!bestBinding) continue;
      pairedBindings.add(bestBinding);

      const sharedUsers = usersByMat.get(bestBinding.mat) || [];
      let targetMat = bestBinding.mat;
      if (sharedUsers.length > 1) {
        targetMat = bestBinding.mat.clone();
        if (bestBinding.isArray) {
          bestBinding.mesh.material[bestBinding.matIndex] = targetMat;
        } else {
          bestBinding.mesh.material = targetMat;
        }
        clonedEmissiveMaterials.push(targetMat);
      } else {
        seenMaterials.add(targetMat);
      }

      setEmissiveEntries.push({
        material: targetMat,
        baseEmissiveIntensity: bestBinding.baseEmissiveIntensity,
        flickerLightIndex: pIdx,
        flickerEntry: pEntry,
      });
    }

    // Register remaining non-flickering emissive materials once each
    for (const binding of emissiveBindings) {
      if (pairedBindings.has(binding)) continue;
      if (seenMaterials.has(binding.mat)) continue;
      seenMaterials.add(binding.mat);
      setEmissiveEntries.push({
        material: binding.mat,
        baseEmissiveIntensity: binding.baseEmissiveIntensity,
        flickerLightIndex: -1,
        flickerEntry: null,
      });
    }

    updatePracticalAndEmissiveOutputs(lastEvalTime);
  }

  function updateSunAnchor(anchorWorldPos) {
    if (!anchorWorldPos) return;
    lastAnchor.copy(anchorWorldPos);

    if (skyDomeController) {
      skyDomeController.mesh.position.set(anchorWorldPos.x, 0, anchorWorldPos.z);
    }

    if (!useSunShadow) {
      sunLight.target.position.set(0, 0, 0);
      sunLight.position.set(
        currentMood.sunPosition[0],
        currentMood.sunPosition[1],
        currentMood.sunPosition[2]
      );
      sunLight.target.updateMatrixWorld();
      return;
    }

    sunLight.target.position.set(anchorWorldPos.x, 0, anchorWorldPos.z);
    sunLight.position.set(
      anchorWorldPos.x + currentMood.sunPosition[0],
      currentMood.sunPosition[1],
      anchorWorldPos.z + currentMood.sunPosition[2]
    );
    sunLight.target.updateMatrixWorld();
  }

  function applyEnvironment({
    moodId: nextMoodId,
    timeOfDay: nextTimeOfDay,
    fogMode: nextFogMode,
    fogDensityOverride: nextFogDensityOverride,
  } = {}) {
    if (nextMoodId !== undefined) currentMoodId = nextMoodId;
    if (nextTimeOfDay !== undefined) currentTimeOfDay = nextTimeOfDay;
    if (nextFogMode !== undefined) currentFogMode = nextFogMode;
    if (nextFogDensityOverride !== undefined) currentFogDensityOverride = nextFogDensityOverride;

    currentMood = resolveMoodParameters({
      moodId: currentMoodId,
      timeOfDay: currentTimeOfDay,
    });

    scene.background.setHex(currentMood.backgroundColor);

    const resolvedDensity =
      currentFogDensityOverride !== null && currentFogDensityOverride !== undefined
        ? Math.max(0, Number(currentFogDensityOverride))
        : getFogDensity(currentFogMode, setType);
    sceneFog.color.setHex(currentMood.fogColor);
    sceneFog.density = resolvedDensity;

    syncHdriAndEnvironment(currentMood, resolvedDensity);

    hemiLight.color.setHex(currentMood.hemiSky);
    hemiLight.groundColor.setHex(currentMood.hemiGround);
    hemiLight.intensity = currentMood.hemiIntensity;

    sunLight.color.setHex(currentMood.sunColor);
    sunLight.intensity = currentMood.sunIntensity;
    useSunShadow = !currentMood.isNight && setType === "exterior";
    sunLight.castShadow = useSunShadow;
    updateSunAnchor(lastAnchor);

    updatePracticalAndEmissiveOutputs(lastEvalTime);

    if (renderer) {
      renderer.toneMappingExposure = currentMood.exposure;
    }

    return {
      moodId: currentMoodId,
      timeOfDay: currentTimeOfDay,
      fogMode: currentFogMode,
      fogDensity: resolvedDensity,
      mood: currentMood,
      shouldFlashlightCastShadow: currentMood.isNight || setType === "interior",
    };
  }

  const controller = {
    get mood() {
      return currentMood;
    },
    get state() {
      return {
        moodId: currentMoodId,
        timeOfDay: currentTimeOfDay,
        fogMode: currentFogMode,
        fogDensity: sceneFog.density,
        isNight: currentMood.isNight,
        shouldFlashlightCastShadow: currentMood.isNight || setType === "interior",
        practicalFactor: currentMood.practicalFactor ?? (currentMood.isNight ? 1.0 : 0.0),
        environmentIntensity: scene.environmentIntensity,
        hasEnvironmentIBL: Boolean((hdriLoaded || iblController) && scene.environment),
        hasHdriEnvironment: hdriLoaded,
        hdriDominant: currentHdriParams.dominant,
        label: currentMood.label,
      };
    },
    skyDome: skyDomeController?.mesh || null,
    hemiLight,
    sunLight,
    practicalLights: practicalLightEntries.map((e) => e.light),
    loadHdriEnvironments,
    bindSetEmissiveLamps,
    updateForTime: updatePracticalAndEmissiveOutputs,
    updateSunAnchor,
    applyEnvironment,
    dispose() {
      if (hdriEnvNode && scene.environmentNode === hdriEnvNode) {
        scene.environmentNode = null;
      }
      hdriEnvNode = null;
      for (const key of ["day", "dusk", "night"]) {
        if (hdriPmremTargets[key] && scene.environment === hdriPmremTargets[key].texture) {
          scene.environment = null;
        }
        hdriPmremTargets[key]?.dispose?.();
        hdriPmremTargets[key] = null;
        hdriTextures[key]?.dispose?.();
        hdriTextures[key] = null;
      }
      hdriLoaded = false;
      if (iblController) {
        if (scene.environment && scene.environment === iblController.texture) {
          scene.environment = null;
        }
        iblController.dispose();
      }
      skyDomeController?.dispose();
      for (const entry of practicalLightEntries) {
        entry.fogCone?.dispose?.();
      }
      for (const mat of clonedEmissiveMaterials) {
        mat.dispose?.();
      }
    },
  };

  return controller;
}

export const setupAtmosphere = setupLightingAndAtmosphere;

export function createFlashlight(scene, { castShadow = true } = {}) {
  const spotLight = new THREE.SpotLight(
    0xe6f2ff,
    0.0,
    32,
    Math.PI * 0.21,
    0.72,
    1.65
  );
  spotLight.shadow.mapSize.set(1024, 1024);
  spotLight.shadow.camera.near = 0.2;
  spotLight.shadow.camera.far = 32;
  spotLight.shadow.bias = -0.00015;
  spotLight.shadow.normalBias = 0.02;
  spotLight.shadow.radius = 2.2;
  spotLight.castShadow = castShadow;

  const target = new THREE.Object3D();
  target.name = "POV_Flashlight_Target";
  scene.add(spotLight);
  scene.add(target);
  spotLight.target = target;

  // Deterministic volumetric beam cone slicing through night mist
  const beam = createVolumetricBeamMesh({
    length: 11.5,
    radius: 1.55,
    color: 0xd8ecff,
    opacity: 0.0,
    name: "POV_Flashlight_VolumetricBeam",
  });
  scene.add(beam.mesh);

  const tmpLookMat = new THREE.Matrix4();
  const tmpUp = new THREE.Vector3(0, 1, 0);

  return {
    light: spotLight,
    target,
    beam,
    setCastShadow(enabled) {
      spotLight.castShadow = Boolean(enabled);
    },
    setState({
      enabled,
      origin,
      lookAt,
      intensity = 11.0,
      flickerValue = 1.0,
      practicalFactor = 1.0,
      fogDensity = 0.0,
    }) {
      // Turn flashlight beam off cleanly in bright daylight; fade in smoothly from dusk -> night
      const envScale = Math.max(0, Math.min(1, (practicalFactor - 0.35) / 0.55));
      const finalIntensity = enabled ? intensity * flickerValue * envScale : 0;

      if (finalIntensity <= 0.02) {
        spotLight.intensity = 0;
        beam.setOpacity(0);
        return;
      }

      spotLight.intensity = finalIntensity;
      spotLight.position.copy(origin);
      target.position.copy(lookAt);
      target.updateMatrixWorld();

      // Orient volumetric cone from flashlight lens strictly toward lookAt target
      beam.mesh.position.copy(origin);
      tmpLookMat.lookAt(origin, lookAt, tmpUp);
      beam.mesh.quaternion.setFromRotationMatrix(tmpLookMat);
      beam.mesh.updateMatrixWorld();

      const fogScatter = Math.max(0, Math.min(1, Number(fogDensity || 0) / 0.045));
      const beamAlpha = envScale * flickerValue * (0.014 + fogScatter * 0.095);
      beam.setOpacity(beamAlpha);
    },
    dispose() {
      beam.dispose();
    },
  };
}

export function applyF2FModelStyle(rootObject, { isVehicle = false } = {}) {
  rootObject.traverse((child) => {
    if (child.isSkinnedMesh) {
      child.frustumCulled = false;
    }

    if (child.isMesh) {
      const materials = Array.isArray(child.material)
        ? child.material
        : [child.material];

      let isTransparentGlass = false;
      for (const mat of materials) {
        if (!mat) continue;
        if (mat.transparent || (typeof mat.opacity === "number" && mat.opacity < 0.92)) {
          isTransparentGlass = true;
          // Prevent distracting bright specular point-light orbs on car windshield/windows
          if (isVehicle) {
            if ("roughness" in mat) mat.roughness = 0.85;
            if ("metalness" in mat) mat.metalness = 0.0;
          }
          continue;
        }

        if (!isVehicle) {
          if ("roughness" in mat && mat.roughness < 0.62) {
            mat.roughness = 0.74;
          }
          if ("metalness" in mat && mat.metalness > 0.25) {
            mat.metalness = 0.14;
          }
        } else {
          if ("roughness" in mat && mat.roughness < 0.28) {
            mat.roughness = 0.34;
          }
        }
      }

      child.castShadow = !isTransparentGlass;
      child.receiveShadow = !isTransparentGlass;
    }
  });
}

export function createPostPipeline(
  renderer,
  scene,
  camera,
  moodId = "day_overcast",
  timeOfDay = null,
  postOptions = {}
) {
  let activeMood = resolveMoodParameters({ moodId, timeOfDay });
  let lastTension = 0;
  let lastFocusState = {
    phoneFocus: 0,
    lookDistance: 8.0,
    freeCamEnabled: false,
  };

  const aoEnabled = postOptions?.ao?.enabled !== false;
  const dofEnabled = postOptions?.dof?.enabled !== false;
  const bloomEnabled = postOptions?.bloom?.enabled !== false;
  const motionBlurEnabled = Boolean(postOptions?.motionBlur?.enabled);

  const motionBlurSamples = Math.max(
    2,
    Math.min(16, Math.round(Number(postOptions?.motionBlur?.samples ?? 8)))
  );
  let lastMotionBlurState = {
    velocity: Array.isArray(postOptions?.motionBlur?.velocity)
      ? [
          Number(postOptions.motionBlur.velocity[0]) || 0,
          Number(postOptions.motionBlur.velocity[1]) || 0,
        ]
      : [0, 0],
    radial: Math.max(0, Math.min(1.5, Number(postOptions?.motionBlur?.radialStrength ?? 0.0) || 0)),
    strength: Math.max(0, Math.min(2.0, Number(postOptions?.motionBlur?.strength ?? 0.35) || 0)),
  };

  const uFrame = uniform(0.0);
  const uBarrelStrength = uniform(activeMood.barrelStrength ?? 0.11);
  const uChromaStrength = uniform(activeMood.chromaStrength ?? 0.003);
  const uColorLevels = uniform(activeMood.colorLevels ?? 52.0);
  const uPosterizeMix = uniform(activeMood.posterizeMix ?? 0.18);
  const uGrainStrength = uniform(activeMood.grainStrength ?? 0.032);
  const uVignetteStrength = uniform(activeMood.vignetteStrength ?? 0.4);
  const uDitherStrength = uniform(
    postOptions?.dither?.strength ?? activeMood.ditherStrength ?? 1.2
  );

  // Color grading uniforms (F2F matte night/day calibration)
  const initTint = activeMood.shadowTint || [1.0, 1.0, 1.0];
  const uShadowTint = uniform(new THREE.Vector3(initTint[0], initTint[1], initTint[2]));
  const uShadowLift = uniform(activeMood.shadowLift ?? 0.01);
  const uContrast = uniform(activeMood.contrast ?? 1.03);
  const uSaturation = uniform(activeMood.saturation ?? 0.92);

  // AO, DoF & Bloom uniforms
  const uAoStrength = uniform(
    aoEnabled ? Number(postOptions?.ao?.strength ?? activeMood.aoStrength ?? 0.68) : 0.0
  );
  const uFocusDistance = uniform(8.0);
  const uFocalLength = uniform(18.0);
  const uBokehScale = uniform(
    dofEnabled ? Number(postOptions?.dof?.bokehScale ?? activeMood.dofBokehScale ?? 1.0) * 0.55 : 0.0
  );
  const uBloomStrength = uniform(
    bloomEnabled ? Number(postOptions?.bloom?.strength ?? activeMood.bloomStrength ?? 0.24) : 0.0
  );
  const uBloomRadius = uniform(
    Number(postOptions?.bloom?.radius ?? activeMood.bloomRadius ?? 0.4)
  );
  const uBloomThreshold = uniform(
    Number(postOptions?.bloom?.threshold ?? activeMood.bloomThreshold ?? 0.85)
  );

  // Optional deterministic Motion Blur uniforms (allocated only when explicitly enabled)
  const uMotionVelocity = motionBlurEnabled
    ? uniform(new THREE.Vector2(lastMotionBlurState.velocity[0], lastMotionBlurState.velocity[1]))
    : null;
  const uMotionRadial = motionBlurEnabled ? uniform(lastMotionBlurState.radial) : null;
  const uMotionBlurStrength = motionBlurEnabled ? uniform(lastMotionBlurState.strength) : null;
  const uMotionMaxBlur = motionBlurEnabled
    ? uniform(Math.max(0.001, Math.min(0.08, Number(postOptions?.motionBlur?.maxBlur ?? 0.025))))
    : null;

  const pipeline = new THREE.RenderPipeline(renderer);
  // Control HDR -> ACES Filmic -> sRGB explicitly via renderOutput() before lens/grain/dither
  pipeline.outputColorTransform = false;

  const scenePass = pass(scene, camera);
  const sceneColorNode = scenePass.getTextureNode("output");
  const sceneDepthNode = scenePass.getTextureNode("depth");

  // Stage 1: Deterministic Screen-Space Ambient Occlusion (GTAO, half-res, zero temporal state)
  let aoPass = null;
  let aoTexNode = null;

  if (aoEnabled) {
    aoPass = ao(sceneDepthNode, null, camera);
    aoPass.useTemporalFiltering = false; // Mandatory for max_diff === 0
    aoPass.resolutionScale = 0.5;
    aoPass.samples.value = Number(postOptions?.ao?.samples ?? 8);
    aoPass.radius.value = Number(postOptions?.ao?.radius ?? 0.55);
    aoPass.thickness.value = Number(postOptions?.ao?.thickness ?? 0.35);
    aoPass.scale.value = Number(postOptions?.ao?.scale ?? 1.15);
    aoTexNode = aoPass.getTextureNode();
  }

  // Stage 2: Contained HDR Bloom (reads scenePass directly; only bright lights/screens/headlights)
  let bloomPass = null;
  if (bloomEnabled) {
    bloomPass = bloom(sceneColorNode, uBloomStrength, uBloomRadius, uBloomThreshold);
  }

  // Stage 3: POV optical barrel distortion + edge chromatic aberration (in HDR linear space)
  const centered = screenUV.sub(vec2(0.5, 0.5));
  const distSq = dot(centered, centered);
  // Zoom-compensate barrel distortion so UVs never exceed [0, 1] and never smear screen edges
  const zoomComp = float(1.0).div(float(1.0).add(uBarrelStrength.mul(0.52)));
  const radialScale = float(1.0).add(distSq.mul(uBarrelStrength)).mul(zoomComp);
  const distortedUV = centered.mul(radialScale).add(vec2(0.5, 0.5));

  const chromaOffset = centered.mul(distSq.mul(2.4)).mul(uChromaStrength);
  const uvMin = vec2(0.0, 0.0);
  const uvMax = vec2(1.0, 1.0);

  const uvR = clamp(distortedUV.add(chromaOffset), uvMin, uvMax);
  const uvG = clamp(distortedUV, uvMin, uvMax);
  const uvB = clamp(distortedUV.sub(chromaOffset), uvMin, uvMax);

  const sampleR = sceneColorNode.sample(uvR).r;
  const sampleG = sceneColorNode.sample(uvG).g;
  const sampleB = sceneColorNode.sample(uvB).b;
  let hdrRgb = vec3(sampleR, sampleG, sampleB);

  // Optional Stage 3b: On-demand deterministic directional/radial motion blur (off by default)
  if (motionBlurEnabled) {
    const baseMbRgb = hdrRgb;
    const rawVel = uMotionVelocity.add(centered.mul(uMotionRadial)).mul(uMotionBlurStrength);
    const velLen = length(rawVel);
    const clampedScale = min(velLen, uMotionMaxBlur).div(velLen.max(0.00001));
    const blurVel = rawVel.mul(clampedScale);

    const fSamples = float(motionBlurSamples);
    const halfSpan = fSamples.sub(1.0).mul(0.5);
    const tapStep = fSamples.sub(1.0).max(1.0);

    hdrRgb = Fn(() => {
      const outColor = baseMbRgb.toVar();
      If(velLen.greaterThan(0.0004), () => {
        const mbAccum = vec3(0.0, 0.0, 0.0).toVar();
        Loop(
          { start: int(0), end: int(motionBlurSamples), type: "int", condition: "<" },
          ({ i }) => {
            const tapOffset = blurVel.mul(float(i).sub(halfSpan).div(tapStep));
            const tapUv = clamp(uvG.add(tapOffset), uvMin, uvMax);
            // Explicit mip level 0 for WGSL uniformity inside non-uniform control flow
            mbAccum.addAssign(sceneColorNode.sample(tapUv).level(0).rgb);
          }
        );
        outColor.assign(mbAccum.div(fSamples));
      });
      return outColor;
    })();
  }

  const depthAtUv = sceneDepthNode.sample(uvG).r;
  const viewDist = abs(
    perspectiveDepthToViewZ(depthAtUv, float(camera.near), float(camera.far))
  );

  // Stage 4: Ultra-fast deterministic depth-aware 8-tap DoF (zero extra render targets!)
  // Keeps foreground phone/hands razor sharp while gently softening distant background
  if (dofEnabled) {
    const signedDist = viewDist.sub(uFocusDistance);
    const coc = smoothstep(0.0, uFocalLength, abs(signedDist)).mul(uBokehScale);
    const invRes = vec2(1.0, 1.0).div(screenSize);
    const blurRadiusUv = invRes.mul(coc.mul(3.2));

    // Fixed deterministic 8-tap Poisson ring (zero temporal jitter -> max_diff === 0)
    const taps = [
      vec2(0.9239, 0.3827),
      vec2(0.3827, 0.9239),
      vec2(-0.3827, 0.9239),
      vec2(-0.9239, 0.3827),
      vec2(-0.9239, -0.3827),
      vec2(-0.3827, -0.9239),
      vec2(0.3827, -0.9239),
      vec2(0.9239, -0.3827),
    ];

    const baseHdrRgb = hdrRgb;
    hdrRgb = Fn(() => {
      const outColor = baseHdrRgb.toVar();
      If(coc.greaterThan(0.004), () => {
        const dofAccum = baseHdrRgb.toVar();
        const dofWeight = float(1.0).toVar();
        for (const dir of taps) {
          const tapUv = clamp(uvG.add(dir.mul(blurRadiusUv)), uvMin, uvMax);
          const tapDepth = sceneDepthNode.sample(tapUv).r;
          const tapDist = abs(
            perspectiveDepthToViewZ(tapDepth, float(camera.near), float(camera.far))
          );
          // Depth-aware weight: never bleed in-focus foreground (phone/hand) into blurred background
          const tapCoc = smoothstep(0.0, uFocalLength, abs(tapDist.sub(uFocusDistance)));
          const bgSafe = smoothstep(0.0, 0.35, tapDist.sub(viewDist).add(0.45));
          const w = tapCoc.mul(bgSafe).mul(0.55);
          // Use explicit mip level 0 so WGSL permits texture sampling inside non-uniform control flow
          dofAccum.addAssign(sceneColorNode.sample(tapUv).level(0).rgb.mul(w));
          dofWeight.addAssign(w);
        }
        const dofRgb = dofAccum.div(dofWeight);
        outColor.assign(mix(baseHdrRgb, dofRgb, clamp(coc, 0.0, 1.0)));
      });
      return outColor;
    })();
  }

  // Stage 5: 5-tap smoothed GTAO aligned to distorted UV, distance-faded and emissive-protected
  if (aoEnabled && aoTexNode) {
    const aoOff1 = vec2(0.0018, 0.001);
    const aoOff2 = vec2(-0.0018, 0.001);
    const aoC = aoTexNode.sample(uvG).r;
    const ao1 = aoTexNode.sample(clamp(uvG.add(aoOff1), uvMin, uvMax)).r;
    const ao2 = aoTexNode.sample(clamp(uvG.sub(aoOff1), uvMin, uvMax)).r;
    const ao3 = aoTexNode.sample(clamp(uvG.add(aoOff2), uvMin, uvMax)).r;
    const ao4 = aoTexNode.sample(clamp(uvG.sub(aoOff2), uvMin, uvMax)).r;
    const smoothAo = clamp(
      aoC.mul(0.4).add(ao1.add(ao2).add(ao3).add(ao4).mul(0.15)),
      0.0,
      1.0
    );

    const aoDistFade = smoothstep(42.0, 16.0, viewDist);
    const hdrLuma = luminance(hdrRgb);
    const emissiveProtect = float(1.0).sub(smoothstep(0.65, 1.4, hdrLuma));
    const effectiveAo = mix(
      float(1.0),
      smoothAo,
      uAoStrength.mul(aoDistFade).mul(emissiveProtect)
    );
    hdrRgb = hdrRgb.mul(effectiveAo);
  }

  // Add contained HDR bloom aligned to barrel-distorted UV before ACES Filmic tone mapping
  if (bloomEnabled && bloomPass) {
    hdrRgb = hdrRgb.add(bloomPass.getTextureNode().sample(uvG).rgb);
  }

  // Stage 6: Inline ACES Filmic tone mapping + sRGB transfer (zero intermediate RTT)
  const rawRgb = renderOutput(vec4(hdrRgb, 1.0)).rgb;

  // Stage 6: Deterministic F2F color grading (shadow lift + cool shadow tint + contrast/sat)
  const rawLuma = luminance(rawRgb);
  const shadowMask = smoothstep(0.45, 0.0, rawLuma);
  const liftedRgb = rawRgb.add(vec3(uShadowLift, uShadowLift, uShadowLift).mul(shadowMask));
  const tintedRgb = liftedRgb.mul(mix(vec3(1.0, 1.0, 1.0), uShadowTint, shadowMask));
  const contrastedRgb = tintedRgb
    .sub(vec3(0.5, 0.5, 0.5))
    .mul(uContrast)
    .add(vec3(0.5, 0.5, 0.5));
  const gradedLuma = luminance(contrastedRgb);
  const gradedRgb = clamp(
    mix(vec3(gradedLuma, gradedLuma, gradedLuma), contrastedRgb, uSaturation),
    vec3(0.0, 0.0, 0.0),
    vec3(1.0, 1.0, 1.0)
  );

  // Subtle retro quantization with deterministic IGN pre-dither to avoid harsh color bands
  const ignA = interleavedGradientNoise(
    screenCoordinate.add(vec2(uFrame.mul(5.588238), uFrame.mul(7.13191)))
  );
  const ignB = interleavedGradientNoise(
    screenCoordinate.add(vec2(uFrame.mul(3.14159).add(17.0), uFrame.mul(9.2173).add(31.0)))
  );
  const triDither = ignA.sub(ignB); // Triangular distribution in [-1, 1]

  const quantizedRgb = floor(
    gradedRgb.mul(uColorLevels).add(triDither.mul(0.35)).add(0.5)
  ).div(uColorLevels);
  const retroRgb = mix(gradedRgb, quantizedRgb, uPosterizeMix);

  // Stage 7: Deterministic 1:1 film/VHS grain via IGN on screenCoordinate + integer uFrame
  const grainNoise = interleavedGradientNoise(
    screenCoordinate.add(vec2(uFrame.mul(13.37), uFrame.mul(29.11)))
  );
  const grainDelta = grainNoise.sub(0.5).mul(uGrainStrength);

  // Stage 8: Vignette + final 8-bit anti-banding triangular dithering
  const vigDist = length(centered);
  const vigFactor = smoothstep(0.9, 0.24, vigDist);
  const vigWeight = mix(float(1.0), vigFactor, uVignetteStrength);

  const ditherDelta = triDither.mul(uDitherStrength.div(255.0));
  const finalRgb = clamp(
    retroRgb
      .add(vec3(grainDelta, grainDelta, grainDelta))
      .mul(vigWeight)
      .add(vec3(ditherDelta, ditherDelta, ditherDelta)),
    vec3(0.0, 0.0, 0.0),
    vec3(1.0, 1.0, 1.0)
  );

  pipeline.outputNode = vec4(finalRgb, 1.0);

  function applyMotionBlurUniforms() {
    if (!motionBlurEnabled) return;
    if (lastFocusState.freeCamEnabled) {
      uMotionBlurStrength.value = 0.0;
      return;
    }
    uMotionVelocity.value.set(
      lastMotionBlurState.velocity[0],
      lastMotionBlurState.velocity[1]
    );
    uMotionRadial.value = lastMotionBlurState.radial;
    uMotionBlurStrength.value = lastMotionBlurState.strength;
  }

  function applyFocusUniforms() {
    applyMotionBlurUniforms();
    if (!dofEnabled) {
      uBokehScale.value = 0.0;
      return;
    }
    if (lastFocusState.freeCamEnabled) {
      uBokehScale.value = 0.0;
      return;
    }
    const baseBokeh = Number(
      postOptions?.dof?.bokehScale ?? activeMood.dofBokehScale ?? 1.0
    );
    const pf = Math.max(0, Math.min(1, Number(lastFocusState.phoneFocus) || 0));
    const lookDist = Math.max(1.8, Math.min(22.0, Number(lastFocusState.lookDistance) || 8.0));

    // Blend smoothly between wide POV focus (subtle background depth) and crisp 3D phone focus
    const phoneDist = Number(postOptions?.dof?.phoneFocusDistance ?? 0.44);
    const sceneFocal = Number(postOptions?.dof?.focalLength ?? 18.0);
    const phoneFocal = Number(postOptions?.dof?.phoneFocalLength ?? 3.4);

    uFocusDistance.value = lookDist * (1 - pf) + phoneDist * pf;
    uFocalLength.value = sceneFocal * (1 - pf) + phoneFocal * pf;
    uBokehScale.value = baseBokeh * (0.48 * (1 - pf) + 1.35 * pf);
  }

  function applyTensionUniforms() {
    const t = Math.max(0, Math.min(1, Number(lastTension) || 0));
    uBarrelStrength.value = activeMood.barrelStrength ?? 0.11;
    uColorLevels.value = activeMood.colorLevels ?? 60.0;
    uPosterizeMix.value = activeMood.posterizeMix ?? 0.08;
    uChromaStrength.value = (activeMood.chromaStrength ?? 0.0014) * 0.55 + t * 0.0009;
    uGrainStrength.value = (activeMood.grainStrength ?? 0.014) + t * 0.008;
    uVignetteStrength.value = Math.min(0.82, (activeMood.vignetteStrength ?? 0.4) + t * 0.14);
    uDitherStrength.value = Number(
      postOptions?.dither?.strength ?? activeMood.ditherStrength ?? 1.2
    );

    const tint = activeMood.shadowTint || [1.0, 1.0, 1.0];
    uShadowTint.value.set(tint[0], tint[1], tint[2]);
    uShadowLift.value = Number(postOptions?.shadowLift ?? activeMood.shadowLift ?? 0.01);
    uContrast.value = Number(postOptions?.contrast ?? activeMood.contrast ?? 1.03);
    uSaturation.value = Number(postOptions?.saturation ?? activeMood.saturation ?? 0.92);

    if (aoEnabled) {
      uAoStrength.value = Number(postOptions?.ao?.strength ?? activeMood.aoStrength ?? 0.68);
    }
    if (bloomEnabled) {
      uBloomStrength.value = Number(
        postOptions?.bloom?.strength ?? activeMood.bloomStrength ?? 0.24
      );
      uBloomRadius.value = Number(
        postOptions?.bloom?.radius ?? activeMood.bloomRadius ?? 0.4
      );
      uBloomThreshold.value = Number(
        postOptions?.bloom?.threshold ?? activeMood.bloomThreshold ?? 0.85
      );
    }

    applyFocusUniforms();
  }

  applyTensionUniforms();

  return {
    pipeline,
    setFrame(frameIndex) {
      uFrame.value = Number(frameIndex);
    },
    setMoodParams(nextMood) {
      if (!nextMood) return;
      activeMood = nextMood;
      applyTensionUniforms();
    },
    setTension(tension) {
      lastTension = Number(tension) || 0;
      applyTensionUniforms();
    },
    setFocus({ phoneFocus = 0, lookDistance = 8.0, freeCamEnabled = false } = {}) {
      lastFocusState = { phoneFocus, lookDistance, freeCamEnabled };
      applyFocusUniforms();
    },
    setMotionBlur({ velocity, radial, strength } = {}) {
      if (Array.isArray(velocity) && velocity.length >= 2) {
        lastMotionBlurState.velocity = [
          Number(velocity[0]) || 0,
          Number(velocity[1]) || 0,
        ];
      }
      if (radial !== undefined && Number.isFinite(Number(radial))) {
        lastMotionBlurState.radial = Math.max(0, Math.min(1.5, Number(radial)));
      }
      if (strength !== undefined && Number.isFinite(Number(strength))) {
        lastMotionBlurState.strength = Math.max(0, Math.min(2.0, Number(strength)));
      }
      applyMotionBlurUniforms();
    },
    render() {
      pipeline.render();
    },
    dispose() {
      scenePass?.dispose?.();
      aoPass?.dispose?.();
      bloomPass?.dispose?.();
    },
  };
}
