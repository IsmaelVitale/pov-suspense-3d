# Referência Completa da Engine — `pov-suspense-3d`

> **Propósito deste documento:** mapa técnico único e atualizado de toda a engine, scripts CLI, contratos JSON e biblioteca de assets. **Leia este arquivo primeiro** antes de abrir múltiplos arquivos em `Engine/`, `lab/`, `Scripts/` ou `Tools/` — só abra um módulo específico quando for editá-lo diretamente.
> **Regra de manutenção:** sempre que adicionar, renomear ou alterar comportamento/contratos na engine ou nos scripts, atualize a seção correspondente aqui.

---

## 1. Visão Geral & Mapa de Pastas

- **Runtime pinado:** `three@0.188.0` (`three/webgpu` + `three/tsl` + `three/addons/...`), Node.js 22+, Playwright Chromium completo (`channel: "chromium"` + ANGLE D3D11 + WebGPU nativo), FFmpeg/FFprobe 9.1, Blender 5.3.1 (offline `--background` ou live MCP).
- **Invariante absoluto:** todo frame é função pura de `t = frame / fps` (`30 fps`, `1080×1920`, `max_diff === 0` em saltos fora de ordem).

| Pasta / Arquivo | Função |
| :--- | :--- |
| `Engine/scene-runner.mjs` | Orquestrador central: carrega cenário, veículos, atores, POV, pós-processamento e expõe `window.__THREE_VIDEO__`. |
| `Engine/style-preset.mjs` | Iluminação, presets de mood, ciclo contínuo `00h–24h` (`timeOfDay`), `SkyDome` TSL, neblina `FogExp2`, lanterna, estilo fosco F2F e `RenderPipeline` TSL. |
| `Engine/character-rig.mjs` | Atores (`humanoid` / `quadruped`): locomoção determinística sem *foot sliding*, `heroClips[]` ancorados em `anchorSocket` (`blendIn`/`blendOut`), crossfade temporal, gestos em tempo local, *look-at* pescoço+cabeça, 6 Shape Keys + lip-sync. |
| `Engine/pov-camera.mjs` | Câmera em 1ª pessoa: 7 modos fechados, lag determinístico (`0.08s`), foco no celular (`76°`) e âncora no banco do carro. |
| `Engine/pov-body.mjs` | Corpo 3D completo do protagonista (`protagonista.glb`), oculta cabeça em POV (restaura no Free-Cam) e resolve IK de 2 ossos nos braços (`solveArmIK`). |
| `Engine/pov-hands.mjs` | Mãos POV, acoplamento de props (`phone`, `flashlight`, `keys`, `cup`) e transição/snap para sockets do mundo/carro (`Socket_*`). |
| `Engine/phone-screen.mjs` | Tela dinâmica do celular 3D (`CanvasTexture` `480×960` sRGB): mensagens sequenciais 1-a-1 (`msg.t` + `msg.typingStart`), barra de sinal / `SEM SERVIÇO` (`signalBars`, `noService`, `signalDropAt`), modo ligação (`call`: `incoming`/`active`/`ended` com cronômetro `MM:SS` determinístico) e destaque `"urgent": true`. |
| `Engine/weather-fx.mjs` | Clima e partículas 100% determinísticas (`dry \| mist \| rain`, 1 `InstancedMesh` por camada): mariposas orbitando luminárias, poeira sutil em suspensão, fiapos de névoa rasteira no asfalto, chuva 9:16 inclinada (com exclusão da cabine do carro) e gotas TSL escorrendo nos vidros/para-brisa. |
| `Engine/surface-detail-tsl.mjs` | Ruído procedural *world-space* TSL + variação de rugosidade fosca F2F (`0.72–0.95`, `enhanceSetMaterialsTSL`) preservando `map`/`normalMap` existentes, e **espelho retrovisor interno planar (`reflector()`)** para veículos (`createRearviewMirrorReflector`). |
| `Engine/instance-scatter.mjs` | Espalhamento ambiental determinístico assíncrono (`await createInstanceScatter`) via `GLTFLoader` + `THREE.InstancedMesh` carregando modelos `.glb` reais texturizados em `Assets/props/` (`scatter_pine_a/b.glb`, `scatter_bush.glb`, `scatter_rock.glb`, zero primitivas procedurais), com alpha-cutout WebGPU (`alphaTest >= 0.38`, `DoubleSide`) e `excludeBoxes` por cenário no `catalog.json`. |
| `Engine/world-collision.mjs` | Sistema determinístico (`max_diff === 0`) de colisão cápsula XZ × AABB estático (`Col_*`, `setMeta.colliders` ou auto-extração de paredes/muretas/balcões/postes) + OBB dinâmico rotacionado de veículos (`registerVehicle`, `resolveCharacterPosition`), liberando `activeVehicleId` apenas em `driving_cockpit`/`enter_car`/`exit_car`/`panic_scan`. |
| `Engine/cctv-monitor.mjs` | Monitor de segurança CFTV determinístico (`createCctvMonitorController`): renderiza câmera `Socket_CCTV_Cam04` em `RenderTarget(512, 384)` (com feed temporal futuro `t + deltaSeconds` via `storyboard.cctv.futureScene`), `async renderFeed()` com `forceUpdateSkinnedMeshes` + flush `onSubmittedWorkDone` antes de restaurar o presente (corrige cache de `SkinningNode` por `nodeFrame.frameId` no WebGPU r188), HUD `CanvasTexture` (`CAM 04`, ponto vermelho piscando, timestamp `HH:MM:SS`, modos `fullscreen` e `grid4`), scanlines/vinheta/grão TSL guiados por `uFrame` e inversão vertical de `V`. |
| `Engine/style-preset-f2f.mjs` | **Legado não importado** (substituído por `style-preset.mjs`). |
| `lab/preview.html` | Preview Lab tela cheia (`100vw×100vh`) com HUD flutuante sobreposto, Câmera Livre (girar/arrastar/scroll/WASD/medir), Ambiente ao vivo e modo headless `render=1`. |
| `Scripts/` | CLIs Node.js: `doctor.mjs`, `lint-r188.mjs`, `preview-server.mjs`, `audio-pipeline.mjs`, `render-segment.mjs`, `render-draft.mjs`, `assemble.mjs`, `qa-gate.mjs` (`audio-to-lipsync.mjs` é legado). |
| `Tools/` | Scripts Blender `--background` (`blender-export-glb.py`, `blender-pack-mixamo.py`, etc.) e pipeline local de voz/lip-sync VoxCPM2 CPU (`voxcpm-generate-dialogue.py`, `voxcpm-measure-timing.py`). |
| `Assets/` | `catalog.json` + `.glb` (`sets/`, `vehicles/`, `characters/`, `props/`) + vozes de referência VoxCPM2 (`Assets/voices/voices_catalog.json` + `Assets/voices/<ator>/ref.wav`) + biblioteca reutilizável de SFX/BGM ElevenLabs (`Assets/sfx/`). |
| `Episodes/<ep>/` | Arquivos declarativos do episódio: `storyboard.json`, `dialogue.json`, `audio/dialogue_timing.json`, `audio/lipsync/<line_id>.json`, `lipsync.json`, `ending-state.json` e saídas em `out/`. |

---

## 2. Pipeline de Execução de Cada Frame (`Engine/scene-runner.mjs`)

Função `evaluateFrame(frameIndex)` (chamada por `seek(frameIndex)`):
1. **Veículos (`evaluateVehicleAtTime`)**: atualiza posição, `yaw`, `pitch` de suspensão, porta (`Car_Door_FL`), volante (`Car_Steering_Wheel`), giro das 4 rodas (`-distanceTraveled / wheelRadius`), faróis calibrados (`SpotLight` `31.5`, `decay: 1.45`, sem sombra + 2 cones volumétricos respeitando `forwardAxis`), luz de painel (`dashLight`) e luz interna da cabine (`cabinLight`) com `lerpColors` contínuo dia↔noite.
2. **Tela do celular 3D (`phoneScreenController.updateForTime`)**: redesenha `CanvasTexture` apenas quando muda o bloco ativo em `pov.phoneScreens`.
3. **Câmera POV (`povCameraController.apply`)**: resolve pose em mundo ou acoplada ao `Socket_Driver_Eye`, aplica *sway*/*bob*/*tremor* determinístico e retorna `laggedLookAt` (`t - 0.08s`).
4. **Âncora solar e céu (`atmosphere.updateSunAnchor`)**: mantém `Procedural_SkyDome` e frustum de sombra do sol centrados no protagonista (ou na Free-Cam quando ativa).
5. **Corpo e mãos POV (`povBodyController.updateBasePose` → `povHandsController.update`)**: posiciona `protagonista.glb`, oculta cabeça em POV (`showHead = freeCam.enabled`), resolve IK de braços para props ou `Socket_*` e posiciona a lanterna (`flashlightController`).
6. **Atores (`actor.update`)**: avalia locomoção/clipes, expressões/piscadas, lip-sync (`lipsync.json`) e *look-at* pós-mixer.
7. **Pós-processamento TSL (`postPipeline`)**: atualiza `uFrame` e `tension` (aberração cromática, grão determinístico e vinheta).
8. **Override opcional de Free-Cam**: ativo **somente** no preview interativo (`!renderMode`); nunca interfere em `render=1`.

### API Global Exposta (`window.__THREE_VIDEO__`)

| Método / Prop | Descrição |
| :--- | :--- |
| `ready` | `true` após `renderer.init()`, carregamento dos GLBs, `compileAsync()` e `document.fonts.ready`. |
| `seek(frameIndex, { interactivePlay })` | `async` — avalia `frameIndex`, renderiza `postPipeline` e aguarda `device.queue.onSubmittedWorkDone()`. Com `interactivePlay: true` (somente botão Play em `lab/preview.html`), atualiza `cctvController.renderFeed()` a cada `6` frames (`5 Hz`) e pula o wait extra da GPU. Padrão `false` (`render=1`) mantém `max_diff === 0`. |
| `getMetadata()` | Retorna `{ episodeId, width, height, fps, duration, totalFrames, mood, timeOfDay, fog, fogDensity, defaultEnvironment, availableMoods, segments, lookCheckTimes, isWebGPU }`. |
| `getSegments()` | Retorna `storyboard.segments`. |
| `getEndingState()` | Avalia o último frame e retorna snapshot JSON (câmera, veículos, atores) salvo em `ending-state.json`. |
| `setEnvironment({ moodId, timeOfDay, fogMode, fogDensityOverride, weather, weatherOptions })` | `async` — atualiza horário/clima/neblina/partículas ao vivo na engine (aguarda `compileAsync()` se `castShadow` mudar); retorna `getEnvironmentState()`. |
| `resetEnvironment()` / `getEnvironmentState()` | Restaura ou consulta o ambiente padrão do `storyboard.json`. |
| `setFreeCamEnabled(bool, { spawnBehindPov })` | Ativa/desativa Câmera Livre (restaura cabeça do protagonista enquanto ativa). |
| `setFreeCamPose({ position, yaw, pitch, fov })` | Posiciona diretamente a Câmera Livre. |
| `panFreeCam(deltaRight, deltaUp, { horizontalOnly })` | Arrasta a Câmera Livre no plano da tela (ou plano XZ se `horizontalOnly: true`). |
| `dollyFreeCam(deltaForward)` | Move a Câmera Livre para frente/trás na direção do olhar. |
| `pickWorldPoint(ndcX, ndcY)` | Faz raycast no cenário (ignorando `Procedural_SkyDome`) e retorna `{ hit, point: [x,y,z], distance, objectName }`. |
| `getRenderStats()` | Retorna `{ backend, calls, drawCalls, triangles }` reais de **1 único frame** (`renderer.info.autoReset = false` + `renderer.info.reset()` antes de cada `postPipeline.render()` com guarda contra *cached same-tick pass*). |
| `sampleMotionTelemetry(frameIndex)` | CPU-only (zero render / zero CCTV): chama `evaluateFrame(frameIndex)`, atualiza matrizes da câmera e retorna `{ frame, t, camera (incl. phoneFocus, tension), vehicles, doors, actors }` com `headWorldPos`, `torsoWorldPos`, `headNdc`, `torsoNdc`, `inFrontOfCamera`, `distToCamera`, `isSpeaking`, `isHeroClip`, `isLocomotionClip`, `locoWeight`, `strideMeters`, `clipDuration` e `clipTime`. Usado por `qa-gate.mjs --motion-qa`. |
| `setViewportSize(w, h)` / `dispose()` | Redimensiona renderer/câmera e libera recursos GPU. |

---

## 3. Detalhes Técnicos por Módulo (`Engine/`)

### 3.1 `Engine/style-preset.mjs` — Atmosfera, Horário, Neblina & Pós TSL
- **Presets (`MOOD_PRESETS` e `EPISODE_PRESETS`):** `day_harsh` (13h), `day_overcast` (11h), `dawn_mist` (06h15), `dusk_golden` (18h), `interior_fluorescent` (22h), `night_suspense` (02h12). Episódios também aceitam uma única chave `"preset"` no `storyboard.json` (`madrugada_neblina`, `noite_chuvosa`, `fim_de_tarde_seco`, `dia_claro`), com precedência para overrides explícitos de `mood`/`timeOfDay`/`fog`/`weather`.
- **Horário contínuo (`evaluateEnvironmentForTimeOfDay(hour)`):** interpola suavemente `0.0–24.0h` (arco solar/lunar 3D, gradiente do céu, `HemisphereLight`, `DirectionalLight`, `exposure`, `practicalFactor` que acende/apaga luzes práticas `nightOnly` e parâmetros TSL).
- **Zero recompilação WebGPU, Céu HDRI Real (`Poly Haven 2K`) & IBL (`PMREM`):**
  - `atmosphere.loadHdriEnvironments()` carrega via `HDRLoader` (`three/addons/loaders/HDRLoader.js`) os 3 HDRIs 2K reais em `Assets/hdri/` (`day_2k.hdr`, `dusk_2k.hdr`, `night_2k.hdr`) e pré-gera 3 PMREMs com `THREE.PMREMGenerator` (vinculados via `scene.environmentNode = cubeTexture(...)` para troca instantânea sem recompilação e `postMatrixResetMatch: true`, com fallback procedural caso algum `.hdr` falhe).
  - `Procedural_SkyDome` projeta os 3 HDRIs via `equirectUV(viewDir)` com blend contínuo por `timeOfDay` (`computeHdriEnvironmentParams`) e **blend suave de neblina no horizonte (`uFogColor` × `fogDensity`)** para fundir perfeitamente o chão na neblina sem linha dura nas matrizes 3×3 (`Sem / Leve / Densa`).
  - `scene.fog` é sempre um `THREE.FogExp2` fixo (`density = 0` quando desligada).
  - Níveis de neblina (`getFogDensity`): exterior `none=0`, `subtle=0.0055`, `medium=0.032`, `heavy=0.052`; interior `subtle=0.025`, `medium=0.065`, `heavy=0.12`. Pode ser sobrescrito por `storyboard.fogDensity`.
- **Iluminação narrativa, cones volumétricos e *flicker* (`Engine/style-preset.mjs`):**
  - `bindSetEmissiveLamps(setRoot)`: modula materiais emissivos do cenário `.glb` por `practicalFactor` (apagando fluorescentes/globos às 13h e acendendo no entardecer/noite) + pareamento espacial por menor distância para clonar e piscar independentemente malhas de luzes práticas com `"flicker": true` (`evaluateDeterministicFlicker(t, seed)`), com `dispose()` dos clones. `pLight.visible` permanece `true` (controle só por `intensity` para estabilidade WebGPU).
  - `createPracticalFogCone`: volume atmosférico sob luzes práticas de cobertura (`CylinderGeometry` frustum suave; ou halo esférico se `"fogHalo": true`), escalado por `practicalFactor × fogDensity`.
  - `createVolumetricBeamMesh`: cones volumétricos TSL (`AdditiveBlending` + Fresnel suave nas bordas) acoplados à lanterna POV e aos 2 faróis do carro.
  - Lanterna POV (`createFlashlight`) desligada automaticamente de dia (`practicalFactor <= 0.35`), calibrada à noite (`11.5`, `decay: 1.65`, `penumbra: 0.72`), com origem na lente frontal (`Flashlight_Lens`).
- **Orçamento de sombras:** máximo **1 luz projetando sombra** — sol (`2048×2048`, frustum `±30 m`, `near = 2`, `far = 135`, `bias: -0.00065`, `normalBias: 0.068`, `radius: 1.6` eliminando *shadow acne* em planos rasos às 13h/18h) de dia em exteriores, ou lanterna POV (`1024×1024`, `bias: -0.00015`, `normalBias: 0.02`, `radius: 2.2`) à noite e em interiores (`shouldFlashlightCastShadow`). Luzes práticas/faróis/painel/celular usam `castShadow = false`.
- **Pós-processamento (`createPostPipeline`):** `THREE.RenderPipeline` (`outputColorTransform = false` + `renderOutput()` inline) com:
  1. **GTAO determinístico** (`ao()` em meia resolução, `useTemporalFiltering = false`, `samples: 8`, `radius: 0.55`, `thickness: 0.35` anti-halo, 5-tap suavizado, atenuado por distância e protegido em emissivos/luzes).
  2. **DoF sutil determinístico** (8-tap Poisson *depth-aware* sem render targets extras, protegido por `If(coc > 0.004)` com `.level(0)` para conformidade WGSL e economia de GPU; foco dinâmico via `setFocus()` — trava no celular `~0.44m` quando `phoneFocus > 0`, acompanha `lookDistance` no POV normal e desliga na `Free-Cam`).
  3. **Bloom contido em HDR linear** (`bloom()` alinhado ao `uvG` distorcido via `bloomPass.getTextureNode().sample(uvG)`, `threshold` alto `1.45` à noite / `1.35` de dia, `strength: 0.10–0.16`).
  4. **Óptica POV + Grading F2F:** distorção barrel compensada, aberração cromática cúbica radial (`distSq * 2.4`), ACES Filmic + exposição noturna (`1.04`), *shadow lift* (`0.013`) + *shadow tint* frio noturno, quantização retro suave (`posterizeMix: 0.05–0.09`), grão 1:1 determinístico via `interleavedGradientNoise(screenCoordinate, uFrame)`, vinheta por `tension`, *dithering* triangular IGN anti-banding 8-bit e `scenePass.dispose()`. Aceita override opcional `storyboard.post`.

### 3.2 `Engine/scene-runner.mjs` — Cinemática Contínua de Veículos
- `buildVehicleMotionPlan(keyframes, forwardAxis)`: agrupa trechos móveis contíguos em *runs* usando **Centripetal `CatmullRomCurve3`** + curva distância×tempo **Hermite Cúbica Monótona (Fritsch-Carlson)**.
- **Benefícios:** velocidade $C^1$ contínua entre *waypoints* (zero travadas/paradas intermediárias), `yaw` alinhado automaticamente à tangente da pista, giro das 4 rodas travado em `distanceTraveled / wheelRadius`, **esterçamento visível das rodas dianteiras** (`Car_Wheel_FL`/`FR` em ordem `YXZ`, `rotation.y = steer * frontWheelSteerSign * 0.48`), e *pitch* sutil de suspensão na arrancada/freada (`clamp(accel * 0.0028, -0.024, 0.016)`).
- **Hierarquia esperada em `.glb` de veículo:** `Car_Root`, `Car_Door_FL`, `Car_Steering_Wheel`, `Car_Wheel_FL/FR/RL/RR`, `Socket_Driver_Eye`, `Socket_Car_Door_Handle`, `Socket_Steering_L`, `Socket_Steering_R`, `Socket_Ignition`.

### 3.3 `Engine/character-rig.mjs` — Locomoção, Sincronia & Atuação de Atores
- **Timeline pré-computada (`buildTimelineMeta`):** ordena *keyframes*, acumula distância horizontal real (`cumDist`) e rastreia `clipRunStarts` (segurar o mesmo clipe entre 2 *keyframes* não reinicia o ciclo).
- **Curva de deslocamento (`evalMotionEasing`):** padrão `"trapezoid"` (~0.35s aceleração → velocidade constante → ~0.35s parada); aceita `"linear"`, `"smooth"` ou `"anticipation"` (breve pausa preparatória + micro-assentamento determinístico antes de arrancadas/sustos) por keyframe.
- **Crossfade & Look-At contínuos:** troca sem *pop* entre gestos estacionários (`talking_idle ↔ pointing ↔ body_block`) e na chegada exata de locomoção; `headTrack` interpola suavemente (`0.35s`) ao alternar entre `"camera"` e `[x, y, z]`.
- **Locomoção *phase-locked* (zero *foot sliding*):**
  - Lê `catalogEntry.locomotion` (`idleClip`, `walkClip`, `walkStrideMeters`, `runClip`, `runStrideMeters`, `runThresholdMps`, `moveThresholdMps`, `blendSec`).
  - Quando o ator se move (`speed > moveThresholdMps` e `autoLocomotion !== false`), a engine mistura automaticamente `idle ↔ walk ↔ run` com rampa temporal suave (`blendSec`, evitando saltos secos de braço/pose) e trava a fase do passo exatamente em `(cumDist / strideMeters) * clip.duration`.
  - Ao chegar no destino, volta automaticamente ao clipe parado (`standing_idle`, `alert_idle`, `pointing`, `body_block`, etc.).
- **Clipes críticos ancorados (`actorSpec.heroClips[]`):** `{ start, end, clip, anchorSocket?, position?, yaw?, offset?, yawOffset?, blendIn?: 0.30, blendOut?: 0.35, loop?: false, expression?, headTrack? }`. Durante `[start, end]`, suspende o deslocamento procedural, ancora o ator no socket mundial (`resolveSocketWorld`) e amostra o clipe `Hero_*` em tempo local `t - start` com crossfade determinístico e `max_diff === 0`.
- **Flags úteis em cada keyframe de ator:**
  - `clip`, `clipOffset` (segundos para pular introdução de um gesto), `loop: false` (*one-shot* travado no último frame), `restartClip: true`, `teleport: true` (reposiciona instantaneamente sem acionar caminhada), `autoTurn: false` (impede giro automático na direção do movimento), `autoLocomotion: false`, `easing: "trapezoid"|"linear"|"smooth"`, `expression` (`neutral|tense|suspicious|angry|scared`), `headTrack` (`"camera"` ou `[x, y, z]`).
- **Camada 2 (*Look-At*) & Camada 3 (Facial):** *look-at* pós-mixer em espaço mundial dividido entre **pescoço (35%) e cabeça (65%)**; piscadas determinísticas por seed; 6 Shape Keys (`mouthOpen`, `eyeBlinkL`, `eyeBlinkR`, `browDown`, `browUp`, `mouthTense`) com fallback automático para rotação do osso `Jaw` e micro-aceno de cabeça.

### 3.4 `Engine/pov-camera.mjs`, `pov-body.mjs`, `pov-hands.mjs`, `phone-screen.mjs`
- **Modos de câmera (`pov-camera.mjs`):** `idle_tense`, `walk_cautious`, `walk_hurried`, `enter_car`, **`exit_car`**, `driving_cockpit` (usa `vehicleId`, `seatOffset`, `lookOffset`), **`crouch`** (aceita `crouchOffset`), `peek_side` (aceita `peekSign: -1|1`, `peekAmount`), `panic_scan` e **`whip_pan`** (ou flag `whipPan: true` com antecipação, micro-overshoot e pulso de `+2.5°` FOV).
- **Foco no celular (`phoneFocus: true`):** reduz FOV suavemente para **`76°`**, sobe/abaixa o celular em arco natural de pulso/cotovelo (`raise 0.35s / lower 0.30s`) com micro-respiração e guarda rígida contra *near-plane clipping*, mantendo a metade superior aberta para ameaças ao fundo.
- **Mãos, Corpo Completo & Colisão (`pov-hands.mjs` + `pov-body.mjs` + `world-collision.mjs`):**
  - Cada janela em `pov.hands` define `start`, `end`, `left` e `right` (`item: "none"|"phone"|"flashlight"|"keys"|"cup"`, `phoneFocus`, `socket: "carro_prota:Socket_..."`, `snapSocket`, `holdEnd`). Transições entre props recolhem o item antigo antes de subir o novo e fazem *handoff* contínuo entre sockets diferentes.
  - `pov-body.mjs`: `updateBasePose(t, camState, { showHead, vehicleState, moveSpeedMps, travelDistance, moveYaw, carTransition })` usa o clipe real `driving` calibrado no Blender (`LeftFoot/RightFoot Y = 0.44 m`, dedos em curva anatômica "C", ancorado em `Socket_Driver_Seat`, com fallback procedural + `clampSeatedAnklesAboveFloor` checando `Foot + ToeBase >= floorClearanceY` para rigs sem `driving` como `protagonista.glb`); oculta `Head + Neck` (`0.0001`) em POV e oculta `modelRoot` **somente** no modo POV durante `carTransition` ou olhares laterais `> 73°` (mantendo o personagem **100% inteiro** em Câmera Livre / câmera de segurança); dirige `exiting_car` (`0.00s→3.45s`, com passo extra `+0.36 m` fora do arco da porta) e `entering_car` (`0.40s→4.20s`, `enterRootYaw = seatBodyYaw - π/2`) com **root motion real ancorado no carro** (zero deslize, `getEyeWorldPosition` + `getHipsWorldPosition`).
  - `scene-runner.mjs` (padrão plug-and-play `seatRig`): lê `vehicles.<id>.seatRig` no `catalog.json` (`floorClearanceY`, `doorRadiusMeters`, `doorMaxAngle`, `exitDoorCurve`, `enterDoorCurve`) e sincroniza automaticamente `doorFL` durante `exit_car` / `enter_car` (sem precisar declarar keyframes manuais de porta no `storyboard.json`, salvo `manualDoor: true`), aplicando **trava física do arco da porta** que impede a porta de fechar enquanto `distXZ(hips, doorHinge) < doorRadiusMeters`.
  - `world-collision.mjs`: resolve determinísticamente a cápsula do protagonista (`radius = 0.34 m`) contra AABBs do cenário e OBBs dos veículos antes de posicionar a câmera e o corpo POV (`max_diff === 0`).

---

## 4. Preview Lab (`lab/preview.html`)

- **Modo Headless (`?episode=...&render=1&width=1080&height=1920`):** zero HUD, canvas travado na resolução exata do render (`max_diff === 0`).
- **Modo Interativo (`http://127.0.0.1:4173/lab/preview.html?episode=episodes/<ep>`):**
  - Mundo em **tela cheia (`100vw×100vh`)** com comandos translúcidos sobrepostos.
  - **Câmera (`V`):** alterna `👁️ POV` (com moldura opcional `9:16` e `Zonas` seguras) ↔ `🎥 Livre` (**Esq.** gira ou arrasta conforme ferramenta `🔄/✋`; **Dir./Meio/Shift+Esq.** arrasta pelo mundo, `+Ctrl` desliza em XZ; **Scroll** avança/recua, `Ctrl+Scroll` velocidade; **WASD/Setas + Q/E + Shift** voo).
  - **Coordenadas & Medidor:** exibe `X, Y, Z, Yaw, Pitch` ao vivo com botão **📋 Copiar**; modo **🎯 Medir** (ou **Alt+Clique**) faz raycast e copia `[x, y, z]` + nome da malha.
  - **☀️ Ambiente (Engine):** slider de horário `00:00–23:59`, 6 presets, neblina `Sem | Leve | Média | Densa` + slider de densidade e `↺ Padrão Ep`.
  - **Ocultar UI (`H`):** esconde toda a interface (incluindo moldura 9:16). Rodapé exibe timeline, botões de segmento (`S1..Sn`), áudio (`🔊`) e telemetria ao vivo (`WebGPU · draws · tris`).

---

## 5. Contratos Declarativos JSON

### `episodes/<ep>/storyboard.json`
- Raiz: `episodeId`, `fps` (`30`), `width` (`1080`), `height` (`1920`), `duration`, `set`, `preset` *(opcional `madrugada_neblina|noite_chuvosa|fim_de_tarde_seco|dia_claro`)*, `mood`, `timeOfDay` *(opcional `0–24`)*, `fog` (`none|subtle|medium|heavy`), `fogDensity` *(opcional float)*, `weather` *(opcional `dry|mist|rain`)*, `weatherOptions` *(opcional `{ insects, dust, groundMist, windshieldDrops, rainIntensity }`)*, `post` *(opcional)*, `setDoors[]` *(opcional `[{ node, axis, openSign, keyframes: [{ t, angle }] }]` para portas pivotadas do cenário)*, `cctv` *(opcional `{ enabled, screenMeshName, cameraSocketName, cameraLookAt, fov, baseTimeSeconds, deltaSeconds, modeWindows[], futureScene[] }`)*, `overlays` *(opcional `{ titleCard, thoughts[], choiceAB }` — exibido no preview DOM fora do canvas e queimado pós-render em `out/overlays_f2f.ass` pelo `assemble.mjs`)*, `continueFrom`, `segments[]` (`id`, `start`, `end`, `label`), `vehicles[]`, `pov` (`character`, `baseFov`, `keyframes[]`, `hands[]`, `phoneScreens[]`), `actors[]` (`keyframes[]` + `heroClips[]`), `lookCheckTimes[]`.
- `phoneScreens[]`: `{ t, timeText, battery, signalBars?, noService?, signalDropAt?, contact, status, call?: { caller, subtitle?, status: "incoming"|"active"|"ended", startedAt? }, messages?: [{ from: "them"|"me", text, t?, typingStart?, urgent?: true }] }`.

### `episodes/<ep>/dialogue.json`
- `language`, `duration`, `lines[]` (diálogo diegético/animais que alimentam `lipsync.json` e `.ass`) e `sfx[]` (stems de BGM, ambiência e SFX).
- Campos suportados em `lines[]` e `sfx[]`: `id`, `start`, `audio` (relativo ao episódio; ex. `"../../assets/sfx/..."`), `acoustics` (`close_whisper | room | behind_door | cabin_muffled | phone_call | outdoor_far | bgm_bed | sfx_raw`), `pan` (`-1.0` esq. a `+1.0` dir.), `volume` (float), `loop` (bool), `duration` (corte em segundos), `fadeIn`, `fadeOut`.
- Campos opcionais retrocompatíveis do `voice-specialist` (VoxCPM2) em `lines[]`: `actorId` *(ou `actor`; fallback para `speakerId` via `aliases`)*, `voiceStyle` *(ou `actingDirective`, **sempre em inglês conciso** dentro de `(...)`, pois o VoxCPM2 aceita apenas inglês/chinês em Control Instructions; texto falado após `)` permanece 100% PT-BR)*, `seed`, `cfgValue`, `inferenceTimesteps`, `promptWav`, `promptText` *(par obrigatório no VoxCPM2; ativa Ultimate Cloning e desativa diretivas `(...)`)*, `referenceWav`, `tts` (`false` pula síntese).

### `assets/voices/voices_catalog.json` & Lip-Sync 3 Camadas (`voice-specialist`)
- **Catálogo de vozes (`assets/voices/voices_catalog.json`):** `version`, `engine` (`"openbmb/VoxCPM2"`), `pythonExecutable`, `sampleRate` (`48000`), `defaultParams` (`loadDenoiser: false`, `optimize: false`, `device: "cpu"`, `defaultCfg: 2.0`, `draftTimesteps: 6`, `finalTimesteps: 10`), `lipsyncSchema` (`fps: 30`, `rhubarbBinary: "tools/bin/rhubarb.exe"`) e `actors.<actorId>` (`actorId`, `aliases[]`, `modelAsset`, `facialRig`, `voiceDesignPrompt`, `castingSampleText`, `referenceWav`, `promptWav`, `promptText`, `defaultSeed`, `defaultCfg`, `notes`).
- **Auditoria facial atual dos `.glb`:** `leonard.glb` (`lucas`), `lewis.glb`, `josh.glb`, `kate.glb`, `cliente_bone_vermelho.glb`, `johnson.glb` e `protagonista.glb` têm `0` morph targets e nenhum osso `Jaw` (`facialRig.mode = "none"`, `needsBlenderShapeKeys: true`).
- **Timing consolidado (`episodes/<ep>/audio/dialogue_timing.json`):** `{ episode, fps: 30, lineCount, lines: { <lineId>: { lineId, actorId, speakerId, audio, lipsyncFile, durationSec, sampleRate, rmsDb, peakDb, trimStartSec, trimEndSec, visemeSource, rmsEnvelope30fps } } }` — consumido pelo `director-viral-pov` **antes** de travar cortes no `storyboard.json`.
- **Curva por linha (`episodes/<ep>/audio/lipsync/<line_id>.json`):** `{ lineId, actor, fps: 30, durationSec, sampleRate, rmsDb, peakDb, trimStartSec, trimEndSec, visemeSource ("rhubarb" | "spectral_phonetic_ptbr"), frames: [{ f, t, viseme, jaw, wide, round, emphasis }] }` com visemas Preston Blair (`X, A–H`, bilabiais `P/B/M -> A`), curvas espectrais (`300–3000 Hz`, `1200–3500 Hz`, `300–900 Hz`, `4–8 kHz`, onset) e coarticulação pré-calculada (antecipação 1 frame + ataque ~45 ms / decaimento ~90 ms) para leitura `frames[f]` com `max_diff === 0`.

---

## 6. Scripts CLI (`Scripts/`) & Ferramentas Blender (`Tools/`)

| Script | Função & Notas Chave |
| :--- | :--- |
| `scripts/doctor.mjs --json` | Checa Node 22+, FFmpeg/FFprobe (`zscale`, `ass`, `loudnorm`, `libx264`), Blender, `faster-whisper` e faz benchmark GPU WebGL2 vs WebGPU. |
| `scripts/lint-r188.mjs engine lab --json` | Bloqueia APIs removidas no r188 (`Clock`, `EffectComposer`, `PCFSoftShadowMap`, `LightProbe`, `examples/jsm`, imports de `"three"`, `Math.random`, `crossFadeTo`, `mixer.update(delta)`, relógios em `engine/`). |
| `scripts/preview-server.mjs --port 4173` | Servidor HTTP estático local (`127.0.0.1`) expondo `/vendor/three-addons/` a partir de `node_modules/three/examples/jsm`. |
| `scripts/audio-pipeline.mjs --episode <ep> [--skip-whisper] --json` | Converte stems para 48kHz, gera `lipsync.json`, gera `out/subtitles_karaoke.ass` e mixa `out/audio_master.wav` normalizado em **`-14 LUFS`** (`TP -1.5`). |
| `scripts/render-segment.mjs --episode <ep> --segment all\|seg_02 [--dry-run] [--force] --json` | Renderiza segmentos em Chromium hardware WebGPU (`jpeg` q96 → `libswscale` BT.709 `yuv420p`), pula segmentos intactos via SHA-256 em `out/segments/render-cache.json` e grava `ending-state.json`. |
| `scripts/assemble.mjs --episode <ep> [--no-subtitles] [--no-overlays] --json` | Concatena `out/segments/*.mp4` + `audio_master.wav` (AAC 192k) + `.ass` karaokê + `out/overlays_f2f.ass` (gerado automaticamente de `storyboard.overlays` dentro das Safe Zones 9:16) em `out/final.mp4` (`libx264`, `yuv420p`, `BT.709`, `+faststart`). |
| `scripts/render-draft.mjs --episode <ep> --from 0 --to 6 [--fps 15] [--width 360] [--height 640] --json` | Renderiza rascunho rápido em `out/draft_<from>s_<to>s.mp4` (`360×640 @ 15 fps`, `jpeg` q80, `libx264 ultrafast`, `-crf 24`) para validação humana em movimento real em ~15s. Atalho: `npm run preview:draft -- --episode <ep> --from 0 --to 6 --json`. |
| `scripts/qa-gate.mjs --episode <ep> (--look-check \| --engine-matrix \| --motion-qa \| --filmstrip \| --exact-strip t1..t8 \| --video <mp4>) --json` | Prova determinismo fora de ordem (`[0, mid, last, mid]` → `max_diff === 0` em PNG), gera `look_check.png`, matrizes 3×3 da engine (`look_check_matrix_01.png` / `_02.png` + `look_check_weather.png`), varredura matemática CPU-only **`--motion-qa`** a `0.1s` (`out/motion_qa.json`), pranchas contínuas `--filmstrip`, **prancha enxuta `--exact-strip t1,t2,... --strip-out nome.png`** (padrão anti-timeout de 8 quadros por cena) e auditoria `ffprobe`/`blackdetect`/`freezedetect`. Atalhos: `npm run lookcheck:engine` e `npm run qa:motion`. |
| `tools/blender-export-glb.py` | Valida triângulos, escala aplicada, pivô no chão, sockets/Shape Keys, reduz texturas (`--max-tex`), opcional `--enforce-matte` e exporta `.glb` + snippet de catálogo. |
| `tools/blender-pack-mixamo.py` | Empacota Mixamo `With Skin` (`--base-fbx`) + múltiplos `Without Skin` (`--clips`) em NLA tracks (Blender 5.3 Action Slots), aplica material fosco F2F, normaliza altura (`--height`) e suporta `--strip-root-motion` (converte packs para *In Place* e mede `strideMeters`). |
| `tools/voxcpm-generate-dialogue.py` | Síntese local VoxCPM2 CPU (`C:\voxcpm2\VoxCPM\.venv\Scripts\python.exe`): `--casting <ator\|all>` (padrão `final`, 10 steps) gera `assets/voices/<ator>/ref.wav`, `--episode <ep>` (padrão `draft`, 6 steps) gera falas WAV `48 kHz` mono `PCM_16` com auto-normalização (RMS alvo `-18 dBFS`, teto `-1.5 dBFS`), `--only <id>`, `--dry-run`, cache SHA-256 incremental, `load_denoiser=False`, `optimize=False`, exige `reference_wav_path` quando houver `ref.wav` e atualiza `dialogue_timing.json` + `audio/lipsync/<line_id>.json`. |
| `tools/voxcpm-measure-timing.py` | Extrator puro CPU (<1s/linha, sem carregar VoxCPM2/PyTorch): mede `durationSec`, `sampleRate`, `rmsDb`, `peakDb`, `trimStartSec`, `trimEndSec`, `rmsEnvelope30fps` e curvas 3-camadas (`viseme`, `jaw`, `wide`, `round`, `emphasis` com Rhubarb opcional em `tools/bin/rhubarb.exe` ou fallback fonético-espectral PT-BR). |

---

## 7. Biblioteca de Assets & Coordenadas Mapeadas (`Assets/`)

- **Cenário `posto_vale.glb`:** estrada reta ao longo do eixo `-Z` em `x = 0.0` (largura ~`8.5 m`, `~300 m`); bombas em `[8.29, 0.09, 1.1]` e `[8.29, 0.09, -2.0]`; corredor livre entre bombas e loja em `x = 9.5 .. 12.2`; fachada da loja ~`x = 13.0` (`Place_GasStation` em `[16, 0, -0.5]`); placa `SELF SERV GAS` / luz `road_sign` em `[4.2, 3.6, -9.8]`.
- **Cenário `motel_estrada.glb`:** reconstruído sob a Política Anti-Plástico (`~31.2k` tris, `3.5 MB` WebP, 100% texturas PBR 1K Poly Haven `albedo + normal + roughness` em asfalto, acostamento de cascalho `dry_ground_rocks`, terreno `forest_ground_04`, calçada `gravel_concrete_04`, tijolo `red_brick_03`, reboco `plastered_wall_02`, piso cerâmico `large_floor_tiles_02` e madeira `weathered_brown_planks`), com props reais Poly Haven no interior/exterior (`CashRegister_01`, `Television_01`, `painted_wooden_shelves` + produtos, `hanging_picture_frame_01`, `power_box_01`, `korean_fire_extinguisher_01`, `mounted_fluorescent_lights_a`, `painted_wooden_bench`, `metal_toolbox`, `metal_trash_can`, `street_lamp_01`, `modular_electricity_poles/preset_01_pole`). Pinheiros, arbustos e pedras distribuídos via `InstancedMesh` (`Assets/props/scatter_*.glb`). Sockets: `Socket_Motel_Door`, `Socket_Bench_Prop`, `Socket_Cover_Peek`.
- **Cenário `posto_vale_interior.glb` (piloto `ep01_bomba04`):** derivado de `posto_vale.glb` sem alterá-lo (`6.66 MB` WEBP, `71,307` tris, `287` malhas após `merge_repetitive_static_meshes()`), com `Valley_Terrain` rebaixado para `Y = -0.16` sob estrada/posto e **`Store_Forecourt_Apron` PBR `asphalt_02` em `Y = 0.005`** (zero grama no estacionamento), interior PBR 1K escuro de madrugada (`store_interior_n: 4.2`, `store_interior_s: 2.6`, `alarm_panel_glow: 0.22`), esquadrias retangulares limpas, `Bomba_03_Root` + `Bomba_04_Root` PBR, **`Store_Door`**, `CCTV_Screen`, **`Store_Cooler_Bank`**, **`Snack_Island`**, e **`Panel_Tranca_Alarme`** (`Btn_Tranca` azul `0.55` à esquerda / `Btn_Alarme` vermelho `0.65` à direita). Sockets: `Socket_Store_Door_Pivot`, `Socket_Counter_HandOff`, `Socket_Counter_Block`, `Socket_CCTV_Cam04`, `Socket_Tranca_Alarme`.
- **Contrato `seatRig` Nativo para NPCs (`engine/character-rig.mjs` + `engine/scene-runner.mjs`):**
  - Qualquer ator em `storyboard.json` pode declarar `vehicleSegments[]` determinísticos (`t = frame / 30`, `max_diff === 0`):
    ```json
    "vehicleSegments": [
      { "start": 0.0, "end": 8.0, "state": "seated", "vehicle": "carro_prata", "seat": "driver" },
      { "start": 8.0, "end": 11.4, "state": "exiting_car", "vehicle": "carro_prata", "seat": "driver", "blendIn": 0.2, "blendOut": 0.25 }
    ]
    ```
    - `state`: `"seated" | "exiting_car" | "entering_car"`.
    - `seat`: `"driver"` (`Socket_Driver_Seat` + `Car_Door_FL`) ou `"passenger"` (`Socket_Passenger_Seat` + `Car_Door_FR`, espelhamento lateral `+X` via `Hips` sem escala negativa).
    - Sincronia automática de porta (`exitDoorCurve` / `enterDoorCurve`) e trava física de arco (`doorRadiusMeters` / `doorMaxAngle` com `u ∈ (0.30, 0.96)`) rodam dentro de `evaluateWorldAtTime` (iguais no render principal e na CCTV).
    - `actorSnapshots[id].position` expõe a coordenada mundial exata de aterrissagem para encaixar o `Walk` seguinte sem `teleport: true`.
- **CCTV Real do Futuro & Cache Anti-Flicker (`engine/cctv-monitor.mjs` + `engine/scene-runner.mjs`):**
  - Quando `cctv.futureScene` está ausente/vazio, a CCTV avalia o mundo 3D **REAL** do episódio em `tFuture = clamp(t + deltaSeconds, 0, duration)` (incluindo veículos, portas e NPCs + `seatRig`), usando `cctv.hudDeltaSeconds` (fallback `deltaSeconds`) apenas no relógio diegético do HUD.
  - Em `renderCurrentFrame()`, o passe da CCTV é cacheado por `(lastFrameIndex, envKey)` (`${moodId}|${timeOfDay}|${fogMode}|${weatherMode}`) e protegido por guarda single-flight (`renderInFlight` / `renderPendingOpts`), eliminando flicker ao arrastar a Câmera Livre.
- **Cinemática Ackermann & Spline Contínua (`engine/scene-runner.mjs` + `engine/character-rig.mjs`):**
  - Veículos usam modelo bicicleta determinístico (`wheelbaseMeters`, default `2.75 m`) integrado ao longo de amostras densas da spline (`yaw` real do eixo traseiro, curvatura `κ(s)` dirigindo `Car_Wheel_FL/FR` + `Car_Steering_Wheel`, mergulho de frenagem `pitch` e `roll` sutil em curva) — sem *blendOut* forçado de `yaw`.
  - NPCs agrupam keyframes consecutivos em movimento numa única `CatmullRomCurve3` centripetal contínua com *look-ahead* de `~0.55 m` e leve inclinação lateral na curva (zero parada/giro de waypoint).
  - `seat === "passenger"` toca exclusivamente `Sitting_Passenger` (nunca `Driving`).
  - `vehicleSegments[]` aceita `clip` e `doorCurve` opcionais com interpolação suave (`evalPiecewiseCurve` com *smoothstep*); trava booleana pós-pose de porta para NPCs removida (zero snap de 2 frames).
  - **`posto_vale_interior.glb` (`81,152` tris):** `Store_Panel_Post` removido do meio da loja; `Panel_Tranca_Alarme` discreto (`scale 0.48`) montado rente à parede interna oeste ao lado da `Store_Door` (`Socket_Tranca_Alarme: [13.380, 1.360, 0.100]`).
- **Personagens em `Assets/catalog.json`:**
  - `josh` (`josh.glb`, `5.19 MB`, `26,868` polys, `1.78 m`, `+Z`, prefixo `mixamorig:`, **30 clipes**): `standing_idle`, `weight_shift`, `walk_slow` (`stride 1.583 m`), `run` (`stride 2.813 m`, threshold `2.4 m/s`), `jump`, `strafe_*`, `turn_*`, 14 gestos (`acknowledging`..`thoughtful_shake`), `driving`, `entering_car`, `exiting_car`.
  - `lewis` (`lewis.glb`, `5.21 MB`, `25,041` polys, `1.77 m`, `+Z`, prefixo `mixamorig4:`, **30 clipes**): `standing_idle`, `weight_shift`, `walk_slow` (`stride 1.620 m`), `run` (`stride 2.878 m`, threshold `2.4 m/s`), `jump`, `strafe_*`, `turn_*`, 14 gestos (`acknowledging`..`thoughtful_shake`), `driving`, `entering_car`, `exiting_car`.
  - `protagonista` (`protagonista.glb`, `1.76 m`, `+Z`): `standing_idle`.
  - `figurante_tripo` (`johnson.glb`, `1.76 m`, `+Z`, 9 clipes *In Place*): `standing_idle`, `action_idle`, `alert_idle`, `walk_slow` (`stride 1.75 m`), `run` (`stride 3.20 m`, threshold `2.6 m/s`), `talking_idle`, `pointing`, `nervous_look`, `body_block`.
  - `cachorro_tripo` (`cachorro_tripo.glb`, `0.62 m`, `+Z`): `ArmatureAction` (usado nos 4 estados; usar `"autoTurn": false` se recuar sem girar o focinho).
  - `jason` (`jason.glb`, `1.76 m`, `+Z`): `standing_idle`.
  - `kate` (`kate.glb`, `1.68 m`, `+Z`, 25 clipes *In Place*): `standing_idle`, `weight_shift`, `walk_slow` (`stride 1.471 m`), `run` (`stride 2.395 m`, threshold `2.2 m/s`), `jump`, `strafe_left`/`strafe_right` (+ `_fast`), `turn_left`/`turn_right`, e 15 gestos (`acknowledging`, `angry_gesture`, `annoyed_shake`, `being_cocky`, `dismissing`, `happy_gesture`, `hard_nod`, `nod_yes`, `lengthy_nod`, `look_away`, `relieved_sigh`, `sarcastic_nod`, `shake_no`, `thoughtful_shake`).
  - `leonard` (`leonard.glb`, `1.78 m`, `+Z`, 30 clipes): `standing_idle`, `weight_shift`, `walk_slow` (`stride 1.577 m`), `run` (`stride 2.802 m`, threshold `2.4 m/s`), `jump`, `strafe_left`/`strafe_right` (+ `_fast`), `turn_left`/`turn_right` (+ `_90`), os mesmos 15 gestos (`acknowledging` .. `thoughtful_shake`), e os 3 clipes de veículo (`driving`, `entering_car`, `exiting_car`).
- **SFX/BGM compartilhados em `Assets/sfx/` (16 clipes ElevenLabs reutilizáveis):** `amb_night_station.mp3`, `amb_car_driving.mp3`, `bgm_suspense_drone.mp3`, `sfx_phone_msg.mp3`, `sfx_shadow_run_whoosh.mp3`, `sfx_dog_growl_bark.mp3`, `sfx_flashlight_click.mp3`, `sfx_reveal_sting.mp3`, `sfx_footsteps_sprint.mp3`, `sfx_car_door_open_keys.mp3`, `sfx_car_door_slam_lock.mp3`, `sfx_handle_yank_glass_bang.mp3`, `sfx_ignition_fail.mp3`, `sfx_car_engine_start.mp3`, `sfx_car_launch_accel.mp3`, `sfx_ignition_start_launch.mp3`, `sfx_brake_skid_cliffhanger.mp3`.

---

## 8. Mapa Rápido: "Quero Alterar X → Onde Mexer"

| Objetivo | Arquivo(s) Alvo |
| :--- | :--- |
| Horário, céu, neblina, luzes, pós-processamento TSL | `Engine/style-preset.mjs` |
| Física/trajetória de carros, faróis, API `window.__THREE_VIDEO__`, Free-Cam/raycast | `Engine/scene-runner.mjs` |
| Caminhada/corrida de NPCs, *foot sliding*, crossfade, *look-at*, lip-sync | `Engine/character-rig.mjs` |
| Movimentos de câmera POV, FOV de celular, entrada no carro | `Engine/pov-camera.mjs` |
| Corpo 3D do protagonista e IK dos braços | `Engine/pov-body.mjs` |
| Posição/props nas mãos POV (celular, lanterna, chaves) e acoplamento em sockets | `Engine/pov-hands.mjs` |
| Layout/fonte/bolhas da tela do celular 3D | `Engine/phone-screen.mjs` |
| Interface de preview, controles de mouse/teclado, overlays | `lab/preview.html` |
| Mixagem de áudio, volumes, loops, fades, `-14 LUFS`, legendas `.ass` | `Scripts/audio-pipeline.mjs` + `Episodes/<ep>/dialogue.json` |
| Vozes locais VoxCPM2, casting (`ref.wav`), timing e lip-sync 3 camadas | `Tools/voxcpm-generate-dialogue.py` + `Tools/voxcpm-measure-timing.py` + `Assets/voices/voices_catalog.json` |
| Empacotar novas animações Mixamo *In Place* em `.glb` | `Tools/blender-pack-mixamo.py` + `Assets/catalog.json` |
| Coreografia, ritmo, câmera, falas/mensagens de um episódio | `Episodes/<ep>/storyboard.json` + `dialogue.json` |
