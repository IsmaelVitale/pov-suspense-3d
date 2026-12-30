# Visual DNA & Lighting Guide — Matte Suspense (Day & Night)

Use this reference when configuring scene lighting, post-processing, or auditing `look_check.png` and `contact_sheet.png`.

## 1. Fixed Channel Identity (Never Violate)

- **World aesthetic**: Fears to Fathom inspired indie realism — matte, slightly weathered surfaces (`roughness >= 0.65`, `metalness <= 0.2` unless genuine car paint/chrome), grounded shadows, natural grit without extreme PS1 pixelation.
- **Character aesthetic**: Stylized low-poly humanoids and animals (`4k–15k` triangles, `512–1024px` matte textures, readable expressive eyes and eyebrows) paired with matching stylized low-poly POV hands.
- **Frame format**: `1080x1920` (`9:16`), `30 fps`, clean frame with zero game HUD overlays.
- **Wide-angle POV lens**:
  - Default vertical FOV in `9:16`: **`105°`** (~72° horizontal).
  - Peak tension / panic FOV: **`109°–112°`**.
  - Close-up 3D phone reading FOV: **`~76°`** (large, crisp, mobile-readable text without wide-angle corner stretch while keeping the upper background open for peripheral threats).
  - Camera clipping planes: `near = 0.05`, `far = 450` (outdoors/valley) or `far = 60` (interiors).

## 2. Engine Environment System: Presets & Continuous Time-of-Day

Lighting, sky dome gradient, practical night lights, and fog are engine-level capabilities (`engine/style-preset.mjs` + `api.setEnvironment()`). Episodes can pick either a named `mood` preset or an explicit numeric `timeOfDay` (`0.0` to `24.0`, e.g. `18.2` for 18:12 golden hour) in `storyboard.json`, and the Preview Lab can override time-of-day and fog live without modifying episode files or breaking render determinism.

| Mood ID | Default Hour | Sky / Background | Key Light | Typical Scenarios |
| :--- | :--- | :--- | :--- | :--- |
| `day_harsh` | `13:00` | Procedural Sky Dome (warm sun gradient) | Strong `DirectionalLight` (`3.1`, `#ffe4be`) + `HemisphereLight` (`0.48`) | Empty valley gas station, sun-baked highway |
| `day_overcast` | `11:00` | Muted pale grey-blue Sky Dome (`#7d8b96` → `#bcc4ca`) | Soft cold `DirectionalLight` (`1.65`, `#dde7f0`) + `HemisphereLight` (`0.68`) | Isolated valley road, clinical gloom |
| `dawn_mist` | `06:15` | Cool blue zenith + warm peach horizon (`#d9946c`) | Low east sun (`1.85`, `#ffb27d`) + partial practical lights (`0.45`) | Early morning fog, dawn roadside stop |
| `dusk_golden` | `18:00` | Deep indigo zenith + amber sunset horizon (`#d4764c`) | Low west sun (`2.05`, `#ff8f52`) + practical lights turning on (`0.65`) | Dusk arrival, closing gas station |
| `interior_fluorescent` | `22:00` | Dark exterior or matte interior bounce | Overhead practical lights + low `HemisphereLight` (`0.24`) | Hallways, convenience store interior, office |
| `night_suspense` | `02:12` | Deep navy-black (`#04070e` → `#111c2b`) | Optional POV flashlight `SpotLight` + set practical lights (`1.0`) + moonlight (`0.45`) | Night highway, gas station after midnight |

## 3. Optional Dynamic Fog Policy

Fog uses a permanently attached `THREE.FogExp2` instance whose density updates cleanly in real time (zero WebGPU shader recompilation when toggling fog off/on):

- `"none"` (`density = 0`) — Clear visibility; default for crisp daylight inspection and interiors.
- `"subtle"` (`density = 0.0055` exterior / `0.025` interior) — Light atmospheric depth separating distant valley hills from foreground props.
- `"heavy"` (`density = 0.045` exterior / `0.12` interior) — Dense suspense mist reserved for night/dusk/weather scenes.

## 4. Mandatory Outdoor Horizon Closure

Because daytime scenes have `fog: "none"` or `"subtle"`, high FOV cameras expose the entire horizon. Every exterior `.glb` set (such as `posto_vale.glb`) MUST pass these checks during Look-Check:

1. No empty void or cut-off terrain edges visible at the end of the road (`250m–350m` road length minimum for driving sequences).
2. Continuous sky dome (`Procedural_SkyDome`) following the active camera anchor X/Z plus surrounding terrain/hills/distant treeline closing 360° around the play area.
3. Ground shadow receiver covers the full gas station lot and road strip so neither the car, dog, nor extra ever appear to float.

## 5. Subtle Post-Processing (TSL `RenderPipeline`)

Keep post-processing grounded and deterministic:

- **Subtle barrel distortion** (`0.11–0.13`) + slight edge chromatic aberration (`0.0026–0.0036`, scaled by tension) to give wide-angle lens physicality without turning the image blurry.
- **Deterministic film grain** hashed from integer `frameIndex` (`0.024` in daylight, up to `0.044+` at night/high tension).
- **Vignette**: gentle in daylight (`0.30–0.36`), heavier in interiors/night (`0.54–0.56+`).
- **Color management**: `THREE.SRGBColorSpace` + `THREE.ACESFilmicToneMapping` (exposure `0.94–1.02`), exported through FFmpeg to `BT.709` (`yuv420p`, limited range `tv`).

## 6. Look-Check Visual Audit Checklist (Reject If Any Fail)

- [ ] Character and dog feet touch `y = 0` cleanly (no floating, no sinking into asphalt).
- [ ] Proportions match real scale (adult `1.70–1.80m`, dog `0.50–0.75m` shoulder height, car roof `~1.45–1.55m`).
- [ ] POV hand never clips through the car door, steering wheel, or phone screen.
- [ ] 3D phone messages are crisp and legible on a mobile viewport.
- [ ] Horizon is closed (no void/sky gap under terrain).
- [ ] No unintended bright plastic reflections breaking the matte Fears to Fathom look.
- [ ] Safe zones for Reels/TikTok/Shorts are clear of key faces/phone text (bottom 22% reserved for karaoke subtitles, right 15% for platform icons).
