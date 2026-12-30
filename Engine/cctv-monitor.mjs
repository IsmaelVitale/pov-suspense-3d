import * as THREE from "three/webgpu";
import {
  clamp,
  dot,
  float,
  fract,
  mix,
  sin,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";

const DEFAULT_SCREEN_MESH_NAME = "CCTV_Screen";
const DEFAULT_CAMERA_SOCKET_NAME = "Socket_CCTV_Cam04";
const DEFAULT_CAMERA_POSITION = [6.4, 3.65, -5.8];
const DEFAULT_CAMERA_LOOK_AT = [8.29, 1.1, -2.0];
const DEFAULT_FOV = 64;
const DEFAULT_WIDTH = 512;
const DEFAULT_HEIGHT = 384;
const DEFAULT_BASE_TIME_SECONDS = 2 * 3600 + 18 * 60; // 02:18:00
const DEFAULT_DELTA_SECONDS = 60;

const NOOP_CONTROLLER = Object.freeze({
  enabled: false,
  updateHud() {},
  async renderFeed() {},
  dispose() {},
});

/**
 * Forces Three.js r188 WebGPU SkinningNode to re-upload skeleton bone matrices.
 * WebGPU caches boneMatrices per nodeFrame.frameId, so offscreen renders in the
 * same tick (e.g. CCTV futureScene) would otherwise leak stale bones into the
 * main render pass.
 */
export function forceUpdateSkinnedMeshes(scene, renderer) {
  if (!scene) return;
  scene.traverse((obj) => {
    if (obj?.isSkinnedMesh && obj.skeleton) {
      obj.skeleton.update();
      if (obj.skeleton.boneTexture) {
        obj.skeleton.boneTexture.needsUpdate = true;
      }
    }
  });
  const nodeFrame = renderer?._nodes?.nodeFrame;
  if (nodeFrame && typeof nodeFrame.frameId === "number" && Number.isFinite(nodeFrame.frameId)) {
    nodeFrame.frameId += 1;
  }
}

function formatClockHHMMSS(totalSeconds) {
  const safe = ((Math.floor(totalSeconds) % 86400) + 86400) % 86400;
  const hh = String(Math.floor(safe / 3600)).padStart(2, "0");
  const mm = String(Math.floor((safe % 3600) / 60)).padStart(2, "0");
  const ss = String(safe % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function resolveMode(t, cctvSpec) {
  const windows = cctvSpec?.modeWindows;
  if (Array.isArray(windows) && windows.length > 0) {
    for (const win of windows) {
      if (!win) continue;
      const start = Number.isFinite(win.start) ? win.start : -Infinity;
      const end = Number.isFinite(win.end) ? win.end : Infinity;
      if (t >= start && t < end) {
        return win.mode === "grid4" ? "grid4" : "fullscreen";
      }
    }
    return "grid4";
  }
  return cctvSpec?.defaultMode === "grid4" ? "grid4" : "fullscreen";
}

function drawCornerBrackets(ctx, x, y, w, h, len, color, lineWidth) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "square";

  ctx.beginPath();
  // Top-left
  ctx.moveTo(x, y + len);
  ctx.lineTo(x, y);
  ctx.lineTo(x + len, y);
  // Top-right
  ctx.moveTo(x + w - len, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + len);
  // Bottom-left
  ctx.moveTo(x, y + h - len);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + len, y + h);
  // Bottom-right
  ctx.moveTo(x + w - len, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - len);
  ctx.stroke();

  ctx.restore();
}

function drawStrokedText(ctx, text, x, y, align = "left", fill = "#f2f7f2", stroke = "rgba(0,0,0,0.92)", lineWidth = 5) {
  ctx.save();
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.shadowColor = "rgba(0,0,0,0.85)";
  ctx.shadowBlur = 4;
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = stroke;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawHudCanvas(ctx, width, height, { timeText, blinkOn, mode }) {
  ctx.clearRect(0, 0, width, height);

  if (mode === "grid4") {
    const halfW = width * 0.5;
    const halfH = height * 0.5;

    // Subtle divider lines for 4-quadrant split
    ctx.save();
    ctx.strokeStyle = "rgba(210, 232, 214, 0.58)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(halfW, 0);
    ctx.lineTo(halfW, height);
    ctx.moveTo(0, halfH);
    ctx.lineTo(width, halfH);
    ctx.stroke();
    ctx.restore();

    // Discreet standby labels for CAM 01..03
    ctx.save();
    ctx.font = "700 22px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    drawStrokedText(ctx, "CAM 01", 16, 26, "left", "rgba(185, 205, 190, 0.72)", "rgba(0,0,0,0.75)", 3.5);
    drawStrokedText(ctx, "CAM 02", halfW + 16, 26, "left", "rgba(185, 205, 190, 0.72)", "rgba(0,0,0,0.75)", 3.5);
    drawStrokedText(ctx, "CAM 03", 16, halfH + 26, "left", "rgba(185, 205, 190, 0.72)", "rgba(0,0,0,0.75)", 3.5);

    ctx.font = "600 14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    drawStrokedText(ctx, "STANDBY", halfW * 0.5, halfH * 0.5, "center", "rgba(145, 168, 152, 0.45)", "rgba(0,0,0,0.65)", 2.5);
    drawStrokedText(ctx, "STANDBY", halfW * 1.5, halfH * 0.5, "center", "rgba(145, 168, 152, 0.45)", "rgba(0,0,0,0.65)", 2.5);
    drawStrokedText(ctx, "STANDBY", halfW * 0.5, halfH * 1.5, "center", "rgba(145, 168, 152, 0.45)", "rgba(0,0,0,0.65)", 2.5);
    ctx.restore();

    // Active highlight border on CAM 04 (bottom-right)
    ctx.save();
    ctx.strokeStyle = "rgba(232, 255, 236, 0.88)";
    ctx.lineWidth = 3;
    ctx.strokeRect(halfW + 1.5, halfH + 1.5, halfW - 3, halfH - 3);
    ctx.restore();

    // Blinking red dot + CAM 04 inside active quadrant
    const qX = halfW + 16;
    const qY = halfH + 28;
    if (blinkOn) {
      ctx.save();
      ctx.fillStyle = "#ff2b2b";
      ctx.shadowColor = "rgba(255, 35, 35, 0.8)";
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(qX + 7, qY, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.font = "800 26px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    drawStrokedText(ctx, "CAM 04", qX + 22, qY, "left", "#ffffff", "rgba(0,0,0,0.92)", 5);

    // Master timestamp top-right (always high legibility)
    ctx.font = "800 28px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    drawStrokedText(ctx, timeText, width - 16, 28, "right", "#f6fff7", "rgba(0,0,0,0.95)", 5.5);
    return;
  }

  // Fullscreen mode: thin crisp white corner brackets
  drawCornerBrackets(ctx, 14, 14, width - 28, height - 28, 30, "rgba(240, 248, 242, 0.78)", 2.5);

  // Subtle dark top strip behind labels for 9:16 mobile readability
  ctx.save();
  ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
  ctx.fillRect(0, 0, width, 62);
  ctx.restore();

  // Top-left: blinking red dot + CAM 04
  const dotX = 36;
  const labelY = 34;
  ctx.save();
  ctx.beginPath();
  ctx.arc(dotX, labelY, 9.5, 0, Math.PI * 2);
  if (blinkOn) {
    ctx.fillStyle = "#ff2626";
    ctx.shadowColor = "rgba(255, 38, 38, 0.85)";
    ctx.shadowBlur = 10;
    ctx.fill();
  } else {
    ctx.fillStyle = "rgba(120, 24, 24, 0.5)";
    ctx.fill();
  }
  ctx.restore();

  ctx.font = "800 34px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  drawStrokedText(ctx, "CAM 04", 58, labelY, "left", "#ffffff", "rgba(0,0,0,0.95)", 6);

  // Top-right: crisp HH:MM:SS timestamp
  ctx.font = "800 34px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  drawStrokedText(ctx, timeText, width - 24, labelY, "right", "#f6fff7", "rgba(0,0,0,0.95)", 6);
}

/**
 * Creates a deterministic Three.js r188 WebGPU/TSL CCTV monitor controller.
 * Renders an offscreen security camera feed into a RenderTarget and composites
 * it with a cached CanvasTexture HUD on the set's CCTV screen mesh.
 */
export function createCctvMonitorController({ renderer, scene, setRoot, cctvSpec } = {}) {
  if (!renderer || !scene || !setRoot) {
    return NOOP_CONTROLLER;
  }

  const screenMeshName = cctvSpec?.screenMeshName || DEFAULT_SCREEN_MESH_NAME;
  const screenMesh = setRoot.getObjectByName(screenMeshName);
  if (!screenMesh || !screenMesh.isMesh) {
    return NOOP_CONTROLLER;
  }

  setRoot.updateMatrixWorld(true);

  const width = Number.isFinite(cctvSpec?.width) ? Math.max(64, Math.round(cctvSpec.width)) : DEFAULT_WIDTH;
  const height = Number.isFinite(cctvSpec?.height) ? Math.max(64, Math.round(cctvSpec.height)) : DEFAULT_HEIGHT;
  const fov = Number.isFinite(cctvSpec?.fov) ? cctvSpec.fov : DEFAULT_FOV;
  const baseTimeSeconds = Number.isFinite(cctvSpec?.baseTimeSeconds)
    ? cctvSpec.baseTimeSeconds
    : DEFAULT_BASE_TIME_SECONDS;
  const deltaSeconds = Number.isFinite(cctvSpec?.deltaSeconds)
    ? cctvSpec.deltaSeconds
    : DEFAULT_DELTA_SECONDS;
  const hudDeltaSeconds = Number.isFinite(cctvSpec?.hudDeltaSeconds)
    ? cctvSpec.hudDeltaSeconds
    : deltaSeconds;

  const cameraSocketName = cctvSpec?.cameraSocketName || DEFAULT_CAMERA_SOCKET_NAME;
  const socketObj = setRoot.getObjectByName(cameraSocketName);
  const camPos = new THREE.Vector3();
  if (socketObj) {
    socketObj.getWorldPosition(camPos);
  } else {
    const fallbackPos = Array.isArray(cctvSpec?.cameraPosition)
      ? cctvSpec.cameraPosition
      : DEFAULT_CAMERA_POSITION;
    camPos.set(fallbackPos[0] ?? 6.4, fallbackPos[1] ?? 3.65, fallbackPos[2] ?? -5.8);
  }

  const lookAtArr = Array.isArray(cctvSpec?.cameraLookAt)
    ? cctvSpec.cameraLookAt
    : DEFAULT_CAMERA_LOOK_AT;
  const lookAtTarget = new THREE.Vector3(
    lookAtArr[0] ?? 8.29,
    lookAtArr[1] ?? 1.1,
    lookAtArr[2] ?? -2.0
  );

  const cctvCam = new THREE.PerspectiveCamera(fov, 4 / 3, 0.2, 120);
  cctvCam.name = "CCTV_FeedCamera";
  cctvCam.position.copy(camPos);
  cctvCam.lookAt(lookAtTarget);
  cctvCam.updateMatrixWorld(true);

  const renderTarget = new THREE.RenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });
  renderTarget.texture.colorSpace = THREE.NoColorSpace;

  const hudCanvas = document.createElement("canvas");
  hudCanvas.width = width;
  hudCanvas.height = height;
  const hudCtx = hudCanvas.getContext("2d");

  const hudTexture = new THREE.CanvasTexture(hudCanvas);
  hudTexture.colorSpace = THREE.SRGBColorSpace;
  hudTexture.minFilter = THREE.LinearFilter;
  hudTexture.magFilter = THREE.LinearFilter;
  hudTexture.generateMipmaps = false;

  const uFrame = uniform(0);
  const uGridMode = uniform(0);

  // Mesh CCTV_Screen has inverted V axis (v=0 at top, v=1 at bottom) while U is correct left-to-right.
  const screenUv = vec2(uv().x, float(1.0).sub(uv().y));
  // Active CAM 04 quadrant in grid4 mode: bottom-right (u >= 0.5, v < 0.5)
  const isCam04Quad = step(float(0.5), screenUv.x).mul(step(screenUv.y, float(0.5)));
  const quadUv = clamp(
    vec2(screenUv.x.sub(0.5).mul(2.0), screenUv.y.mul(2.0)),
    float(0.0),
    float(1.0)
  );
  const feedUv = mix(screenUv, quadUv, uGridMode);

  // WebGPU RenderTarget has inverted V relative to CanvasTexture (flipY=true)
  const rawFeed = texture(renderTarget.texture, vec2(feedUv.x, float(1.0).sub(feedUv.y))).rgb;
  const luma = dot(rawFeed, vec3(0.2126, 0.7152, 0.0722));
  const desaturated = mix(rawFeed, vec3(luma), float(0.72));
  const cctvTinted = desaturated
    .mul(vec3(0.84, 1.04, 0.88))
    .mul(float(1.18))
    .add(vec3(0.012, 0.022, 0.016));

  // Deterministic light grain driven purely by uFrame (never native time / Math.random)
  const grainSeed = screenUv
    .mul(vec2(float(width), float(height)))
    .add(vec2(uFrame.mul(13.7), uFrame.mul(7.3)));
  const grainHash = fract(sin(dot(grainSeed, vec2(12.9898, 78.233))).mul(43758.5453));
  const grain = grainHash.sub(0.5).mul(0.06);

  // Subtle scanlines and soft edge vignette
  const scanline = sin(screenUv.y.mul(240.0)).mul(0.06).add(0.94);
  const centered = screenUv.sub(0.5);
  const vignette = clamp(float(1.0).sub(dot(centered, centered).mul(1.25)), float(0.46), float(1.0));

  const inactiveMask = uGridMode.mul(float(1.0).sub(isCam04Quad));
  const standbyBase = vec3(0.045, 0.062, 0.055).add(grain.mul(0.75));
  const feedColor = mix(cctvTinted, standbyBase, inactiveMask);
  const cctvColor = clamp(feedColor.mul(scanline).mul(vignette).add(grain), float(0.0), float(1.0));

  const hud = texture(hudTexture, screenUv);
  const screenMaterial = new THREE.MeshBasicNodeMaterial();
  screenMaterial.name = "CCTV_Screen_TSL";
  screenMaterial.toneMapped = false;
  screenMaterial.colorNode = mix(cctvColor, hud.rgb, hud.a);

  const originalMaterial = screenMesh.material;
  screenMesh.material = screenMaterial;

  let lastStateKey = "";
  let isRenderingFeed = false;
  let disposed = false;

  function updateHud(t = 0, frameIndex = 0) {
    if (disposed) return;
    const safeT = Number.isFinite(t) ? Math.max(0, t) : 0;
    const safeFrame = Number.isFinite(frameIndex) ? frameIndex : Math.round(safeT * 30);

    uFrame.value = safeFrame;

    const displayWholeSec = Math.floor(baseTimeSeconds + hudDeltaSeconds + safeT);
    const blinkOn = Math.floor(safeT * 2) % 2 === 0;
    const mode = resolveMode(safeT, cctvSpec);

    uGridMode.value = mode === "grid4" ? 1.0 : 0.0;

    const stateKey = `${displayWholeSec}|${blinkOn ? 1 : 0}|${mode}`;
    if (stateKey === lastStateKey) return;
    lastStateKey = stateKey;

    if (hudCtx) {
      drawHudCanvas(hudCtx, width, height, {
        timeText: formatClockHHMMSS(displayWholeSec),
        blinkOn,
        mode,
      });
      hudTexture.needsUpdate = true;
    }
  }

  async function renderFeed(renderAtFutureFn, restorePresentFn) {
    if (disposed || isRenderingFeed) return;
    isRenderingFeed = true;

    const prevTarget = renderer.getRenderTarget();
    const prevScreenVisible = screenMesh.visible;
    const prevShadowAutoUpdate = renderer.shadowMap ? renderer.shadowMap.autoUpdate : undefined;

    try {
      if (typeof renderAtFutureFn === "function") {
        await renderAtFutureFn(deltaSeconds);
      }

      scene.updateMatrixWorld(true);
      forceUpdateSkinnedMeshes(scene, renderer);

      screenMesh.visible = false;
      if (renderer.shadowMap) {
        renderer.shadowMap.autoUpdate = false;
      }

      renderer.setRenderTarget(renderTarget);
      renderer.render(scene, cctvCam);
    } finally {
      renderer.setRenderTarget(prevTarget);
      const device = renderer.backend?.device;
      if (device?.queue?.onSubmittedWorkDone) {
        await device.queue.onSubmittedWorkDone();
      }
      screenMesh.visible = prevScreenVisible;
      if (renderer.shadowMap && prevShadowAutoUpdate !== undefined) {
        renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
      }
      if (typeof restorePresentFn === "function") {
        await restorePresentFn();
      }
      scene.updateMatrixWorld(true);
      forceUpdateSkinnedMeshes(scene, renderer);
      isRenderingFeed = false;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (screenMesh.material === screenMaterial) {
      screenMesh.material = originalMaterial;
    }
    screenMaterial.dispose();
    hudTexture.dispose();
    renderTarget.dispose();
  }

  // Paint initial deterministic frame state
  updateHud(0, 0);

  return {
    enabled: true,
    camera: cctvCam,
    renderTarget,
    deltaSeconds,
    hudDeltaSeconds,
    updateHud,
    renderFeed,
    dispose,
  };
}
