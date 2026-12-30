# Three.js r188 (WebGPU/TSL), Rigging, Hardware Capture & Determinism Guardrails

Open this reference whenever editing code under `engine/`, `lab/`, or `scripts/`, or debugging lint, Playwright GPU, or FFmpeg 9.1 render failures.

## 1. Pinned Runtime & Import Rules (`three@0.188.0`)

- Import core classes and `WebGPURenderer` exclusively from `"three/webgpu"`.
- Import shading nodes (`pass`, `uniform`, `screenUV`, `vec2`, `vec3`, `vec4`, `mix`, `clamp`, `smoothstep`, `dot`, `sin`, `fract`, `float`, `length`, `color`, `floor`, `positionLocal`) exclusively from `"three/tsl"`.
- Import addons exclusively from `"three/addons/..."` (never `"three/examples/jsm/..."`).
- Never mix imports from `"three"` and `"three/webgpu"` in the same module tree (breaks `instanceof` and internal node registries).
- Always call `await renderer.init()` and `await renderer.compileAsync(scene, camera)` before rendering frame `0`.

## 2. Removed / Deprecated APIs Blocked by `scripts/lint-r188.mjs`

| Blocked Pattern | Required r188 Replacement | Why |
| :--- | :--- | :--- |
| `new THREE.Clock()` | Pure `t = frame / 30` (or `THREE.Timer` in non-render tools) | Deprecated in r183; breaks frame determinism |
| `EffectComposer`, `PostProcessing` | `new THREE.RenderPipeline(renderer)` + `pass(scene, camera)` | 27 legacy passes removed in r188; `PostProcessing` renamed `RenderPipeline` |
| `THREE.PCFSoftShadowMap` | `THREE.PCFShadowMap` | Removed in r186; `PCFShadowMap` is soft by default |
| `LightProbe` | `LightProbeGrid` | Removed in r188 |
| `renderer.renderAsync()` | `await renderer.init()` once, then sync `renderer.render()` | Deprecated since r181 |
| `THREE.sRGBEncoding` | `THREE.SRGBColorSpace` | Legacy encoding constant removed |
| `gltf.scene.clone()` on rigged models | `SkeletonUtils.clone(gltf.scene)` | `.clone()` shares the skeleton across instances |
| Built-in TSL `time` node | Explicit `const uFrame = uniform(0)` updated in `seek(frame)` | Built-in `time` drifts in headless frame capture |
| `Math.random()` / `Date.now()` / `performance.now()` | Seeded PRNG / deterministic hash and `t = frame / fps` | Breaks `max_diff === 0` out-of-order seek check |

## 3. Calibrated Windows GPU, Playwright & FFmpeg 9.1 Profile (Round 0 Findings)

These rules were benchmarked directly on Windows + AMD Radeon 760M (`amd rdna-3`) + FFmpeg 9.1 and MUST be preserved in `scripts/`:

1. **Always use full Chromium (`channel: "chromium"`) with ANGLE D3D11**:
   - Playwright's default `chromium_headless_shell` falls back to CPU SwiftShader (`~1575 ms/frame`) and throws Dawn `OperationError: A valid external Instance reference no longer exists` under WebGPU.
   - Launch with `channel: "chromium"` and flags `--ignore-gpu-blocklist`, `--enable-gpu-rasterization`, `--use-gl=angle`, `--use-angle=d3d11`, `--enable-unsafe-webgpu` (on `win32`).
   - Verified performance: pure Three.js `seek()` runs in `2–11 ms/frame`; full WebGPU + JPEG q96 render runs in `~59–92 ms/frame` (~2 min for a 42s 1080×1920@30fps Short).
2. **Capture format & color conversion (`mjpeg` vs `png`)**:
   - CPU PNG encoding of `1080×1920` adds `~404–479 ms/frame`. Default segment rendering MUST use `page.screenshot({ type: "jpeg", quality: 96 })` piped as `-vcodec mjpeg` (`~48–80 ms/frame`).
   - **Critical FFmpeg `zscale` + `mjpeg` trap**: `mjpeg` decodes to 8-bit `yuvj420p` (BT.601 full-range), which triggers a filter negotiation failure with `zscale`. For `jpeg`/`mjpeg` capture, convert via `libswscale`:
     `scale=in_color_matrix=bt601:in_range=full:out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709:range=tv`
   - Keep `zscale` for `--capture png` mode, and keep PNG capture inside `scripts/qa-gate.mjs` for byte-exact `max_diff === 0` checks and `look_check.png`.
3. **FFmpeg 9.1 stdin pipe whitelist**:
   - In FFmpeg 9.1, reading `-i -` resolves through the `fd` protocol. Always pass `-protocol_whitelist file,pipe,fd` (never `file,pipe` alone), keeping network protocols blocked.
   - Always attach an `error` listener to `ffmpeg.stdin` and await process `close` so FFmpeg's real `stderr` is surfaced instead of an unhandled `write EOF`.
4. **Incremental per-segment render cache**:
   - `scripts/render-segment.mjs` writes `episodes/<ep>/out/segments/render-cache.json` after each completed segment, hashing the segment's time-sliced keyframes, hands, phone screens, vehicle trajectory up to `endSec`, actor keyframes, sliced `lipsync.json`, `engine/` code, `catalog.json`, render config, and referenced `.glb` file stats (`size` + `mtimeMs`).
   - Unchanged segments skip launching Chromium altogether unless `--force` is passed.
5. **Final assembly encoding speed**:
   - `scripts/assemble.mjs` uses `-c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -movflags +faststart` with explicit `bt709` / `iec61966-2-1` / `tv` tags. (Note: first-ever `libass` run on Windows builds the `fontconfig` cache once; subsequent runs are much faster.)
6. **Shadow & Geometry Budget**:
   - Maximum **1 shadow-casting light** per interior/night shot (`1024×1024` shadow map) and **1 directional sun shadow** (`2048×2048` tight frustum anchored to the camera) in exterior daylight shots. Keep all secondary/practical point lights with `castShadow = false`.
   - Keep total scene geometry budget under `80k` triangles and texture dimensions `<= 1024px` (`<= 2048px` allowed only for large exterior valley terrain).

## 4. Character Rigging Contract (`humanoid` & `quadruped`)

### Cloning & Culling
- Clone every character asset via `SkeletonUtils.clone(gltf.scene)`.
- Traverse and set `child.frustumCulled = false` on every `SkinnedMesh` so wide-angle `9:16` framing never makes an actor disappear when their bind-pose bounding sphere leaves the frame.

### Deterministic Animation Blending & Phase-Locked Locomotion
- **NEVER** call `action.crossFadeTo()` or `mixer.update(delta)`. Both depend on playback history and fail out-of-order seeking.
- **Mixamo `In Place` mandatory for locomotion**: Always download walking/running clips from Mixamo with `Without Skin`, `30 fps`, `Keyframe Reduction: none`, and **`In Place` checked**, then consolidate via `Tools/blender-pack-mixamo.py` so `mixamorig:Hips` has zero forward drift (`first === last`).
- **Phase-locked locomotion (`foot sliding = 0`)**:
  1. Register `locomotion` in `assets/catalog.json` (`idleClip`, `walkClip`, `walkStrideMeters`, `runClip`, `runStrideMeters`, `runThresholdMps`, `moveThresholdMps`, `blendSec`).
  2. `engine/character-rig.mjs` precomputes cumulative horizontal travel distance and analytical trapezoid velocity (`accel -> steady cruise -> decel`) purely from `storyboard.json` keyframes.
  3. While moving (`speed > moveThresholdMps`), the engine automatically blends `idle -> walk -> run` and locks clip phase strictly to `cumDist / strideMeters` (zero foot sliding at any speed), auto-turning smoothly toward the path (`autoTurn: false` to override) and settling back to the destination `idle`/gesture clip on arrival.
  4. Use `"teleport": true` on a keyframe for instant off-camera repositioning without triggering walk cycles.
  5. Stationary/gesture clips evaluate with **clip-local time** (`t - clipStartT`) and optional `"loop": false` for one-shot actions, with smooth deterministic entry crossfade over `blendSec`, then call `mixer.update(0)` and `root.updateMatrixWorld(true)`.
- Apply procedural **Layer 2 neck (35%) + head (65%) tracking** *after* `mixer.update(0)` in world-space coordinates clamped to natural anatomical limits (`humanoid`: yaw `±55°`, pitch `±25°`; `quadruped`: yaw `±45°`, pitch `±20°`).

### Standardized 6 Shape Keys + Automatic Fallback

Every speaking humanoid or expressive quadruped exported from Blender should expose up to 6 normalized morph targets (exact or alias-matched in `catalog.json`):

1. `mouthOpen` — driven frame-by-frame by `lipsync.json` (`0.0` to `1.0`).
2. `eyeBlinkL` — deterministic periodic blink (`seed` per actor, `3.1–4.5s` cycle, `0.14s` duration).
3. `eyeBlinkR` — paired with `eyeBlinkL`.
4. `browDown` — tense / angry / suspicious expression weight.
5. `browUp` — scared / startled expression weight.
6. `mouthTense` — grimace / tight lips weight.

**Automatic fallback chain for mouth animation**:
1. Morph target (`mouthOpen` / `jawOpen` / `viseme_aa` / `aa`).
2. Bone rotation on `jawBone` (X-axis rotation `0` to `0.25 rad` for humans, `0` to `0.38 rad` for dogs barking/growling).
3. Subtle procedural head-nod emphasis synced to `mouthOpen` if a background extra lacks both morphs and a jaw bone (never crashes render).

## 5. Vehicle & World Socket Contract

The engine locates movable scene parts and POV hand sockets strictly by node name inside `.glb` files:

- **Car hierarchy (`carro_01.glb`)**:
  - `Car_Root` (pivot at ground `y = 0` between wheels, facing `-Z` or `+Z` declared in `catalog.json`)
  - `Car_Door_FL` (pivot on front hinge; rotates smoothly around `Y`)
  - `Car_Steering_Wheel` (pivot at steering column center; rotates around local forward axis)
  - `Car_Wheel_FL`, `Car_Wheel_FR`, `Car_Wheel_RL`, `Car_Wheel_RR` (auto-rotated by `distanceTraveled / wheelRadius`)
  - `Socket_Driver_Eye` (child of `Car_Root`)
  - `Socket_Car_Door_Handle` (child of `Car_Door_FL`)
  - `Socket_Steering_L`, `Socket_Steering_R` (children of `Car_Steering_Wheel`)
  - `Socket_Ignition` (child of `Car_Root`)
- **Smooth C¹ Vehicle Kinematics (`engine/scene-runner.mjs`)**:
  - Contiguous driving keyframes automatically group into a **Centripetal `CatmullRomCurve3`** path paired with a **Fritsch-Carlson monotone cubic Hermite** arc-length-vs-time curve (`buildVehicleMotionPlan`), guaranteeing continuous cruise velocity across intermediate waypoints (zero stop-and-go hitches), road-tangent yaw alignment, `distanceTraveled / wheelRadius` wheel spin, and subtle acceleration/braking suspension pitch (`max_diff === 0`).
- **Door / Prop sockets**:
  - Always parent `Socket_*` Empties under the moving mesh in Blender so `socket.getWorldPosition()` and `socket.getWorldQuaternion()` automatically follow door swings and steering rotation.

## 6. Blender Pre-Export Guardrails

Before exporting **any** `.glb` asset from Blender (live MCP or `--background`), verify and enforce all items below:

- **Axis orientation**: Blender `+Y` forward maps to Three.js `-Z` forward (`export_yup=True`). Normalize vehicles/sets/characters accordingly before export.
- **Matte F2F PBR materials**: Set `Metallic = 0` and `Roughness` between `0.85` and `1.0` on all opaque surfaces (the only exception is transparent glass materials such as car windows/windshields).
- **Valid Alpha on foliage/vegetation**: Ensure foliage/leaf textures have a proper Alpha channel connected to `Principled BSDF -> Alpha` with alpha clip/blend configured (zero solid black cutouts).
- **Clean terrain & horizon**: Verify ground/road meshes have zero z-fighting (no coplanar overlapping faces) and no abrupt hard cutoffs at the horizon.
- **Applied scale**: Apply scale (`Ctrl+A -> Scale`, scale `[1, 1, 1]`) on all exported meshes, empties, and rigs before exporting.
- **No temporary guides**: Delete all temporary scale reference cubes, bounding helpers, or layout guides (e.g., protagonist/car scale boxes) before saving the final `.blend` and exporting `.glb`.