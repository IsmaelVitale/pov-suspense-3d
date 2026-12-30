# Decupagem POV 3D — A Câmera da Bomba 04 (`ep01_bomba04` · `55 s`)

## 1. Atmosfera & Segmentos Contíguos (`55.0 s`, `9:16`, `30 fps`)

- **Cenário:** `posto_vale` *(exterior + interior completo da conveniência)*
- **Atmosfera:** `timeOfDay: 2.30` (`02:18:00`), `mood: "night_suspense"` externo + `interior_fluorescent` interno, `fog: "subtle"`, `weather: "mist"`
- **Regra Temporal do CFTV:** `CAM 01/02/03` = `02:18:00 + t` vs. **`CAM 04`** = **`02:19:00 + t`** (`Δ = +60.0 s` determinístico).
- **`seg_01` (`00.0–18.0 s`):** Gancho `CAM 04` em tela cheia (`02:19:02`), pátio vazio, chegada do carro prata, entrada do cliente e bloqueio físico do painel `TRANCA / ALARME`.
- **`seg_02` (`18.0–38.0 s`):** Mensagem da Bia (`um minutinho`), virada na `CAM 04` ampliada, sorriso do cliente e ligação caindo na Caixa Postal com mão dele perto da cintura.
- **`seg_03` (`38.0–55.0 s`):** Trava física se desfaz quando o cliente caminha pra porta, faróis da Bia + carona abrindo, 2 focos POV (`Bia chegando` vs. `TRANCA / ALARME` livre) e card final `A/B` (`50–55 s`).

---

## 2. Tabela de Direção POV (Plano-Sequência Contínuo)

| Seg / Tempo | Modo POV (`pov-camera`) & FOV | Mãos POV / Props | Atores, Veículos, Distância & Olhar | Monitor CFTV / Celular 3D / Pistas | Áudio & Tensão (`0–1`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `seg_01` `00.0–05.0 s` | `idle_tense` (`84°` close monitor → `105°` vitrine) | `none` | Na `CAM 04`: `carro_prata` + `cliente_01` (boné vermelho) saindo com café acenando pro carona. Vitrine: **pátio vazio** | **`CAM 04 02:19:02`** ocupando quase toda a tela do monitor | `amb_store_hum` + `line_04` (`03.6 s`) (`tension: 0.38`) |
| `seg_01` `05.0–14.0 s` | `idle_tense` (`105°`, carro → porta → balcão) | `none` | `carro_prata` para na Bomba 04 (`05.5 s`, `comparsa_01` imóvel no carona); `cliente_01` entra (`08.2 s`) até `2.0 m` | Entrada acompanhada ao vivo | `sfx_car_arrival_idle` + *ting-ling!* + `line_01` + `line_05` (`tension: 0.48`) |
| `seg_01–02` `14.0–22.0 s` | `peek_side` café → `idle_tense` (`76°` `phoneFocus` `18–22 s`) | Dir: prepara `cup` → `phone` (`phoneFocus: true`) | `cliente_01` posicionado **entre Lucas e o painel `TRANCA / ALARME`** (`talking_idle`) | Relance do painel bloqueado; `phoneScreens #1`: Bia (`"Entrando no trevo. Chego em um minutinho."`) | `line_02` (`15.8 s`) + `sfx_phone_msg` (`18.0 s`) (`tension: 0.58`) |
| `seg_02` `22.0–31.0 s` | `idle_tense` (`84°` close na `CAM 04` ampliada) | Dir: entrega `cup` | Na `CAM 04` ampliada: **`carro_branco_bia`** estacionado + `cliente_01` e `comparsa_01` cercando a porta dela | Vermelho só no boné do cliente; carro branco da Bia | Geladeira corta (`27.8 s`) → pausa `0.8 s` → `drone` + `line_06` (`29.2 s`) (`tension: 0.84`) |
| `seg_02–03` `31.0–41.0 s` | `idle_tense` (`105°` cliente → `76°` `phoneFocus` `35–38.5 s` → `105°` cintura/painel) | Dir: `phone` atrás do balcão | `cliente_01` sorri (`31.5 s`), **apoia a mão perto da cintura** e permanece bloqueando o caminho até o painel `TRANCA / ALARME` | `phoneScreens #2`: **`Bia ❤️ — Caixa Postal`**; bloqueio físico explícito dos botões | `line_03` (`31.5 s`) + `sfx_phone_dial_voicemail` (`35.2 s`) (`tension: 0.90`) |
| `seg_03` `41.0–50.0 s` | `idle_tense` → `panic_scan` suave (`106°–110°`, 2 focos limpos) | `none` | Faróis da Bia surgem na estrada (`41.2 s`); porta do carona do `carro_prata` abre; `cliente_01` anda pra porta com o café (repetindo `00:00`) | **Foco 1 (`45–47.5 s`):** Bia chegando ao pátio; **Foco 2 (`47.5–50 s`):** painel **`TRANCA / ALARME`** agora livre! | Chegada carro Bia (`41.2 s`) + respiração + `sfx_reveal_sting` (`49.5 s`) (`tension: 1.0`) |
| `seg_03` `50.0–55.0 s` | Quadro congelado escurecido + Card `A/B` (pós-render FFmpeg) | — | — | `[A]` Correr pro pátio / `[B]` Trancar e disparar o alarme · `COMENTE A OU B` | Drone sustentado em fade (`tension: 1.0`) |

---

## 3. Mapa de Expansão da Engine & Assets (Política Anti-Plástico)

- **Reaproveitados do `Assets/catalog.json`:** `posto_vale.glb` (exterior/estrada/bombas), `carro_01.glb` (base para `carro_prata`), `protagonista.glb` + mãos POV (`phone`, `cup`), e SFX (`amb_night_station`, `bgm_suspense_drone`, `sfx_phone_msg`, `sfx_reveal_sting`).
- **Novos assets necessários (`[SOURCING REAL: Poly Haven / Sketchfab / Poly Pizza]` / Mixamo):**
  - Interior completo da conveniência integrado ao `posto_vale.glb` (balcão, máquina de café, geladeiras, vitrine para Bomba 04, porta de vidro com sininho, e painel `TRANCA / ALARME` posicionado na lateral acessível apenas quando o cliente sai do balcão).
  - Monitor CFTV físico no balcão + `cliente_bone_vermelho.glb` (com pose mão perto da cintura + segurando café) + `comparsa_01.glb` + `carro_branco_bia.glb`.
  - 4 SFX novos a custo zero: `amb_store_hum_fridge.wav`, `sfx_car_arrival_idle.wav`, `sfx_door_bell_chime.wav`, `sfx_phone_dial_voicemail.wav`.
- **Novo recurso de código (`[EXPANSÃO DE ENGINE]`):**
  - **`Engine/cctv-monitor.mjs`:** 4 `PerspectiveCamera` reais em `RenderTarget` determinístico + modo ampliado da `CAM 04` avaliada em `t + 60.0 s` com tarja `CAM 04 02:19:XX` legível em `9:16`.
