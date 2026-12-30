\# Direction Rules — Continuous First-Person POV Suspense



Use this reference when designing or revising `episodes/<ep>/dialogue.json` and `episodes/<ep>/storyboard.json`.



\## 1. Narrative \& Retention Structure (35s–60s)



Every Short is a continuous first-person slice of tension built for retention and comment-triggering cliffhangers:



1\. \*\*Hook (`0.0s – 2.0s`) — Start mid-action, never static\*\*:

&#x20;  - No narration intro, no title card, no slow fade from black.

&#x20;  - Start immediately with an active physical cue or unsettling line: a phone notification lighting up in the POV hand, keys jingling, a dog freezing and growling toward the road, or an NPC mid-sentence.

2\. \*\*Escalation (`2.0s – 28.0s`) — Information through eyes and ears\*\*:

&#x20;  - Without a narrator, reveal facts through diegetic details: messages on the 3D phone screen, what the dog stares at, a stranger standing slightly too still, or a car door that takes a beat to unlock.

&#x20;  - Leave \*\*tension silences (`0.4s – 1.2s`)\*\* after revealing dialogue or strange visual cues. Do not stack voice lines back-to-back like an audiobook.

3\. \*\*Physical Turn / Action Beat (`28.0s – 42.0s`)\*\*:

&#x20;  - Give the protagonist a concrete physical maneuver using POV hands and scene sockets (e.g., walking to the car, grabbing `Socket\_Car\_Door\_Handle`, sliding into `Socket\_Driver\_Eye`, slamming the door shut, locking onto `Socket\_Steering\_L` and `Socket\_Steering\_R`, pulling onto the valley road).

4\. \*\*Cliffhanger \& Serialized Continuity (`last 4s – 6s`)\*\*:

&#x20;  - End on an unresolved visual or auditory spike that invites comments (e.g., checking the side mirror/window as the dog stays behind staring at something approaching, or hearing a knock/voice from inside the car).

&#x20;  - The final frame state is automatically exported to `episodes/<ep>/ending-state.json` (camera position, yaw/pitch, vehicle position/speed, active hand item, actor positions) so Episode N+1 can open seamlessly on the exact next second.



\## 1.5 Liberdade Criativa, Regra da Elipse \& Trava Anti-Drop

1. **Liberdade Criativa de Adaptação do Roteiro:** o roteiro define intenção dramática, viradas e diálogos — não obriga coreografia literal nem tempo real morto. Adapte distâncias, posições iniciais e tempos de fala para respeitar velocidade humana natural (`1.1–1.4 m/s`) e manter o episódio em `35–45s`.
2. **Regra da Elipse:** se um deslocamento real levar mais de `3–4s` sem escalada visual, não filme o trajeto morto nem teleporte na cara da câmera (nem do CCTV). Desvie o POV para um elemento diegético que **não mostre o ponto de spawn**, dispare o som do evento (motor, porta batendo, sininho) e revele o ator já chegando quando o POV voltar.
3. **Trava Anti-Drop:** é estritamente proibido dar `teleport: true` / pop-in de ator ao lado de veículo enquanto visível no POV ou em qualquer tela CCTV. Só são válidas duas opções: (a) mecânica validada de saída contínua herdada de `ep_b2b3_teste`, ou (b) elipse genuinamente fora de todos os quadros visíveis.

\## 2. One-Shot POV Camera Choreography (`pov-camera.mjs`)



Use only the closed camera mode catalog. Never invent ad-hoc camera math per episode.



| Mode | Behavior | Typical Use |

| :--- | :--- | :--- |

| `idle\_tense` | Standing still with subtle organic breathing and micro-sway | Listening to an NPC, watching the dog react, reading the phone |

| `walk\_cautious` | Slow step cadence (`\~1.55 Hz`), mild vertical head bob + subtle roll | Approaching a pump, doorway, or parked car |

| `walk\_hurried` | Faster cadence (`\~2.25 Hz`), stronger sway and breathing | Retreating quickly to the car |

| `enter\_car` | Continuous arc from outside driver door (`walk`) smoothly into `Socket\_Driver\_Eye` while door opens and shuts | Getting inside the car with zero cut |

| `driving\_cockpit` | Camera seated at `Socket\_Driver\_Eye` with low engine/asphalt micro-vibration; free yaw/pitch to check road, side window, or mirror | Pulling away from the gas station along the valley road |

| `peek\_side` | Lateral head lean (`x` offset + roll) | Peeking around a pillar, car hood, or doorframe |

| `panic\_scan` | Rapid head turns, elevated tremor, FOV push toward `110°–112°` | Peak threat or final cliffhanger beat |



\### Wide-Angle Staging Rules (High FOV `105°–112°` in `9:16`)



\- \*\*Peripheral anticipation\*\*: High FOV exposes the edges of hallways, doors, and roads. Place threats or the dog slightly off-center (`15°–30°`) first, then turn the POV head onto them.

\- \*\*Anti-whiplash turning\*\*: Limit normal head turns to `45°–75°/s`. Reserve fast turns (`120°–180°/s`) strictly for startle beats.

\- \*\*Keep actors at readable distance\*\*: At `105°` vertical FOV, an adult character looks small beyond `12 m`. Stage speaking NPCs between `1.8 m` and `4.5 m`, and the dog between `1.5 m` and `4.0 m` so facial expressions and lip-sync stay legible on phone screens.



\## 3. POV Hands \& Socket Interactions (`pov-hands.mjs`)



\- \*\*Equipped items\*\* (`none`, `phone`, `flashlight`, `keys`, `cup`): Attached to camera with `0.08s` deterministic lag and depth guard so hands never clip through doors or walls.

\- \*\*Socket interactions\*\*: Reference socket IDs registered in `assets/catalog.json` (`Socket\_Car\_Door\_Handle`, `Socket\_Steering\_L`, `Socket\_Steering\_R`, `Socket\_Ignition`, `Socket\_Doorknob`, `Socket\_Button`). Define `\[startTime, endTime]` windows in `storyboard.json` so hands blend smoothly from resting/equipped pose to the exact world socket and back.

\- \*\*3D Phone readability\*\*: When raising the phone to read messages, trigger `phoneFocus: true` for that window so FOV eases smoothly from `105°` to `95°` and the screen stays readable without wide-angle corner stretch.



\## 4. Audio \& Dialogue Rules (Zero Narration)



In `episodes/<ep>/dialogue.json`, map each loose `.wav` file from `episodes/<ep>/audio/`:



\- `type: "protagonist"` — short whispers, breaths, or speaking aloud (`acoustics: "close\_whisper"` or `"room"`).

\- `type: "npc"` — in-scene human dialogue (`acoustics: "room" | "behind\_door" | "phone\_call" | "outdoor\_far"`, with stereo `pan` from `-1.0` left to `+1.0` right matching actor angle relative to camera).

\- `type: "animal"` — barks, growls, whines (`speakerId` matching the quadruped actor in `storyboard.json` so jaw/mouth animation triggers automatically; set `subtitle: false` or short cue like `\[rosnado]` only if intentional).

\- \*\*Audio bridge rule\*\*: Never cut a segment or hard-cut a scene on the exact millisecond a sentence ends. Let room tone, footsteps, engine hum, or a breath carry across segment boundaries.



\## 5. `storyboard.json` Contract (Schema v1)



Every episode MUST follow this exact JSON structure. Segments MUST tile `\[0, duration]` contiguously with no gaps so `seg\_01`, `seg\_02`, `seg\_03` splice invisibly:



```json

{

&#x20; "episodeId": "ep00\_teste",

&#x20; "fps": 30,

&#x20; "width": 1080,

&#x20; "height": 1920,

&#x20; "duration": 42.0,

&#x20; "set": "posto\_vale",

&#x20; "mood": "day\_overcast",

&#x20; "fog": "subtle",

&#x20; "continueFrom": null,

&#x20; "segments": \[

&#x20;   { "id": "seg\_01", "start": 0.0, "end": 14.0, "label": "Fora do carro no posto" },

&#x20;   { "id": "seg\_02", "start": 14.0, "end": 28.0, "label": "Entrar sozinho no carro" },

&#x20;   { "id": "seg\_03", "start": 28.0, "end": 42.0, "label": "Arrancar e gancho na estrada" }

&#x20; ],

&#x20; "vehicles": \[

&#x20;   {

&#x20;     "id": "carro\_prota",

&#x20;     "asset": "carro\_01",

&#x20;     "keyframes": \[

&#x20;       { "t": 0.0, "position": \[2.2, 0.0, 4.0], "yaw": 0.0, "doorFL": 0.0, "steer": 0.0 },

&#x20;       { "t": 15.5, "position": \[2.2, 0.0, 4.0], "yaw": 0.0, "doorFL": 1.15, "steer": 0.0 },

&#x20;       { "t": 22.0, "position": \[2.2, 0.0, 4.0], "yaw": 0.0, "doorFL": 0.0, "steer": 0.0 },

&#x20;       { "t": 28.0, "position": \[2.2, 0.0, 4.0], "yaw": 0.0, "doorFL": 0.0, "steer": -0.25 },

&#x20;       { "t": 33.0, "position": \[0.0, 0.0, -28.0], "yaw": 0.0, "doorFL": 0.0, "steer": 0.0 },

&#x20;       { "t": 42.0, "position": \[0.0, 0.0, -145.0], "yaw": 0.0, "doorFL": 0.0, "steer": 0.0 }

&#x20;     ]

&#x20;   }

&#x20; ],

&#x20; "pov": {

&#x20;   "baseFov": 105,

&#x20;   "keyframes": \[

&#x20;     { "t": 0.0, "mode": "idle\_tense", "position": \[0.4, 1.64, 5.2], "lookAt": \[0.8, 0.75, 2.2], "fov": 105, "tension": 0.35 },

&#x20;     { "t": 8.0, "mode": "walk\_cautious", "position": \[0.9, 1.64, 4.4], "lookAt": \[4.5, 1.55, -2.0], "fov": 106, "tension": 0.55 },

&#x20;     { "t": 15.0, "mode": "enter\_car", "vehicleId": "carro\_prota", "position": \[1.15, 1.64, 4.1], "lookAt": \[2.2, 1.25, 3.8], "fov": 105, "tension": 0.65 },

&#x20;     { "t": 21.5, "mode": "driving\_cockpit", "vehicleId": "carro\_prota", "lookOffset": \[0.0, 0.0, -10.0], "fov": 106, "tension": 0.7 },

&#x20;     { "t": 36.0, "mode": "driving\_cockpit", "vehicleId": "carro\_prota", "lookOffset": \[-2.8, -0.1, 4.5], "fov": 109, "tension": 0.9 },

&#x20;     { "t": 42.0, "mode": "panic\_scan", "vehicleId": "carro\_prota", "lookOffset": \[0.0, 0.0, -10.0], "fov": 112, "tension": 1.0 }

&#x20;   ],

&#x20;   "hands": \[

&#x20;     { "start": 0.0, "end": 14.0, "right": { "item": "phone", "phoneFocus": false }, "left": { "item": "keys" } },

&#x20;     { "start": 14.0, "end": 17.5, "left": { "socket": "carro\_prota:Socket\_Car\_Door\_Handle" }, "right": { "item": "keys" } },

&#x20;     { "start": 22.0, "end": 25.0, "right": { "socket": "carro\_prota:Socket\_Ignition", "item": "keys" }, "left": { "socket": "carro\_prota:Socket\_Steering\_L" } },

&#x20;     { "start": 25.0, "end": 42.0, "left": { "socket": "carro\_prota:Socket\_Steering\_L" }, "right": { "socket": "carro\_prota:Socket\_Steering\_R" } }

&#x20;   ],

&#x20;   "phoneScreens": \[

&#x20;     {

&#x20;       "t": 0.0,

&#x20;       "timeText": "17:42",

&#x20;       "battery": 31,

&#x20;       "contact": "Marcos",

&#x20;       "messages": \[

&#x20;         { "from": "them", "text": "Não para nesse posto do vale." },

&#x20;         { "from": "them", "text": "Sai daí agora." }

&#x20;       ]

&#x20;     }

&#x20;   ]

&#x20; },

&#x20; "actors": \[

&#x20;   {

&#x20;     "id": "cachorro\_01",

&#x20;     "asset": "cachorro\_tripo",

&#x20;     "keyframes": \[

&#x20;       { "t": 0.0, "position": \[0.8, 0.0, 2.4], "yaw": 2.9, "clip": "dog\_idle", "expression": "tense", "headTrack": "camera" },

&#x20;       { "t": 6.0, "position": \[0.8, 0.0, 2.4], "yaw": 0.4, "clip": "dog\_alert", "expression": "angry", "headTrack": \[4.5, 1.5, -2.0] },

&#x20;       { "t": 24.0, "position": \[0.5, 0.0, 3.2], "yaw": 1.4, "clip": "dog\_bark", "expression": "scared", "headTrack": "camera" }

&#x20;     ]

&#x20;   },

&#x20;   {

&#x20;     "id": "figurante\_01",

&#x20;     "asset": "figurante\_tripo",

&#x20;     "keyframes": \[

&#x20;       { "t": 0.0, "position": \[4.6, 0.0, -2.4], "yaw": -0.5, "clip": "standing\_idle", "expression": "suspicious", "headTrack": "camera" },

&#x20;       { "t": 12.0, "position": \[4.2, 0.0, -1.2], "yaw": -0.4, "clip": "walk\_slow", "expression": "tense", "headTrack": "camera" }

&#x20;     ]

&#x20;   }

&#x20; ],

&#x20; "lookCheckTimes": \[1.5, 9.0, 16.5, 24.0, 34.0, 40.5]

}

