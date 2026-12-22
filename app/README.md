# Theory Lab

A small static web app for music theory practice. It has no build step and no dependencies.

## Run

```sh
cd app   # from the repo root
python3 server.py            # serves the app and the chat API on http://localhost:8000
```

Plain `python3 -m http.server` still serves the app, but the chat panel won't work with it.

## Chat and blocks

Messages are stored in `$THEORY_LAB_DATA/chat/messages.jsonl` (default `data/` at the repo root). The page polls `GET /api/messages?since=<id>`, and both you and Claude post with `POST /api/messages`. Claude watches the file while a Claude Code session is open.

**Conversation status.** The chat header shows **listening** while Claude's watcher (`../tools/watch.py`, run by Claude Code's Monitor tool) is sending its heartbeat. A bubble at the end of the chat shows where each exchange is up to:

- **Sent:** your message is saved.
- **Seen:** the watcher has passed it to Claude.
- **Working:** Claude is on it, with a note and a timer. Claude sets this with `../tools/status.sh thinking "note"`.
- Claude's reply clears the bubble. A reply posted with `"working": true` is a progress update and leaves the status as it is.

Claude's messages can include `blocks`. Pitches are written with an octave, for example `C#4` or `Eb3`, where C4 is middle C:

| type       | fields                                                                           |
|------------|----------------------------------------------------------------------------------|
| `keyboard` | `notes`, `title?`, `caption?`, `root?` (false turns off the root highlight)      |
| `sequence` | `steps: [{notes, label?, caption?}]`, `title?`, `tempo?` (seconds), `motion?`     |
| `play`     | `notes`, `label?`, `arp?`                                                        |
| `reveal`   | `text`, `label?` (a hidden hint)                                                 |
| `svg`      | `svg`, `height?` (shown in a sandboxed iframe)                                   |
| `html`     | `html`, `height?` (sandboxed, scripts disabled)                                  |

| `stage`    | `scene?`, `params?`, `title?`, `text?`, `blocks?`, `temp?` (opens on the Stage; it opens automatically when the message arrives live). `temp: true` makes it a one-off display for a single question: it has a Temporary badge and a Close button, saves no scene state, and closing it brings back the last non-temporary stage |
| `key`      | `tonic` ("Bb"), `mode?` ("major"/"minor"), or `off: true`: marks that key's notes on the main keyboard (the badge under it names the key, its ♯/♭ count and notes) and spells played notes in it. The latest one in the log wins |

## Controls: MIDI map and shortcuts

The **MIDI map** button in the header assigns controls to four stage actions: **Next**, **Clear**, **Undo last note** and **Hear it**. Press **Learn** next to an action, then press a control. Any CC works (buttons, pads, a sustain pedal, or a touch strip pushed past halfway), and so do transport buttons that send MIDI start, stop or continue. Mappings are saved in the browser's localStorage.

The laptop shortcuts are **Enter** for next, **Esc** for clear, **Backspace** for undo and **Space** for hear it. They work while the Stage tab is open, including when a scene has focus. Scenes receive the actions through `Lab.onAction(fn)`.

## Stage and scenes

The **Stage** tab shows either a written lesson (`text` and `blocks`) or a **scene**. A scene is an HTML file at `scenes/<name>.html`. It fills the space under the keyboard, so design it to fit the window height (100vh) and scale rather than scroll. The scene picker lists every scene file, using its `<title>` as the name. **⤢ Expand** (top right of the Stage) makes the stage fill the whole window, over the chat and keyboard; **⤡ Restore** or **Esc** goes back, and the choice is remembered.

Scenes link `scenes/theme.css`, which has the same dark palette as the app, and should style themselves with its variables. Scenes run in a sandboxed iframe: scripts are allowed, but they can't reach the app's page or the chat API. They load `lab.js` and talk to the app through `Lab.play`, `Lab.highlight`, `Lab.noteOn`/`noteOff`, `Lab.onNotes` (your held notes, live) and `Lab.params`, plus a few spelling helpers in `Lab.theory`. Key presses are passed back to the app, so the computer-keyboard piano still works while the scene has focus.

**Saving and resuming.** The app remembers what was on the stage last time and reopens it when you load the page. `?scene=<name>` in the URL opens a scene directly. Scenes run in a sandbox and can't use localStorage, so they call `Lab.saveState(obj)` and the app stores the state for them, separately for each scene and task list. When the scene reopens, the saved state is available as `Lab.state`.

**Notation.** `Lab.staff({sharps, flats, notes, sigColor})` returns an SVG treble staff with a key signature and whole notes. Notes can be pitch strings or `{pitch, color, showAcc, label}`. The circle of fifths uses it to show each key's signature and scale.

**Key-signature explainer** (`scenes/key-signatures.html`, params `{mode:'sharps'|'flats'}`) steps through the keys one at a time. The shared tetrachord carries over to the next key, the mismatched step is flagged, and the note that fixes it becomes the new sharp or flat. It asks before it reveals. Next/Enter and Undo/Backspace work in it.

**Exercise scene** (`scenes/exercise.html`): you play in answers to tasks, which come from `params.tasks`. There are two task types: `chord` (pitch classes in any octave or order). You can play a chord together, and it's checked when you let go; if you played too few notes, the next thing you play starts fresh. Or you can enter the notes one at a time and `sequence` (pitch classes in order). A task can also have `listen` (an ear task with a **Hear it** button), `play` (the pitches to sound), and `hint` (shown after the first miss). A wrong chord shows how far each note is above the root. When the set is done, the scene posts a summary to the chat with `Lab.report`, as the author `lab`, and Claude's watcher picks it up.

A scene can load libraries such as three.js from a CDN, using `<script type="importmap">`, when it needs them.

Message text supports `**bold**`, `` `code` ``, `#` headings, and `-` or `1.` lists.

Then open http://localhost:8000 in **Chrome or Edge**. Web MIDI needs a secure context; `localhost` counts as one. Safari doesn't support Web MIDI. The app has to be served over HTTP because ES modules won't load from `file://`.

The first click anywhere starts the audio, because browsers block sound until you interact with the page.

## Panels

- **Chord builder:** choose a root and a quality to see and hear the chord, spelled correctly by letter name (for example, C♯7 = C♯ E♯ G♯ B), with each interval in semitones.
- **Key explorer:** shows the scale in step-size layout (`C 2 D 2 E 1 F …`) and the seven diatonic 7th chords. Click a row to hear and see a chord.
- **Live input:** play your MIDI keyboard, your computer keyboard, or click and hold keys on screen.
  The computer keyboard uses the Ableton Live layout: `A S D F G H J K L ; '` are the white keys
  (C up to F), `W E T Y U O P` are the black keys, `Z`/`X` shift the octave and `C`/`V` change velocity. It shows the semitones above the bass, the interval names, and the chord it detects (including inversions).
- **Key marking:** when a question is set in a key, Claude sends a `key` block and the keyboard marks the key's notes. Scenes can do the same with `Lab.setKey(tonic, mode)`.
- **Tabs:** Stage (scenes and lessons from chat), Chord builder, Key explorer, **Composer** (always holds the composer; a chat `stage` block for `composer` opens here, and the tab reopens the last piece), **Flashcards** (the Scales & keys course, plus sets from Claude) and **Glossary** (`glossary/glossary.md`, with a filter).
- **Composer** (`composer` scene): chords (I–vii) and a melody as scale degrees, by step input: press a degree or play a note and it's written at the cursor, which moves on. Loops with a playhead; **Send to Claude** posts it to the chat. **Melody player** (`melody` scene) plays a given melody over chord symbols.
- **Think first:** when Claude asks a question the tools could answer, its message carries a `think` block. The Chord builder and Key explorer then hide those answers, and a pill in the header says so, until you reply in the chat or click Reveal. Sound still plays, so you can use your ear.

## Layout

```
js/theory.js    spelling-aware notes, intervals, chords, scales, chord detection
js/audio.js     Web Audio synth (held notes + scheduled playback)
js/keyboard.js  SVG keyboard (highlights, labels, pointer input)
js/midi.js      Web MIDI input
js/qwerty.js    computer keyboard as MIDI (Ableton layout)
js/chat.js      chat panel + block renderers (the diagram hook)
js/main.js      UI wiring
server.py       static server + chat API (stdlib only, binds 127.0.0.1)
```

## Text-to-speech (Kokoro)

The 🔊 button and the "read replies aloud" option use **Kokoro-82M** (the full-size `kokoro-v1.0.onnx`, run on the CPU), running locally:

```sh
cd tts && .venv/bin/python tts_server.py   # 127.0.0.1:8001; see the top-level README for setup
```

The app server passes `POST /api/tts` on to it, and audio is cached in `tts/cache/`. Each new message from Claude is generated ahead of time. If the worker isn't running, the page falls back to the browser's own voice. To change the voice, set `localStorage['tts.voice']`, for example to `bf_emma` (British). The default is `af_heart`. On an older dual-core Intel laptop the full-size model runs at about real time. The int8 model was about 2.5× slower, even with CoreML on the GPU, and the full-size model fails under CoreML. `KOKORO_MODEL=int8` switches back to the int8 model.

**Voicing composer** (`scenes/voicing.html`): a progression written as real voices on a grand staff, one chord per bar. Click the staff to add a note (a ghost note shows where; the key signature supplies the accidental), click a note to select it and again to remove it (or turn on **⌫ Erase**: each click on a note removes it, and dragging removes every note passed over, as one undo step). Or play a chord and let go to write it into the current bar (sorted bottom to top; the cursor moves on). With a note selected, then ↑/↓ for a scale step, ⇧↑/⇧↓ for a semitone, **♯ ♭ ♮** (or the `#` `b` `n` keys) to set its accidental, Delete to remove. With nothing selected, ♯ ♭ ♮ apply to the next note added. Roman numerals with inversion figures are worked out from the notes, plus a jazz chord symbol (G7, Dm9, G13, G7(♭9), G7sus4, C6/9, Am7/C) under it on the staff (**Names**: Roman + symbol, Roman, or Chord symbol), in the Note list and in what's sent to Claude. Plain triads and 7ths are read classically; 9ths, 11ths, 13ths, altered tensions, sus and add chords get extended readings (V13, ii9, V7sus4, I(add9)). **Check** (off by default) flags parallel 5ths and octaves, and chord 7ths that don't step down in the same voice. Play/loop, listening without editing (Shift-click a bar to hear its chord, ⌘/Ctrl-click to play from that bar; or **🎧 Audition**, where a plain click hears and Shift-click plays from), follow one voice, undo/redo, Send to Claude, and **📎 Attach to next message** (a chip above the chat box; it keeps up with later edits until sent; the voicing goes with your next message as an `attachment` block, with Open on stage). Chord lengths: **½ Split** splits the selected chord into two (7a / 7b), **Join ▸** merges it with the next one, and **⇤ ½ earlier** / **½ later ⇥** move its start by half a beat. A chord can cross a bar line, so a jazz push (on the and of 4, held over) is a chord started ½ beat early; it's named after the bar it's pushed into. **♪ Melody** (optional per stage) adds a single melody line above the chords, lined up in time with them: pick a length (whole, dotted half, half, dotted quarter, quarter, eighth) and click the melody staff past the last note to add one, or turn on **🎹 Play in** and play it on the keyboard. Click a note to select it, or click it at another pitch to move it. A length button changes the selected note, and ↑/↓, ♯ ♭ ♮ and Delete work on it. **𝄽 Rest** adds a rest, or turns the selected note into one. The melody plays with the chords and goes with Attach. Params: `melody: true` (empty track) or `melody: [{p: "E5" | null, d: beats}]`. Params: `{title, prompt, tonic, mode, bpm, bars: n | [{notes, beats?} | {degree} | null]}` (`beats`: length in beats, in ½ steps; default 4) (a `{degree}` bar gets a plain root-position voicing to revoice).

**Progression scene** (`scenes/progression.html`): params are `{title, prompt, items:[{label, chords:[{name, notes, beats?}]}]}` (`beats`: length in beats, default 4; `beats: 2` = half a bar, and chords may cross bar lines). The chord that's sounding is lit up (playhead) in every view. Each item has Play, a slower note-by-note playback, buttons to follow one voice at a time. In the Staff view, click a chord to hear it, and Shift- or ⌘/Ctrl-click to play from there.

**Flashcards** (the Flashcards tab; `scenes/flashcards.html`): question-and-answer cards with spaced repetition. The tab always holds the built-in course, **Scales & keys**, which is learned in levels: (1) how many sharps/flats each major key has, both ways round; (2) the order of sharps and flats, and key signatures; (3) spelling major scales; (4) minor keys: relatives, minor signatures and scales; (5) useful degrees: the 4th, 5th and leading note. A level opens when 80% of the one before is in box 3, or early from the Deck panel, and stays open; new cards come in lowest level first. A chat `stage` block for `flashcards` with params adds a set from Claude to the tab's picker and opens it. A set is either a slice of the generator (`deck`) or Claude's own `cards`, and each set keeps its own progress. Flavours: **Mixed** (the default) asks new and shaky cards as Pick 1 of 3 and the rest as open answers; a right pick lifts a card no higher than box 2. **Answer**: the scene checks what you enter. Notes come in by clicking a letter, which pops up a ♭ ♯ pair above it, by typing (`Eb F G Ab`, `F#`, `Bbb`, `Fx`), or by playing them (checked by pitch only). Counts come from a 1♯–7♯ / 1♭–7♭ / none pad or typed (`3b`). Answers of a known length rotate once full. After a scale card, "now play it" listens for the scale up an octave. **Pick 1 of 3** and **Flip** (self-marked) are there too. Each round posts a summary to the chat, with level progress for the course. Params and card fields are in the comment at the top of the scene.

## Piano sound

The app and its scenes play a sampled grand piano: the **Salamander Grand Piano** by Alexander Holm
(CC-BY 3.0, https://archive.org/details/SalamanderGrandPianoV3), MP3s as hosted by Tone.js. Run
`THEORY_LAB_DATA=<data> tools/fetch-piano.sh` once to download the 30 samples (~2 MB) into
`<data>/samples/piano/` (or set `THEORY_LAB_SAMPLES`). The server serves them at `/samples/piano/` with CORS so
the sandboxed scenes can load them. Without the samples, or with **Sound: Synth** in the header, the original
synth plays instead. The scenes follow the header setting (`{type:'sound', mode}` message).
