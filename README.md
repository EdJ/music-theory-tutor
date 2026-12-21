# Theory Lab

A local web app for learning music theory with a tutor (Claude) at your side. You get:

- a playable **keyboard**: mouse, MIDI keyboard, or your laptop keys in the Ableton layout
- a **live analysis strip** that spells what you play, with intervals and chord detection (including inversions)
- a **chord builder** and **key explorer** that spell everything correctly (C♯7 is C♯ E♯ G♯ B, not C♯ F G♯ C)
- a **chat sidebar** where the tutor can send playable diagrams: keyboards, progressions, hints and custom SVG
- a **stage** where the tutor opens interactive scenes: circle of fifths, explainers and exercises you answer by playing
- optional **text-to-speech** with a local Kokoro-82M model

Everything runs on `127.0.0.1`. Nothing leaves your machine.

## Setup

**Using a coding agent?** Point it at [`AGENTS.md`](AGENTS.md) and it can do the setup with you. Claude Code reads it automatically through `CLAUDE.md`.

1. **Get the code** and start the app. It needs only Python 3.9+ and no packages:
   ```sh
   git clone https://github.com/EdJ/music-theory-tutor.git theory-lab && cd theory-lab
   mkdir -p ~/theory-lab-data/scenes          # your chat history and private scenes live here, outside the repo
   THEORY_LAB_DATA=~/theory-lab-data THEORY_LAB_SCENES=~/theory-lab-data/scenes python3 app/server.py
   ```
   Open http://localhost:8000 in Chrome or Edge. Allow MIDI access if you want to use a keyboard.

2. **Install the tutor skill.** The teaching method comes from the [Socratic tutor skill](https://github.com/janestreet/agent_skills/blob/master/socratic-tutor/SKILL.md): one question at a time, a skill map with levels, strict evaluation and spaced review. For Claude Code, save that `SKILL.md` as `~/.claude/skills/socratic-tutor/SKILL.md`.

3. **Connect the agent.** In Claude Code, start a session in this folder and ask it to tutor you on a topic. Ask it to watch the site chat as well, with the command below (on Claude Code's Monitor, re-armed every 30 minutes). Then each message you send from the page reaches the agent, and it replies in the page:
   ```sh
   THEORY_LAB_DATA=~/theory-lab-data python3 -u tools/watch.py
   ```
   Replies, diagrams and scenes go back through the HTTP API (see "The tutor side" below).

4. **Optional:** set up the local voice (see "Text-to-speech" below).

## Run

```sh
python3 app/server.py            # http://localhost:8000 (stdlib only, Python 3.9+)
```

Open it in Chrome or Edge. Web MIDI doesn't work in Safari.

| Environment variable | Default | What it does |
|---|---|---|
| `THEORY_LAB_DATA` | `./data` | Where the chat log lives (`chat/messages.jsonl`) |
| `THEORY_LAB_SCENES` | (none) | An extra folder of private scenes, served under `/scenes/`; a scene's images (jpg, png, webp) can sit in a folder named after it, at `/scenes/<name>/<file>` |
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
