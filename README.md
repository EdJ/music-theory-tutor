# Theory Lab

A local web app for learning music theory with a tutor (Claude) at your side. You get:

- a playable **keyboard**: mouse, MIDI keyboard, or your laptop keys in the Ableton layout
- a **live analysis strip** that spells what you play, with intervals and chord detection (including inversions)
- a **chord builder** and **key explorer** that spell everything correctly (C♯7 is C♯ E♯ G♯ B, not C♯ F G♯ C)
- a **chat sidebar** where the tutor can send playable diagrams: keyboards, progressions, hints and custom SVG
- a **stage** where the tutor opens interactive scenes: circle of fifths, explainers and exercises you answer by playing
- optional **text-to-speech** with a local Kokoro-82M model

Everything runs on `127.0.0.1`. Nothing leaves your machine.

## Run

```sh
python3 app/server.py            # http://localhost:8000 (stdlib only, Python 3.9+)
```

Open it in Chrome or Edge. Web MIDI doesn't work in Safari.

| Environment variable | Default | What it does |
|---|---|---|
| `THEORY_LAB_DATA` | `./data` | Where the chat log lives (`chat/messages.jsonl`) |
| `THEORY_LAB_SCENES` | (none) | An extra folder of private scenes, served under `/scenes/` |
| `THEORY_LAB_TTS` | `http://127.0.0.1:8001` | The Kokoro worker the app passes speech requests to |

Keep personal material (your chat history, lesson notes, scenes made for one learner) outside the repo, and point the app at it with the two variables above. `data/` is git-ignored in case you use the default.

## The tutor side

The tutor is any agent that can run shell commands, such as Claude Code:

- `tools/watch.py` prints each new learner message as one line, which the agent can stream as events. It also posts a "listening" heartbeat.
- `tools/status.sh thinking "note"` / `idle` drives the "Claude is thinking" indicator.
- Replies are `POST /api/messages` with `{"author":"claude","text":"…","blocks":[…]}`. See `app/README.md` for the block types and the scene SDK.

## Text-to-speech (optional)

```sh
cd tts
python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt   # onnxruntime needs Python 3.10–3.12
./fetch-models.sh                                                      # ~350 MB
.venv/bin/python tts_server.py                                         # 127.0.0.1:8001
```

Without the worker, the page uses the browser's built-in voice.

## Layout

```
app/          server.py, index.html, js/, css/, scenes/ (built-in scenes + lab.js scene SDK)
tools/        watch.py (chat → event stream), status.sh
tts/          tts_server.py (Kokoro worker), requirements.txt, fetch-models.sh
```
