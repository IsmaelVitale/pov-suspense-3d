---
name: pov-suspense-3d
description: "Direct, assemble, preview, and render deterministic 9:16 30fps first-person POV suspense Shorts in Three.js r188 (WebGPU/TSL or WebGL2) and FFmpeg with Fears to Fathom matte environments, stylized low-poly 3D characters, 3D POV hands, dynamic 3D phone screen, diegetic dialogue lip-sync, spatial audio, and post-render karaoke subtitles. Use whenever creating, editing, previewing, or re-rendering a 3D POV suspense Short, episode segment, or scene storyboard in this project. Do NOT use for 2D Canvas Shorts, Blender EEVEE rendering, Remotion videos, or interactive web apps without video export."
license: MIT
compatibility: "Requires Node.js 22+, Playwright (full Chromium channel with hardware GPU), FFmpeg/FFprobe 7.1+ (calibrated on FFmpeg 9.1), optional Python faster-whisper for karaoke timestamps, and Blender 5.3.1 operated in headless --background --python mode (tools/*.py)."
metadata:
  author: "pov-suspense-3d"
  version: "1.3.0"
  three_version: "0.188.0"
  render_protocol: "window.__THREE_VIDEO__"
  default_fps: "30"
  default_resolution: "1080x1920"
  calibrated_backend: "webgpu-full-chromium-d3d11"
  calibrated_capture: "jpeg-q96"
---

# POV Suspense 3D Production Pipeline (Three.js r188 + FFmpeg)

Direct and render continuous first-person suspense Shorts (35s–60s, 9:16, 30 fps) by editing declarative episode files (`storyboard.json` and `dialogue.json`) instead of rewriting engine code per episode.

## Non-Negotiable Core Invariants

1. **Deterministic pure time**: Every rendered frame MUST be a pure function of `t = frame / 30`. Never use `requestAnimationFrame`, `THREE.Clock`, `Timer.getDelta()`, `Date.now()`, `performance.now()`, or unseeded `Math.random()`.
2. **Zero off-screen narration**: Immersion is 100% diegetic. Only in-scene dialogue (NPCs, phone calls, animal cues) and short protagonist whispers/self-talk are allowed.
3. **One-shot POV immersion**: Keep the camera continuously inside the protagonist's head (`plano-sequência`). Use hard cuts only for true location/time jumps; otherwise transition via head turns, walking, or entering/exiting vehicles.
4. **Clean 3D frame**: Never draw game HUDs (`REC`, battery icons, corner clocks) inside Three.js. Show time/messages diegetically on the 3D smartphone screen. Burn word-by-word karaoke subtitles post-render in FFmpeg so lens distortion never warps text.
5. **Segmented incremental rendering**: Split every episode into contiguous time segments (`seg_01`, `seg_02`, `seg_03`). `scripts/render-segment.mjs` tracks per-segment SHA-256 hashes in `out/segments/render-cache.json` and automatically skips unchanged segments. Never wipe or re-render unaffected segments during surgical fixes unless `--force` is explicitly requested.
6. **Calibrated hardware & FFmpeg 9.1 defaults**:
   - Always launch Playwright with full Chromium (`channel: "chromium"`) + ANGLE D3D11 + native WebGPU (`--enable-unsafe-webgpu`). Never revert to `chromium_headless_shell` (falls back to CPU software rendering and crashes Dawn WebGPU on Windows).
   - Default segment capture is `jpeg` quality `96` (`-vcodec mjpeg` converted via `libswscale` BT.601 full-range -> BT.709 limited `yuv420p`; `~59–92 ms/frame`). Keep `png` for `scripts/qa-gate.mjs` byte-exact determinism (`max_diff === 0`) and `--look-check` stills.
   - Always include `fd` in `-protocol_whitelist file,pipe,fd` for any FFmpeg 9.1 stdin/pipe input (`-i -`).
7. **Full 3D protagonist required**: Even in first-person POV, the protagonist ALWAYS exists as a complete 3D character (`assets/characters/protagonista.glb`) registered in `assets/catalog.json`.

## Política Anti-Plástico e Sourcing Obrigatório de Assets

1. **Proibido cenário de plástico / primitivas lisas**: é PROIBIDO gerar superfícies visíveis (paredes, piso, terreno, acostamento, balcão, móveis, postes, árvores ou props) usando primitivas lisas (cubos, cones, cilindros) com cor sólida chapada sem textura PBR real. *"PBR fosco"* significa mapa de textura real com variação de `roughness` e `normalMap` — NUNCA cor sólida lisa.
2. **Sourcing automático obrigatório (sem o usuário precisar pedir)**: antes de criar ou alterar qualquer cenário, prop, vegetação ou iluminação de céu, o agente DEVE consultar e baixar assets reais seguindo esta hierarquia:
   - **Poly Haven:** obrigatório para céus **HDRI reais 2K** (dia, entardecer, noite — salvos em `Assets/hdri/`) e texturas PBR 1K/2K (`albedo` + `normal` + `roughness`) para asfalto, terra/cascalho, grama, concreto, reboco, madeira e metal desgastado, além de vegetação/props disponíveis.
   - **Sketchfab e Poly Pizza:** obrigatório buscar e importar modelos 3D reais texturizados (`.glb`) para construções, interiores, balcões, caixa registradora, prateleiras, geladeiras, árvores/pinheiros com folhagem em alpha, postes e props narrativos.
   - **Modelagem manual/procedural:** permitida APENAS para estrutura base (paredes/piso/terreno/caixas invisíveis `Col_`), obrigatoriamente revestida com texturas PBR reais do Poly Haven. Se algum prop não existir nas 3 bibliotecas, **AVISAR o usuário antes** em vez de colocar um cubo cinza como placeholder.
3. **Gate Anti-Plástico no QA (POV + Câmera Livre + Dia `13h`)**: quando o entregável envolver mundo/cenário, o Orquestrador NÃO pode extrair look-check apenas do POV — deve auditar também a **vista diurna (`13h`)** e a **Câmera Livre** (inspecionando acostamento, árvores, céu e interiores). Qualquer árvore de cone, céu sem nuvens/HDRI ou objeto liso sem textura reprova automaticamente a entrega.
4. **Gate Obrigatório de Veículo & Rig (Anti-Clipping em 4 Ângulos)**: sempre que alterar veículo, personagem sentado, mãos no volante ou entrada/saída (`driving_cockpit`, `enter_car`, `exit_car`), o Orquestrador DEVE auditar obrigatoriamente **4 ângulos antes de aprovar**:
   - **Vista lateral baixa rente ao chão (`y ≈ 0.65 m`)**: reprova automaticamente qualquer pé/sapato vazando abaixo do assoalho do carro ou porta batendo na perna;
   - **Zoom 1:1 das mãos no volante em POV** (quadro único em alta resolução, nunca reduzido em miniatura): reprova dedos em punho fechado furando aro ou raios;
   - **Sequência de POV durante `exit_car` e `enter_car` (5+ quadros)**: reprova qualquer pescoço oco, gola ou ombro invadindo a lente;
   - **Sequência lateral baixa de `exit_car` e `enter_car` (6 quadros cada)** + **Prancha de Movimento (`0.35s`)** nas transições `locomotion → hero_clip`: confirma abertura/fechamento sincronizado da porta pela `seatRig` (nunca fechando antes do corpo sair do arco da porta), contato físico real e zero deslize de pés no asfalto.
   - **Calibração no Blender primeiro (`blender-specialist` via `--background`):** encaixes de pés no tapete/pedais, dedos no aro do volante, folga de saída da porta e clipes `Hero_*` devem ser calibrados **no Blender com veículo/cenário + personagem juntos** (`tools/blender-calibrate-*.py`) e validados por prancha Workbench (Portão 2), nunca mascarados apenas com offsets chutados em JS.
5. **Receita Comprovada de Execução (Lições Travadas — Blender 5.3.1 + Poly Haven + Three.js r188)**:
   - **Pinheiros/árvores realistas no orçamento WebGPU (`~900 tris`):** modelos hero do Poly Haven (`pine_tree_01`, `fir_tree_01`) modelam cada agulha como triângulo sólido (`280k–687k tris`); NUNCA usar `Decimate` bruto sobre agulhas 3D (deixa a árvore pelada e pesada). Combinar **tronco PBR real do Poly Haven + cartões arqueados de galhos com folhagem em alpha cutout (`alphaTest >= 0.38`, `transparent: false`, `DoubleSide`)** e distribuir via `THREE.InstancedMesh` em `engine/instance-scatter.mjs` (`assets/props/scatter_pine_a.glb`, `scatter_pine_b.glb`).
   - **Arbustos e pedras sem primitivas toscas:** PROIBIDO gerar arbustos com planos cruzados ou pedras com `IcosahedronGeometry`. Usar exclusivamente `.glb` reais texturizados (`assets/props/scatter_bush.glb` ← `shrub_01`, `assets/props/scatter_rock.glb` ← `boulder_01`) instanciados com base levemente enterrada (`y = -0.04m`) e `excludeBoxes` travados no `catalog.json`.
   - **Packs multi-peça do Poly Haven:** ao importar pacotes como `modular_electricity_poles` ou `mounted_fluorescent_lights`, **inspecionar a hierarquia de nós** e extrair o conjunto completo correto (`preset_01_pole` + filhos para o poste completo; `mounted_fluorescent_lights_a` para 1 luminária simples) — nunca usar filtro genérico "maior malha" (que pode isolar apenas uma ferragem flutuante ou importar 7 luminárias juntas).
   - **Exportação `.glb` PBR completa e leve:** conectar os 3 mapas reais (`Diffuse` sRGB + `nor_gl` Non-Color + `Rough` Non-Color), desconectar `Displacement`, manter `1024px` nas superfícies hero (asfalto, acostamento, terreno, reboco, piso) e `512px` nos props/scatter, e exportar com `export_image_format="WEBP"` (`quality: 82`) — reduz cenários completos de `>50 MB` para `~3.5 MB` mantendo nitidez PBR.
   - **Engine r188 (Céu + Sombras + Telemetria):** usar os 3 HDRIs 2K reais em `assets/hdri/` (`HDRLoader` + `PMREMGenerator` + `scene.environmentNode` + blend de neblina no horizonte TSL); calibrar `sunLight.shadow` (`±30 m`, `bias: -0.00065`, `normalBias: 0.068`, `radius: 1.6`) para zero *shadow acne* às `13h/18h`; usar `renderer.info.autoReset = false` + `reset()` por frame lendo `render.drawCalls` (nunca `render.calls` cumulativo).

## Skill Coexistence, Hybrid Pipeline (5 Gates) & Blender `--background` Workflow (v1.3)

- **Hybrid Agent Topology**:
  - **Orchestrator** (`AGENTS.md` + `SKILL.md`): routing, declarative docs (`ENGINE_REFERENCE.md`), `npm run lint`, `qa-gate` / `lookcheck:engine`, 4-angle & anti-plastic visual audits. Never reads `References/vendor/` directly or writes Three.js/Blender code itself.
  - **`director-viral-pov`** (`.agents/agents/director-viral-pov.md`): creative viral director for **real episodes** (never wastes cycles on `ep00_teste`). Rewrites `storyboard.json` and `catalog.json` lighting for *Fears to Fathom* tension, consumes real voice durations (`dialogue_timing.json`) from `voice-specialist` before locking cuts, delegates surgical fixes to `blender-specialist`, `threejs-specialist`, and `voice-specialist`, and validates with `--motion-qa`, `--filmstrip`, and `preview:draft`.
  - **`blender-specialist`** (`.agents/agents/blender-specialist.md`): ALL Blender 5.3.1 actions run headless via **`blender --background --python tools/<script>.py`** — mandatory asset sourcing (Poly Haven → Sketchfab → Poly Pizza), matte PBR sets/vehicles/props, `Socket_*`/`Col_*`/`Interact_*` markers, and `Hero_*` contact-accurate clips with Gate 2 Workbench contact proof.
  - **`threejs-specialist`** (`.agents/agents/threejs-specialist.md`): Three.js r188 WebGPU/TSL engine implementation (`engine/`, `lab/`), 1 module from `References/vendor/` per delegation, combining `keyframes[]` locomotion + `heroClips[]` anchored on `anchorSocket` + `seatRig` auto-door + episode `preset`s.
  - **`voice-specialist`** (`.agents/agents/voice-specialist.md`): local VoxCPM2 CPU casting (`assets/voices/voices_catalog.json` + `ref.wav`), PT-BR normalization of `dialogue.json`, `tools/voxcpm-*.py` maintenance, real timing export (`dialogue_timing.json` handed off to `director-viral-pov` before locking `storyboard.json` cuts), and deterministic 3-layer `30 fps` lip-sync (`audio/lipsync/<line_id>.json`).
- **5 Production Gates**: Gate 0 (Hybrid Breakdown → User OK) → Gate 1 (Anti-Plastic Assets `13h` + Free-Cam) → Gate 2 (`Hero_*` Blender Contact Proof) → Gate 3 (Deterministic Three.js r188 Engine) → Gate 4 (Automated QA `max_diff: 0` + 3×3 Matrix + `--motion-qa` + `--filmstrip` 8-frame strips + 4-Angle Rig Gate + optional `npm run preview:draft` → User OK before MP4 render).

## Olhar de Diretor de Animação (Isto é uma Animação, NÃO um Jogo)
- **Por que esta regra existe:** passar em `lint: 0`, `max_diff: 0` e `0` erros 404 prova apenas que o código não quebrou — **não** prova que a cena funciona como animação. Quando a produção depende de atalhos típicos de jogo (waypoints em linha reta com parada e giro no eixo, portas abrindo/fechando por relógio sem toque, trava numérica fechando porta em 2 frames, carona tocando `Driving` em volante invisível ou carro derrapando para alinhar), a imersão morre no primeiro segundo.
- **Critério obrigatório de direção (aplicado antes de qualquer entrega):**
  1. **Contato físico real = `Hero_*` no Blender (nunca gambiarra em JSON):** abrir/fechar porta de carro, empurrar porta de loja, pegar objeto ou apoiar no balcão deve ser animado com ator + malha real juntos no Blender (`Hero_*`), nunca porta abrindo sozinha por telecinese ou batendo em 2 frames por curva numérica.
  2. **Trajetória orgânica (zero waypoint de jogo):** proibido andar em linha reta → travar → girar no próprio eixo → voltar a andar. Toda locomoção precisa de curva suave, antecipação e continuidade de intenção.
  3. **Coerência de atuação por papel:** cada ator deve usar pose/clipe compatível com seu papel físico (ex.: passageiro no carona NUNCA usa `Driving` com mãos em volante invisível).
  4. **Física crível de veículos:** trajetórias de carros devem respeitar raio de curva e desaceleração naturais, sem deslize lateral artificial para "alinhar" na vaga.

## Falha Objetiva = Correção Automática Antes de Responder (Trava Dura)
1. **Technical-only sign-off**: The Orchestrator may ONLY certify technical health (`lint: 0`, `max_diff: 0`, `--motion-qa` telemetry, `calls` / `tris` budget).
2. **User owns pacing & life approval**: Approving pacing, acting, tension, and visual "life" belongs **exclusively to the user** (running `npm run preview:draft` locally outside the agent turn).
3. **Zero praise / zero self-approval**: NEVER write "ficou ótimo", "incrível", "perfeito", or "aprovado visualmente" in delivery or Gate 4 reports.
4. **Rigid split — Objective Failure vs. Subjective Risk**:
   - **Objective Failure (BLOCKING):** requested criterion missing in sheet (e.g., asphalt requested, grass visible), clipping/interpenetration, desynced door, broken physics (360° spin), gross bloom blowout, `404` error, or **`teleport: true` / pop-in visible in POV or in any CCTV monitor**.
   - **Subjective Risk (only item allowed in `Pontos ainda mortos`):** pacing, acting, camera weight, or lighting nuance.
5. **Ban on "quer que eu arrume?"**: If ANY Objective Failure appears in the sheet, STOP — it is **FORBIDDEN** to hand back the turn or ask the user whether to fix it. Dispatch the specialist and revalidate automatically (up to 2 short cycles). Only respond once all Objective Failures are zero — or, if still failing after 2 cycles, open explicitly with **`STATUS: BLOQUEADO`** detailing the technical cause.
6. **Permanent Anti-Timeout per-scene QA rule**: Do NOT run 31-frame `5 fps` `--scene-audit` loops or render MP4s (`preview:draft`) inside the agent turn. Validate per scene with `npm run lint`, `max_diff: 0`, `0` 404s, `draws`/`tris` telemetry, and **1 single 8-frame contact sheet (`--exact-strip`)**, then hand the user the exact PowerShell command to render the draft MP4 locally.

## Liberdade Criativa, Regra da Elipse & Trava Anti-Drop
1. **Creative Freedom**: The script defines dramatic intent, turns, and dialogue — NOT literal choreography or dead real-time travel. Adapt distances, starting positions, and dialogue timing to keep natural human speed (`1.1–1.4 m/s`) and total runtime around `35–45s`.
2. **Ellipsis Rule**: If a real walk takes longer than `3–4s` with no visual escalation, do NOT film dead travel and do NOT teleport in front of POV or CCTV. Look away toward a diegetic element that **does not show the spawn point**, fire the event SFX (engine, door slam, chime), and reveal the actor already arriving when POV turns back.
3. **Anti-Drop Lock**: `teleport: true` / actor pop-in next to a vehicle is strictly FORBIDDEN while visible in POV or any CCTV screen. Only two valid options exist: (a) continuous exit mechanic validated in `ep_b2b3_teste`, or (b) genuine off-screen ellipsis outside every visible frame.
- **Skill coexistence & precedence**: Blender support skills (`blender-core`, `blender-animation`, `blender-camera-framing`, `blender-lighting-lookdev`, etc.) are used by `blender-specialist`. Whenever there is any conflict, `SKILL.md` (`pov-suspense-3d`) and `references/threejs-r188-guardrails.md` have **maximum precedence** — never apply Toon/Line Art shaders, EEVEE final video rendering, or 24 fps in place of the Three.js matte PBR 30 fps pipeline.
- **Real character asset workflow**:
  - **Humanoids**: Mixamo (`With Skin` base mesh + `Without Skin` animation clips at `30 fps`, `Keyframe Reduction: none`, `In Place` for locomotion clips, `Hero_*` prefix for socket-anchored physical contact clips), consolidated as named NLA tracks inside the exported `.glb` via headless `--background` Python scripts.
  - **Quadrupeds**: Pre-animated `.glb` models sourced from Sketchfab (normalized, matte PBR checked, and registered in `assets/catalog.json`).

## Mandatory Production Workflow

Execute steps in this exact order using paths relative to the project root:

0. **Read the consolidated Engine Reference first (saves tokens & avoids scanning all source files)**:
   Before editing `engine/`, `lab/`, `scripts/`, `tools/`, or episode JSONs, read [Aprendizado/ENGINE_REFERENCE.md](Aprendizado/ENGINE_REFERENCE.md) first so you immediately know every module, API, JSON contract, coordinate convention, and shared SFX/asset without opening each source file individually. Only open a specific module when editing it. Whenever you change engine/script behavior, update `Aprendizado/ENGINE_REFERENCE.md` in the same task.
1. **Verify machine capabilities (first run on a machine or after driver/tool changes)**:
   Run `node scripts/doctor.mjs --json`. Confirm hardware GPU detection (`Radeon 760M` / `amd rdna-3` or equivalent), FFmpeg filters, and `ms/frame` budget.
2. **Audit available assets**:
   Read `assets/catalog.json`. Never invent asset paths, animation clip names, or `Socket_*` names that are not registered in the catalog.
3. **Process episode voices & raw audio first (`voice-specialist`)**:
   - Build or update `episodes/<ep>/dialogue.json` (PT-BR spoken natural text, acting directive via `voiceStyle` or leading `(...)`, `seed`).
   - Synthesize local `48 kHz` WAVs (outside agent turn for batches >1 line or `timesteps >= 10`) using `C:\voxcpm2\VoxCPM\.venv\Scripts\python.exe tools/voxcpm-generate-dialogue.py --episode episodes/<ep> --mode draft|final`, which exports `episodes/<ep>/audio/dialogue_timing.json` and 3-layer `30 fps` curves in `episodes/<ep>/audio/lipsync/<line_id>.json` (re-measure existing `.wav` files in <1s via `tools/voxcpm-measure-timing.py`).
   - Lock `storyboard.json` cuts only after checking `durationSec` / `trimStartSec` / `trimEndSec` in `dialogue_timing.json`.
   - Then run `node scripts/audio-pipeline.mjs --episode episodes/<ep> --json` to generate `lipsync.json`, `-14 LUFS` spatialized `out/audio_master.wav`, and `out/subtitles_karaoke.ass` before 3D rendering starts.
4. **Author `episodes/<ep>/storyboard.json`**:
   Follow `references/direction-pov-rules.md` and `references/visual-f2f-lighting.md`. Ensure a hook in the first 2 seconds, natural reaction pauses (`0.4s–1.2s`), continuous segments, and a cliffhanger ending that exports `ending-state.json` for the next episode.
5. **Static lint before preview or render**:
   If any file under `engine/` or `lab/` was edited, run `node scripts/lint-r188.mjs engine lab --json` and resolve every error before opening Chromium.
6. **Interactive Web Preview + Look-Check Checkpoint (MANDATORY STOP)**:
   - Launch `npm run preview` (`node scripts/preview-server.mjs --port 4173`) and instruct the user to open `lab/preview.html?episode=episodes/<ep>` (fullscreen viewport with floating overlay controls: POV/Free-Cam with rotate + pan/drag + wheel dolly + world coordinate picker `Alt+Click`, live Engine Environment time-of-day/mood/fog switcher, 9:16 framing guide + safe zones, and live WebGPU draw-call/triangle telemetry).
   - Generate the Look-Check contact sheet (`4` to `6` key frames across segments) and verify determinism (`max_diff === 0`) via:
     `node scripts/qa-gate.mjs --entry lab/preview.html --episode episodes/<ep> --look-check --json`
   - **STOP and wait for user approval** before rendering full 30 fps segments.
7. **Dry-run and incremental segmented render**:
   - Inspect cache hit/miss decisions first: `node scripts/render-segment.mjs --episode episodes/<ep> --segment all --dry-run --json`.
   - Render pending segments: `node scripts/render-segment.mjs --episode episodes/<ep> --segment all --json` (automatically skips up-to-date segments via `render-cache.json`).
   - For surgical fixes after review, edit `storyboard.json` and re-run `--segment all` (cache skips clean blocks) or explicit `--segment seg_02` / `--segment seg_02,seg_03`.
8. **Assemble final master & run QA gate**:
   - Combine segments + `-14 LUFS` spatial audio mix + karaoke `.ass` subtitles (`BT.709`, `yuv420p`, `+faststart`):
     `node scripts/assemble.mjs --episode episodes/<ep> --json`
   - Run full verification:
     `node scripts/qa-gate.mjs --episode episodes/<ep> --video episodes/<ep>/out/final.mp4 --entry lab/preview.html --json`
   - Confirm `max_diff === 0` out-of-order determinism, `bt709` color tags (`iec61966-2-1`, range `tv`), `yuv420p`, zero unexpected black/freeze intervals, and inspect the generated `contact_sheet.png`.

## Request to Script Map

| Task | Command |
| :--- | :--- |
| Check Node, FFmpeg, Whisper, Playwright, GPU benchmark | `node scripts/doctor.mjs --json` |
| Prepare/validate `.glb` inside Blender (offline) | `blender --background <file.blend> --python tools/blender-export-glb.py -- --out assets/sets/<name>.glb --kind set` |
| Pack Mixamo base FBX + `In Place` clips into matte `.glb` | `blender --background --python tools/blender-pack-mixamo.py -- --base-fbx <tpose.fbx> --texture <tex.png> --out assets/characters/<name>.glb --clips <clip1.fbx> ...` |
| Lint Three.js r188 & determinism rules | `node scripts/lint-r188.mjs engine lab --json` |
| Launch interactive Web Preview Lab | `node scripts/preview-server.mjs --port 4173` |
| Cast voice reference (`ref.wav`) locally via VoxCPM2 | `C:\voxcpm2\VoxCPM\.venv\Scripts\python.exe tools/voxcpm-generate-dialogue.py --casting lucas,lewis,josh,kate --mode final` |
| Generate episode dialogue WAVs + timing + 3-layer lip-sync | `C:\voxcpm2\VoxCPM\.venv\Scripts\python.exe tools/voxcpm-generate-dialogue.py --episode episodes/<ep> --mode draft` |
| Re-measure existing `.wav` timing + 3-layer lip-sync (<1s) | `C:\voxcpm2\VoxCPM\.venv\Scripts\python.exe tools/voxcpm-measure-timing.py --episode episodes/<ep> --json` |
| Build lip-sync, spatial audio (-14 LUFS), karaoke `.ass` | `node scripts/audio-pipeline.mjs --episode episodes/<ep> --json` |
| Generate Look-Check stills + determinism check | `node scripts/qa-gate.mjs --entry lab/preview.html --episode episodes/<ep> --look-check --json` |
| Run mathematical Motion QA + 8-frame Action Filmstrips | `node scripts/qa-gate.mjs --entry lab/preview.html --episode episodes/<ep> --motion-qa --filmstrip --json` |
| Render fast 5–6s motion draft (`360×640 @ 15 fps`) | `npm run preview:draft -- --episode episodes/<ep> --from 0 --to 6 --json` |
| Preview cache hit/miss plan before render | `node scripts/render-segment.mjs --episode episodes/<ep> --segment all --dry-run --json` |
| Render changed segments (incremental cache) | `node scripts/render-segment.mjs --episode episodes/<ep> --segment all --json` |
| Render specific segment(s) | `node scripts/render-segment.mjs --episode episodes/<ep> --segment seg_02 --json` |
| Assemble segments + audio (-14 LUFS) + karaoke | `node scripts/assemble.mjs --episode episodes/<ep> --json` |
| Full QA gate on final video | `node scripts/qa-gate.mjs --episode episodes/<ep> --video episodes/<ep>/out/final.mp4 --entry lab/preview.html --json` |

## References (Load Only When Relevant)

- [Aprendizado/ENGINE_REFERENCE.md](Aprendizado/ENGINE_REFERENCE.md) — **Read FIRST before touching engine/scripts/episodes**: complete map of every module, `window.__THREE_VIDEO__` API, vehicle spline kinematics, phase-locked locomotion, dynamic environment/fog, JSON contracts, CLI scripts, and shared assets (avoids reading every source file). Keep it updated whenever engine architecture changes.
- [references/direction-pov-rules.md](references/direction-pov-rules.md) — Open when writing `storyboard.json`, pacing a 35s–60s one-shot POV scene, choreographing car entry/driving, or planning cliffhangers and `ending-state.json`.
- [references/visual-f2f-lighting.md](references/visual-f2f-lighting.md) — Open when choosing daylight/night lighting moods, optional fog, horizon closure, FOV range (`105°–112°`), or auditing Look-Check visuals.
- [references/threejs-r188-guardrails.md](references/threejs-r188-guardrails.md) — Open when editing `engine/`, `lab/`, or `scripts/`, TSL shaders, `SkinnedMesh` rigs (humanoid/quadruped), 6 Shape Keys, `Socket_*` attachments, or debugging Chromium/FFmpeg 9.1 capture.

## Final Report Format

Always end a completed checkpoint or render task with this exact structure:
- `Status:` `Done:` or `Failed:`
- `Episode:` episode folder, segments rendered vs. skipped (cache hits)
- `Output:` video path, resolution, fps, duration, codec, `pix_fmt`, color tags, loudness (LUFS)
- `QA:` determinism (`max_diff`), `blackdetect`/`freezedetect`, `ffprobe` pass/fail
- `Look:` exact path of inspected `look_check.png`, `filmstrip_*.png`, or `contact_sheet.png`
- `Pontos ainda mortos / riscos de movimento:` mandatory list of at least 3 concrete defects spotted in `--motion-qa` telemetry and `--filmstrip` sequences (zero praise, zero visual self-approval)
- `Notes:` backend used (`webgpu` or `webgl2`), `ms/frame` average, warnings, or next surgical fix recommended