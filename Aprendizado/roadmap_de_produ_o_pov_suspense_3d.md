# Roadmap de Produção — `pov-suspense-3d` (*Fears to Fathom* 9:16)

Checklist de evolução da engine (`Three.js r188` · `30 fps` determinístico · `max_diff: 0`).

**Fluxo por item:** `Referências` → `Especificação` → `Implementação (Antigravity)` → `Validação (look_check.png / max_diff: 0)` → `Registro na Skill`.

---

## 🔥 Prioridade Imediata (Dores Atuais)

* **Item 06 (Bloco 3):** Sincronização de animações e locomoção no mundo (loop de caminhada atrelado ao trajeto até o destino + parada automática sem deslizar).
* **Item 05 (Bloco 2):** Animação do personagem em 1ª pessoa (mãos/braços POV segurando e levantando o celular de forma natural).
* **Item 15 (Bloco 5):** Modo de câmera livre (*Free-Cam*) no `lab/preview.html` para inspecionar o cenário e as animações de qualquer ângulo.

---

## Bloco 1 — Atmosfera, Materiais e Visual (*Look Fears to Fathom*)

* [x] **01. Pós-processamento e *color grading* determinístico** *(Engine · `vendor/threejs-postprocessing` + `vendor/webgpu-threejs-tsl`)*
  * [x] Grão de filme/VHS sutil determinístico (baseado em `uFrame`)
  * [x] Vinheta, aberração cromática nas bordas e *dithering* triangular IGN
  * [x] *Bloom* contido em HDR linear (só em fontes de luz/telas) e profundidade de campo (*DoF*) sutil 8-tap
  * [x] Oclusão de ambiente (*GTAO*) determinística em meia resolução para peso nos cantos e contato no chão
  * [x] *Color grading* (ACES Filmic + exposição noturna + *shadow lift/tint*) validado com `max_diff: 0`
  * [x] *Motion blur* determinístico opcional (`postOptions.motionBlur.enabled`, default `false` com custo zero)

* [x] **02. Iluminação narrativa, IBL/HDRI, reflexos e neblina** *(Engine · `vendor/threejs-lighting` + `vendor/webgpu-threejs-tsl`)*
  * [x] Luzes práticas com fonte emissiva visível (`bindSetEmissiveLamps`) e sombras suaves (`shadow.radius = 2.2`, orçamento máx. 1 shadow-caster)
  * [x] Cone de luz volumétrica TSL dos faróis, lanterna POV e halos de neblina sob luminárias
  * [x] Lanterna de mão acompanhando a rotação da câmera POV
  * [x] Lâmpadas fluorescentes com *flicker* determinístico
  * [x] Luz fria/quente diegética (tela de celular / painel do carro)
  * [x] Céu HDRI / mapa de ambiente `PMREM` (`scene.environment`) calibrado por horário (`0.24` noite / `0.36` tarde / `0.46` dia)
  * [x] Reflexo planar TSL (`reflector()` em `surface-detail-tsl.mjs`) para retrovisor funcional no `carro_01`
  * [x] Dispersão atmosférica direcional no horizonte do `Procedural_SkyDome` TSL *(SSS em folhas/neve apenas sob demanda da cena)*

* [x] **03. Clima, partículas determinísticas e materiais PBR/TSL** *(Blender + Engine · `vendor/threejs-particles` + `vendor/webgpu-threejs-tsl`)*
  * [x] Chuva determinística (sem `Math.random()`), gotas TSL no para-brisa, mariposas nas luminárias, poeira e névoa baixa no asfalto (`Engine/weather-fx.mjs`)
  * [x] **Superfícies PBR completas (Pós-modelagem Blender → `.glb`):** `albedo + nor_gl + Rough` 1K do Poly Haven aplicados em asfalto, acostamento, terreno, calçada, tijolo, reboco externo/interno, piso cerâmico e madeira (zero primitivas lisas; Normal Map nativo glTF no lugar de Bump Map)
  * [x] **Mapas de Rugosidade (Roughness Maps) com piso fosco F2F:** mapas `Rough` reais no `.glb` + variação procedural TSL travada em `[0.72, 0.95]` em `Engine/surface-detail-tsl.mjs` (sem brilho plástico)
  * [x] **Ruído procedural TSL (*world-space*):** quebra de repetição e sujeira sutil determinística (`±8%` albedo + rugosidade) preservando `map`/`normalMap`
  * [ ] Refração de água TSL *(condicional — apenas em mapas futuros com lago/rio/poças profundas; fora de `motel_estrada`)*

## Bloco 2 — Sensação Real de 1ª Pessoa (Câmera + Mãos POV)

* [x] **04. Linguagem de câmera POV** *(Engine · `vendor/threejs-interaction` + `vendor/threejs-game`)*
  * [x] Respiração sutil em repouso (*idle sway*) e *head-bob* calibrado para caminhada/corrida
  * [x] Virada rápida de susto (`whipPan: true` / `whip_pan` com antecipação, micro-overshoot e pulso `+2.5°` FOV)
  * [x] Transição suave **entrando e saindo** do carro (`enter_car` + `exit_car` com root motion real Mixamo ancorado em `Socket_Driver_Seat`, trava física automática de porta `seatRig` e ocultamento POV anti-pescoço oco mantendo 100% inteiro em Câmera Livre/segurança)
  * [x] Modo dedicado de **agachar / espiar / esconder** (`crouch` com agachamento analítico de 2 ossos pés em `y=0` + `peek_side` com `peekSign: -1|1` e oclusão real)
  * [x] Colisão determinística de mundo e veículos (`Engine/world-collision.mjs`: cápsula XZ × AABBs do cenário + OBBs rotacionados de veículos com `max_diff: 0`)

* [x] **05. Mãos POV e animação em 1ª pessoa 🔥** *(Blender + Engine · `vendor/threejs-animation` + `vendor/threejs-interaction`)*
  * [x] Braços/mãos do protagonista (`leonard.glb` / `protagonista.glb`) acoplados à câmera/sockets com IK de blindagem anatômica e orientação 3-DOF (*swing + twist* 40% antebraço / 60% pulso) + corpo completo visível na Câmera Livre
  * [x] **Ação de celular em 1ª pessoa:** arco orgânico de levantar (`0.35s`), segurar com micro-respiração e abaixar (`0.30s`) sem atravessar `near=0.05`
  * [x] Segurar e girar o volante (`Socket_Steering_L` / `Socket_Steering_R` em 10h/2h no aro livre, dedos em curva "C" calibrados no Blender sobre `carro_01` `1.20x`, pés em `Y >= 0.43 m` acima do assoalho)
  * [x] Puxar maçaneta (`Socket_Car_Door_Handle`) e girar ignição (`Socket_Ignition`) com handoff contínuo
  * [x] Segurar e trocar props (`phone` → `flashlight` → `keys` / `cup`) com recolhimento suave sem *pop*

## Bloco 3 — Atuação de NPCs e Direção de Suspense

* [ ] **06. Sincronização de animações, locomoção no mundo e *Look-At* 🔥** *(Engine · `vendor/threejs-animation` + `vendor/threejs-physics`)*
  * [x] **Locomoção no mundo (A → B) *phase-locked*:** ciclo `In Place` em loop automático apenas durante deslocamento, trocando sozinho para `idle` no frame exato da chegada
  * [x] **Clipes críticos `heroClips[]` ancorados em `anchorSocket`:** suporte determinístico em `character-rig.mjs` + `scene-runner.mjs` (`blendIn`/`blendOut`, suspensão do deslocamento procedural, `max_diff: 0`)
  * [ ] **Auditoria de passo vs. velocidade (grade `1.0 m`):** validar `walk_slow` e `run` dos **novos personagens** (e Prancha de Movimento `0.35s` em `ep01_bomba04`) com 0% *foot sliding*
  * [x] **Sincronização de timeline & zero vazamento de pose:** invalidação do cache `PropertyMixer` + rest-pose reset garantindo `max_diff: 0` em saltos fora de ordem
  * [x] *Crossfade* determinístico refinado entre clipes (`idle` → `walk` → `talking` → `pointing` → `run`) sem pulo seco
  * [x] Rastreamento de cabeça/pescoço (*Look-At* 35%/65%) contínuo (`0.35s` blend sem *snap*) entre `"camera"` e `[x, y, z]`
  * [x] Curvas de tempo (*easing*) com `anticipation` antes do susto e pausa curta na revelação (sem exagero cartoon)

* [ ] **07. Lip-sync e vida facial** *(Engine · `vendor/threejs-animation`)*
  * [x] Motor de mandíbula / *blendshapes* + fallback `Jaw` / micro-aceno sincronizado ao `lipsync.json` (validável em modo mudo sintético e com áudio) e piscadas determinísticas (com *double-blink* ocasional)
  * [ ] Validação visual final nos **novos personagens** (assim que forem importados)

* [ ] **08. Enquadramento 9:16 e *blocking* de tensão** *(Engine + Direção · `vendor/threejs-interaction` + `vendor/threejs-lighting`)*
  * [ ] Referências coletadas
  * [ ] Calibração de FOV vertical 9:16 (sem distorcer bordas ou cortar mãos/rostos)
  * [ ] Receitas de tensão validadas no `ep_b2b3_teste`: vulto na borda da neblina, silhueta no retrovisor (com apoio de reflexo planar), passagem atrás da janela
  * [ ] Plantio visual de objetos que voltam depois como prova da virada (`Prop_Maleta_Vermelha`)

## Bloco 4 — Narrativa Diegética e Mundo Interativo

* [x] **09. Celular 3D e UI estilo *Fears to Fathom*** *(Engine + Preview + Pós-render FFmpeg)*
  * [x] Tela de celular dinâmica em `engine/phone-screen.mjs`: mensagens chegando 1-a-1 (`msg.t` + bolha `typingStart`), modo ligação (`incoming`/`active`/`ended` com cronômetro `MM:SS` determinístico) e barra de sinal caindo / `SEM SERVIÇO` (`signalBars`, `signalDropAt`)
  * [x] Cartão de horário/localização (`storyboard.overlays.titleCard` — ex.: `"02:18 AM — POSTO VALE"`), sem selo de "Episódio X" dominando a abertura
  * [x] Caixa discreta de pensamento interno (`storyboard.overlays.thoughts[]`)
  * [x] **Tela/Overlay de Escolha Final A/B (`storyboard.overlays.choiceAB`):** exibe claramente o custo dos dois lados + CTA único (`"COMENTE A OU B"`), pré-visualizada no DOM do `lab/preview.html` (fora do canvas) e queimada limpa pós-render via `out/overlays_f2f.ass` em `scripts/assemble.mjs`

* [x] **10. Movimento realista do carro** *(Engine · `vendor/threejs-physics` + `vendor/threejs-lighting` + `vendor/webgpu-threejs-tsl`)*
  * [x] Rotação das 4 rodas proporcional à distância percorrida (`-distanceTraveled / wheelRadius`) e balanço leve de suspensão (*pitch*)
  * [x] Esterçamento visível das rodas dianteiras nas curvas (`Car_Wheel_FL`/`FR` ordem `YXZ`, acoplado ao volante)
  * [x] Painel aceso e retrovisor funcional via **reflexo planar TSL (`reflector()`)** montado em `Socket_Rearview_Mirror` dentro do para-brisa (`carro_01` `1.20x`)

* [x] **11. Interiores exploráveis e props padrão** *(Blender + Engine · `posto_vale_interior.glb`)*
  * [x] Biblioteca de portas com pivô correto (`storyboard.setDoors[]` + `Store_Door` / `Socket_Store_Door_Pivot` em `posto_vale_interior.glb`)
  * [x] Janelas com contraste interior iluminado vs. exterior escuro (`Store_Glass_Transparent`, alpha `0.16`, linha de visão balcão → `BOMBA 04`)
  * [x] Painel físico `TRANCA / ALARME` (`Panel_Tranca_Alarme` + `Btn_Tranca`/`Btn_Alarme`) e mobília base PBR 1K Poly Haven (`CashRegister_01`, `Television_01`/`CCTV_Screen`, `vintage_electric_kettle`, prateleiras, latas, extintor, lixeira)
  * [x] Monitor de segurança CFTV determinístico (`Engine/cctv-monitor.mjs` com `CAM 04` em `t + 60 s`)

## Bloco 5 — Som, Performance e Ferramentas de Produção

* [ ] **12. Design de som em camadas para suspense**
  * [ ] Referências coletadas
  * [ ] Ambiência contínua (grilos, vento, zumbido elétrico, motor)
  * [ ] Passos coerentes com o piso (asfalto, cascalho, madeira)
  * [ ] Cortes secos de silêncio antes de picos de tensão (mix `-14 LUFS`)

* [x] **13. Presets de episódio reutilizáveis** *(Engine · `style-preset.mjs` + `scene-runner.mjs`)*
  * [x] Preset *Madrugada com Neblina* (`"madrugada_neblina"`)
  * [x] Preset *Noite Chuvosa* (`"noite_chuvosa"`)
  * [x] Preset *Fim de Tarde Seco* (`"fim_de_tarde_seco"`) + *Dia Claro* (`"dia_claro"`)
  * [x] Seleção por uma única chave `"preset"` no `storyboard.json` (com suporte a overrides pontuais)

* [x] **14. Orçamento de Performance e *Instance Scattering*** *(Engine · `vendor/threejs-game` + `vendor/threejs-particles` + `vendor/webgpu-threejs-tsl`)*
  * [x] Telemetria obrigatória de **draw calls** reais por frame (`render.drawCalls`) e **triângulos** no `lab/preview.html` e no `qa-gate.mjs`
  * [x] ***Instance Scattering* determinístico com GLBs reais (`InstancedMesh`):** `Engine/instance-scatter.mjs` instancia pinheiros alpha-card (`scatter_pine_a/b.glb`), arbustos reais (`shrub_01`) e pedras reais (`boulder_01`) com `excludeBoxes` travados por cenário no `catalog.json`

* [x] **15. Modo de Câmera Livre (*Free-Cam*) no Preview 🔥** *(Engine/Preview · `vendor/threejs-interaction`)*
  * [x] Botão/atalho (`V`) no `lab/preview.html` para alternar entre **Câmera POV (Storyboard)** e **Câmera Livre**
  * [x] Controles de voo/órbita (WASD + mouse + arrastar + scroll + `Alt+Click` medidor de coordenadas)
  * [x] Isolamento total validado: modo livre existe só no preview interativo (`!renderMode`) e nunca afeta `max_diff: 0`

## Bloco 6 — Estrutura de Roteiro e Retenção (35–45s · Público Frio)

* [ ] **16. Template de `storyboard.json` orientado a retenção**
  * [ ] **0–4s:** gancho em ação (paradoxo, perigo ou curiosidade concreta; zero recap)
  * [ ] **4–10s:** regra do mundo + ameaça concreta + custo pessoal/emocional cedo
  * [ ] **10–18s:** consequência pessoal; plantar decisão apenas se o custo já estiver claro
  * [ ] **18–28s:** escalada ou prova visual nova a cada 5–7s (loop aberto real, não frase genérica)
  * [ ] **28–35s:** revelação que recontextualiza o cenário usando objeto/pista já plantado
  * [ ] **Final:** escolha A/B com custo real dos dois lados + CTA único (`"COMENTE A OU B"`)

## Critério de Conclusão de Cada Item

1. Passa em `npm run lint`.
2. Passa em `npm run lookcheck:engine` (`--look-check --engine-matrix`) no `ep00_teste` com `max_diff: 0` (inclusive após `resetEnvironment()`).
3. Aprovado visualmente no `look_check.png` e nas matrizes 3×3 (`look_check_matrix_01.png` / `_02.png` — 3 horários/iluminações: Dia Claro, Fim de Tarde, Madrugada × 3 níveis de neblina: Sem, Leve, Densa) e dentro do orçamento de draw calls/triângulos.
4. Documentado em `SKILL.md` / `Aprendizado/ENGINE_REFERENCE.md` / `references/threejs-r188-guardrails.md`.