# A Câmera da Bomba 04 — Roteiro Diegético (`55 s`)

- **Episódio:** `ep01_bomba04`
- **Padrão:** `55 s` (`9:16`, `30 fps`, `1080×1920`) — enxuto, regra lida em `5 s` e CTA aos `50 s`
- **Tom:** Suspense de mistério e estranheza psicológica (estilo `ex1` — zero monstros/terror de susto)
- **Cenário:** Posto de Combustível na Madrugada (`posto_vale` + interior completo da conveniência com monitor CFTV de 4 câmeras, `CAM 04` ampliável, vitrine para a Bomba 04 e painel `TRANCA / ALARME` na parede ao lado da passagem do balcão)
- **Horário / Clima:** Início em **`02:18:00`** (`night_suspense` fora + `interior_fluorescent` dentro), `fog: subtle`, `weather: mist`
- **Regra Oculta (`Δ = +01:00`):** `CAM 01/02/03` mostram o presente (`02:18:00 + t`); **`CAM 04`** mostra sempre **`+1 minuto` no futuro** (`02:19:00 + t`).
- **Trava Física Anti-Furo:** durante `00:14–00:41`, o cliente fica fisicamente posicionado entre Lucas e o painel `TRANCA / ALARME` (e apoia a mão perto da cintura aos `00:36`), impedindo Lucas de alcançar os botões até o cliente caminhar para a porta aos `00:41`.

---

## Mapa de Legendas por Falante (Pós-Render `.ass` no FFmpeg)

| Speaker ID | Personagem | Cor `.ass` | Tipo (`dialogue.json`) |
| :--- | :--- | :--- | :--- |
| `protagonista` | Lucas (atendente, 1ª pessoa) | `#FFD84D` (amarelo quente) | `protagonist` |
| `cliente_01` | Homem do Boné Vermelho | `#FFFFFF` (branco frio) | `npc` |

---

## Linha do Tempo Limpa (`55 s`, Zero Narração em Off)

- **`00:00–00:05` — Gancho (`Real 02:18:00–05` | `CAM 04: 02:19:00–05`):**
  - `CAM 04` ocupa quase toda a tela do monitor: **`CAM 04 02:19:02`**. Carro prata na bomba, homem de boné vermelho saindo da loja com café e acenando para o carona.
  - Lucas olha pela vitrine: **pátio vazio**.
  - **`LUCAS`** *(close_whisper, pan `0.0`)*: "Ué... não tem ninguém na quatro..."

- **`00:05–00:14` — Chegada (`Real 02:18:05–14`):**
  - Faróis entram no pátio. O mesmo carro prata estaciona na Bomba 04. Silhueta imóvel no carona.
  - Cliente entra, sininho toca (*ting-ling!*).
  - **`CLIENTE`** *(room, pan `+0.05`)*: "Boa noite, parceiro. Libera cinquenta na quatro? E um café bem forte."
  - **`LUCAS`** *(room, pan `0.0`)*: "Boa noite... claro, senhor."

- **`00:14–00:22` — Normalidade estranha (`Real 02:18:14–22`):**
  - Lucas prepara o café. Relance do painel **`TRANCA / ALARME`**, mas o cliente fica fisicamente entre Lucas e o painel.
  - **`CLIENTE`** *(room, pan `+0.05`)*: "Trabalha sozinho até as seis?"
  - Celular vibra (`phoneFocus: true`, `00:18–00:22`). **`Bia ❤️`**: `"Entrando no trevo. Chego em um minutinho."`

- **`00:22–00:31` — Virada (`Real 02:18:22–31` | `CAM 04: 02:19:22–31`):**
  - Lucas entrega o café e olha a **`CAM 04` ampliada**: carro branco da Bia estacionado, cliente e comparsa cercando a porta dela.
  - Som da geladeira corta no seco. Pausa (`0.8 s`).
  - **`LUCAS`** *(close_whisper, pan `0.0`)*: "Um minuto..."

- **`00:31–00:41` — Trava (`Real 02:18:31–41`):**
  - Cliente percebe e sorri:
  - **`CLIENTE`** *(room, pan `+0.05`)*: "Tudo certo aí nas câmeras? Parece que viu fantasma."
  - Lucas tenta ligar para a Bia no celular 3D (`phoneFocus: true`, `00:35–00:38.5`): **`Caixa Postal`**.
  - Cliente apoia a mão perto da cintura e continua entre Lucas e o painel. Lucas entende que não consegue chegar aos botões sem passar por ele.

- **`00:41–00:50` — Ciclo fecha (`Real 02:18:41–50`):**
  - Faróis da Bia aparecem na estrada.
  - Porta do carona do carro prata se abre.
  - Cliente caminha para a porta com o café, repetindo a imagem inicial.
  - **Foco 1 (`00:45–00:47.5`):** Bia chegando ao pátio pela vitrine.
  - **Foco 2 (`00:47.5–00:50`):** painel **`TRANCA / ALARME`** agora livre atrás do balcão.

- **`00:50–00:55` — Escolha (Card Final & CTA Único):**
  - **`O QUE VOCÊ FAZ?`**
  - **`[A] CORRER PRO PÁTIO`** — chega na Bia antes de ela desligar o carro, mas fica desarmado com os dois.
  - **`[B] TRANCAR E DISPARAR O ALARME`** — alerta a Bia e espanta o comparsa, mas Lucas fica preso na loja com o cliente e ela continua lá fora.
  - **`COMENTE A OU B`**
  - **Legenda sugerida (sem spoiler):** `A câmera da bomba quatro tá um minuto adiantada. A ou B?`
