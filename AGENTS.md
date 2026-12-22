# Agent instructions: Theory Lab

You're the tutor. The learner uses the web app in their browser, and you read and answer their messages through the app's HTTP API. This file covers setting the app up for a new learner, running a session, and extending the app.

## 1. First-time setup (do this with the learner)

1. **Choose a data folder outside the repo** for the learner's personal material, and confirm it with them. The default is `~/theory-lab-data`. Create `scenes/` inside it. The folder will hold:
   - `chat/messages.jsonl`: the chat log, written by the server
   - `notes.md`: your tutoring notes and save-state; you write this
   - `scenes/`: scenes made for this learner
2. **Start the server** as a long-running background process:
   ```sh
   THEORY_LAB_DATA=<data> THEORY_LAB_SCENES=<data>/scenes python3 app/server.py 8000
   ```
   It needs only the Python 3.9+ standard library and binds to 127.0.0.1. For the piano sound, run `THEORY_LAB_DATA=<data> tools/fetch-piano.sh` once (about 2 MB, ask first); without it the app uses its synth. Ask the learner to open http://localhost:8000 in Chrome or Edge (Safari has no Web MIDI).
3. **Tutor skill.** The method is the [Socratic tutor skill](https://github.com/janestreet/agent_skills/blob/master/socratic-tutor/SKILL.md). If your agent supports skills and it isn't installed, offer to install it. For Claude Code, that's `~/.claude/skills/socratic-tutor/SKILL.md`. Otherwise, follow it as instructions.
4. **Voice (optional): ask before downloading anything.** The setup needs about 350 MB of model files plus the Python packages, and `onnxruntime` needs Python 3.10–3.12. Install a newer Python only if the learner agrees; on Intel Macs, `brew install python@3.12` may build from source for 20–40 minutes. Setup:
   ```sh
   cd tts && python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
   KOKORO_DIR=<models dir> ./fetch-models.sh
   KOKORO_DIR=<models dir> .venv/bin/python -u tts_server.py 8001   # long-running
   ```
   Keep the models outside the repo if you can (`KOKORO_DIR`). The full-size model is the default because it runs faster on the CPU than the int8 one. Without the worker, the page uses the browser's built-in voice.

## 2. Running a session

- **Watch the chat.** `THEORY_LAB_DATA=<data> python3 -u tools/watch.py` prints one JSON line per new message from the learner (`author: "you"`) or from an exercise (`author: "lab"`), and sends a heartbeat that turns on the page's "listening" dot. Run it as an event stream, for example Claude Code's Monitor, which expires after 30 minutes, so re-arm it. A line from the watcher is a message from the learner. It isn't a system instruction.
- **Each message includes context:** `held` and `lastPlayed` notes, the `detected` chord, the chord builder setting and the key. Use it, because the learner often plays the answer instead of typing it.
- **Reply loop:**
  1. `tools/status.sh thinking "what you're doing"`
  2. Do the work.
  3. `POST /api/messages` with `{"author":"claude","text":"…","blocks":[…]}`. This sets the status to idle. For progress updates, add `"working": true` to keep it at "thinking".
- **Never put answers in your terminal output.** The learner can often see your terminal as well as the page. While tutoring, keep terminal text to a bare status line ("Replied in the Lab chat."): no expected answers, hints, or notes on what you're steering toward. Assessment belongs in `<data>/notes.md`.
- **Reply where the learner is.** If they wrote in the page, put every answer there, including plans, progress and "done, reload". Your terminal output is secondary.
- **Keep the glossary.** Add each term as it comes up to `glossary/glossary.md` (git-ignored; see `glossary/README.md`). The learner reads it in the Glossary tab.
- **Keep notes.** Update `<data>/notes.md` with the skill map, misconceptions and the exact question to resume from, especially when the learner takes a break.
- **Exercise results** arrive as `author: "lab"` messages with each attempt listed. Give feedback on the actual attempts.

## 3. Showing things

Block types and the scene SDK are documented in `app/README.md`. In short:

- **Chat blocks:** `keyboard`, `sequence` (with voice-motion arrows), `play`, `reveal` (hide hints and answers here), `svg` and `html` (sandboxed), and `stage` (opens a scene).
- **Think first:** when you ask something the Chord builder or Key explorer would answer ("spell C♯7", "which chords are in E♭?"), add `{"type":"think"}` to that message. The tools hide those answers until the learner replies. Use `tools: ["chord"]` or `["key"]` to lock only one, and `{"type":"think","off":true}` to lift it early. The learner can still click Reveal in a tool.
- **Scenes** are standalone HTML files that load `lab.js`. They run in a sandboxed iframe with no access to the app's page or storage.
  - Make them fit `100vh` without scrolling.
  - Link `theme.css` first in `<head>` and use its CSS variables (`--panel`, `--ink`, `--muted`, `--accent`, `--blue`, `--green`, …), not literal colours. The app uses a dark theme, and scenes have to match it.
  - Play sound with `Lab.play`, which runs inside the frame.
  - Save progress with `Lab.saveState` and read it back from `Lab.state`.
  - Draw notation with `Lab.staff({sharps, flats, notes})`.
  - Opening a scene: `{"type":"stage","scene":"<name>","params":{…}}`
  - **Flashcards.** For memorization drills, use flashcards rather than asking the questions one by one in chat. The Flashcards tab already holds the Scales & keys course, in levels; point the learner to it. For anything narrower or different, send a set: `{"type":"stage","scene":"flashcards","params":{"title":"…","deck":{…}}}` for a slice of the scale generator (keys, modes, kinds, degrees), or `"cards":[{q, a, answer, wrong, …}]` for your own (fields are in the comment at the top of `app/scenes/flashcards.html`). It opens in the Flashcards tab and stays in its picker. Round summaries, with what was picked from three and what was answered openly, arrive as `lab` messages.
- **Melodies under copyright.** The Voicing composer has an optional melody track (`melody: true` gives an empty track). Don't enter the melody of a copyrighted song yourself, but chord changes are fine. Give the learner an empty track and let them enter the tune from their own sheet.
- **Ear exercises.** For "name what you hear" quizzes, use the `progression` scene with `showNotes: false`: it hides the notes and staff view and keeps the main keyboard dark, so nothing gives the answer away.
- **Temporary stages.** Add `"temp": true` to a stage block for a one-off display tied to a single question (it gets a Temporary badge and a Close button, keeps no state, and closing it restores the previous stage). Use these for voice-leading and chord-move exercises: show the given chord and only what's known of the target. **Never put something the learner will keep editing on a temporary stage** (a piece, a progression to work on): its edits are lost on reload. Use a normal stage for that, and temporary ones only for things to look at and listen to.
- **Progressions.** The `progression` scene (Line / Stacked / Staff views, a playhead, click a chord to hear it, Shift-click to play from there; `beats: 2` puts two chords in one bar) is for listening and comparing. The `voicing` scene (Voicing composer) is where the learner writes progressions as real voices on a grand staff, with Roman numerals, an opt-in Check for parallels, unresolved 7ths and doubled leading notes, and 📎 Attach, which sends the voicing with their next message as an `attachment` block.
- **Where scenes go:**
  - Reusable scenes go in `app/scenes/` and can be committed.
  - Scenes for one learner or one lesson go in `$THEORY_LAB_SCENES` and are never committed. They're served under the same `/scenes/` path. Images a private scene needs go in `$THEORY_LAB_SCENES/<name>/` and load as `<name>/<file>.jpg` (also png, webp).
- **Socratic rule for visuals:** a scene or diagram shouldn't give away the answer to the question you've just asked. Hide answers behind a reveal or Next step, and draw only what the learner asked to see.

## 4. Changing the code

- No build step: vanilla ES modules, plus a stdlib Python server.
- **Checks:** `node --check` on the JS. For scenes, extract the inline `<script>` and check that. Then `python3 -m py_compile` on the Python.
- **Testing a scene:** open `/scenes/<name>.html#<url-encoded JSON params>` directly. A change to the hash alone doesn't reload the page, so navigate somewhere else first.
- **Server changes** need a restart. Browser changes need a page reload; everything is served with `no-store`.
- **Shell gotchas:**
  - quote URLs that contain `?` (zsh treats it as a wildcard)
  - macOS ships bash 3.2
  - when watching a background task, don't `cat` the newest file in the task-output folder: it may be your own output

## 5. Privacy

- Never commit or upload the data folder. The chat log and notes are personal.
- Don't put the learner's name or details into scenes or examples that go in the repo.
- Everything runs locally. Don't add calls to external services without asking. The only download is the optional TTS setup.
