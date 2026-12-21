/* Theory Lab scene SDK. Load with <script src="lab.js"></script> from a scene in /scenes.
 *
 * The stage frame fills the space under the keyboard: design scenes to fit 100vh (scale, don't scroll).
 * Look: link theme.css first in <head> and use its CSS variables (--panel, --ink, --accent, ...), not literal colours.
 * Scenes run in a sandboxed iframe (scripts allowed, no same-origin access), so they talk to the
 * app only through these calls:
 *
 *   Lab.play(["C4","E4","G4"], { arp: false })   play pitches (spelled, with octave; C4 = middle C). Sound is made
 *                                                inside the scene, so the click that triggers it unlocks audio here.
 *                                                Also { duration (s), delay (s from now, to schedule ahead), vel (0..1) }.
 *   Lab.stop()                                   silence everything this scene is playing (and cancel scheduled notes)
 *   Lab.highlight(["C4","E4","G4"], "caption")   light up the main keyboard
 *   Lab.setKey("Bb", "major")                    mark a key's notes on the main keyboard (Lab.setKey(null) clears)
 *   Lab.noteOn(60) / Lab.noteOff(60)             hold/release a MIDI note (shows in the live strip)
 *   Lab.onNotes(fn)                              fn(midis[]) whenever the user's held notes change
 *   Lab.onAction(fn)                             fn('next'|'clear'|'undo'|'hear') from MIDI CC or laptop shortcuts
 *   Lab.state                                    what this scene last saved with Lab.saveState (or null)
 *   Lab.saveState(obj)                           persist progress (the app keeps it per scene + params)
 *   Lab.report(markdown)                         post a result to the chat (as "Lab"); Claude sees it
 *   Lab.attach({title, text, stage?})            attach something to the learner's NEXT chat message (a chip above
 *                                                the message box); stage = {scene, params} adds "Open on stage" to it
 *   Lab.params                                   object passed when the scene was opened
 *   Lab.theory                                   small spelling helpers (see below)
 *   Lab.staff({sharps, flats, notes, ...})        SVG string: treble staff with key signature + notes (see staff())
 *   Lab.grandStaff({sharps, flats, chords, ...})  SVG string: grand staff, one chord per bar (see grandStaff())
 *   Lab.grandStaffBarAt(svg, event, {sharps, flats, count})  which bar of a drawn grand staff was clicked (-1 if none)
 *   Lab.grandStaffChordAt(svg, event, {sharps, flats, chords}) which chord (chords may have beats: 2 = half a bar)
 */
(function () {
  const send = (msg) => parent.postMessage({ lab: true, ...msg }, '*');
  const noteListeners = [];
  const actionListeners = [];
  const attachDoneListeners = [];

  window.addEventListener('message', (e) => {
    if (e.source !== parent || !e.data || e.data.lab !== true) return;
    if (e.data.type === 'notes') noteListeners.forEach((fn) => fn(e.data.held.slice()));
    if (e.data.type === 'action') actionListeners.forEach((fn) => fn(e.data.action));
    if (e.data.type === 'attachDone') attachDoneListeners.forEach((fn) => fn());
    if (e.data.type === 'sound') { soundMode = e.data.mode === 'synth' ? 'synth' : 'piano'; if (soundMode === 'piano') { makeContext(); loadPiano(); } }
  });

  let params = {};
  try { params = JSON.parse(decodeURIComponent(location.hash.slice(1)) || '{}'); } catch (_) { /* none */ }
  const savedState = params.__state ?? null;
  delete params.__state;

  // ---- theory helpers (mirrors js/theory.js, kept tiny) ----
  const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const ACC = { bb: -2, b: -1, '': 0, '#': 1, x: 2 };
  const GLYPH = { '-2': '𝄫', '-1': '♭', 0: '', 1: '♯', 2: '𝄪' };
  const mod = (n, m) => ((n % m) + m) % m;
  const parse = (name) => {
    const m = /^([A-G])(bb|b|#|x|)$/.exec(name);
    return { letter: m[1], acc: ACC[m[2]] };
  };
  const pc = (n) => mod(LETTER_PC[n.letter] + n.acc, 12);
  const ascii = (n) => n.letter + ({ '-2': 'bb', '-1': 'b', 0: '', 1: '#', 2: 'x' })[n.acc];
  const pretty = (n) => n.letter + GLYPH[n.acc];
  const STEPS = { major: [2, 2, 1, 2, 2, 2, 1], minor: [2, 1, 2, 2, 1, 2, 2] };

  // scale("F#") -> [{letter, acc, name:"F♯", ascii:"F#", pc, offset}, ...] (7 notes)
  function scale(tonicName, mode = 'major') {
    const t = parse(tonicName);
    const li = LETTERS.indexOf(t.letter);
    let off = 0;
    return STEPS[mode].map((step, i) => {
      const letter = LETTERS[(li + i) % 7];
      let acc = mod(pc(t) + off - LETTER_PC[letter], 12);
      if (acc > 6) acc -= 12;
      const n = { letter, acc, offset: off };
      off += step;
      return { ...n, name: pretty(n), ascii: ascii(n), pc: pc(n) };
    });
  }

  // withOctaves(notes, 4) -> ["C4","E4","G4"]; octave increments when letters wrap past B.
  function withOctaves(notes, startOctave = 4) {
    let oct = startOctave;
    let prev = -1;
    return notes.map((n) => {
      const li = LETTERS.indexOf(n.letter);
      if (prev >= 0 && li <= prev) oct += 1;
      prev = li;
      return (n.ascii || ascii(n)) + oct;
    });
  }

  // ---- staff notation (treble clef) ----
  // Glyphs are placed from their measured ink bounds, so they land on the right line/space whatever the font.
  const CLEF_FONT = "'Apple Symbols','Bravura','Noto Music','Segoe UI Symbol',serif";
  const ACC_FONT = "system-ui,-apple-system,'Segoe UI Symbol',sans-serif";
  const SHARP_STEPS = [8, 5, 9, 6, 3, 7, 4]; // F5 C5 G5 D5 A4 E5 B4  (step 0 = E4, bottom line)
  const FLAT_STEPS = [4, 7, 3, 6, 2, 5, 1];  // B4 E5 A4 D5 G4 C5 F4
  const inkCache = {};
  function ink(ch, font) {
    const k = ch + font;
    if (!inkCache[k]) {
      const c = document.createElement('canvas').getContext('2d');
      c.font = `100px ${font}`;
      const m = c.measureText(ch);
      inkCache[k] = { a: m.actualBoundingBoxAscent / 100, d: m.actualBoundingBoxDescent / 100 };
    }
    return inkCache[k];
  }
  const ACC_CH = { '-2': '𝄫', '-1': '♭', 0: '♮', 1: '♯', 2: '𝄪' };
  const stepOf = (pitch) => {
    const m = /^([A-G])(bb|b|#|x|)(-?\d)$/.exec(pitch);
    return { step: LETTERS.indexOf(m[1]) + 7 * (Number(m[3]) - 4) - 2, acc: ACC[m[2]] };
  };
  const escXml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  /* staff({ sharps, flats, notes, width, sigColor })
   *   notes: ["C4", ...] or [{ pitch:"F#4", color:"#c33", showAcc:true, label:"7" }, ...]
   *   showAcc draws the note's accidental (♮ for a natural); sigColor colours the LAST key-signature accidental. */
  function staff({ sharps = 0, flats = 0, notes = [], width = 360, sigColor = null } = {}) {
    const G = 10, TOP = 30, BOT = TOP + 4 * G;
    const hasLabels = notes.some((n) => n && n.label != null);
    const H = BOT + 30 + (hasLabels ? 14 : 0);
    const y = (st) => BOT - st * (G / 2);
    const out = [];
    for (let l = 0; l < 5; l++) out.push(`<line x1="0" x2="${width}" y1="${TOP + l * G}" y2="${TOP + l * G}" stroke="currentColor" stroke-opacity=".45" stroke-width="1"/>`);
    // clef: ink from ~1.7 spaces above the staff to ~1.5 below
    const ck = ink('𝄞', CLEF_FONT);
    const clefSize = (7.2 * G) / (ck.a + ck.d);
    out.push(`<text x="2" y="${(TOP - 1.7 * G + ck.a * clefSize).toFixed(1)}" font-size="${clefSize.toFixed(1)}" fill="currentColor" font-family="${CLEF_FONT.replace(/"/g, '')}">𝄞</text>`);
    const acc = (a, x, yy, color = 'currentColor') => {
      const size = a < 0 ? 22 : 20;
      const ch = ACC_CH[a];
      const k = ink(ch, ACC_FONT);
      const asc = k.a * size, desc = k.d * size;
      // sharps/naturals: centre the ink on the line/space. flats: centre the bowl (bottom ~30% of the glyph).
      const base = a < 0 ? yy - desc + 0.3 * (asc + desc) : yy + (asc - desc) / 2;
      return `<text x="${x}" y="${base.toFixed(1)}" font-size="${size}" font-family="${ACC_FONT}" text-anchor="middle" fill="${color}">${ch}</text>`;
    };
    let x = 44;
    for (let i = 0; i < sharps; i++, x += 11) out.push(acc(1, x, y(SHARP_STEPS[i]), sigColor && i === sharps - 1 ? sigColor : undefined));
    for (let i = 0; i < flats; i++, x += 10) out.push(acc(-1, x, y(FLAT_STEPS[i]), sigColor && i === flats - 1 ? sigColor : undefined));
    const list = notes.map((n) => (typeof n === 'string' ? { pitch: n } : n));
    const start = Math.max(x + 22, 96);
    const dx = list.length > 1 ? Math.min(40, (width - start - 14) / (list.length - 1)) : 0;
    list.forEach((n, i) => {
      const { step, acc: a } = stepOf(n.pitch);
      const nx = start + i * dx, ny = y(step);
      const col = n.color || 'currentColor';
      for (let s = -2; s >= step; s -= 2) out.push(`<line x1="${nx - 10}" x2="${nx + 10}" y1="${y(s)}" y2="${y(s)}" stroke="currentColor" stroke-opacity=".45"/>`);
      for (let s = 10; s <= step; s += 2) out.push(`<line x1="${nx - 10}" x2="${nx + 10}" y1="${y(s)}" y2="${y(s)}" stroke="currentColor" stroke-opacity=".45"/>`);
      if (n.showAcc) out.push(acc(a, nx - 15, ny, col));
      out.push(`<ellipse cx="${nx}" cy="${ny}" rx="6.5" ry="4.6" fill="none" stroke="${col}" stroke-width="2.2" transform="rotate(-20 ${nx} ${ny})"/>`);
      if (n.label != null) out.push(`<text x="${nx}" y="${H - 4}" font-size="11" text-anchor="middle" fill="${n.color || 'currentColor'}" fill-opacity="${n.color ? 1 : 0.6}" font-family="${ACC_FONT}">${escXml(n.label)}</text>`);
    });
    return `<svg class="staff" style="color: var(--ink, #1d1d1f)" viewBox="0 0 ${width} ${H}" role="img" aria-label="Staff">${out.join('')}</svg>`;
  }

  /* grandStaff({ sharps, flats, chords, width, split, bassLowest })
   *   chords: [{ notes:["C3","E4","G4"], label:"C", label2?: a second, smaller line under it, beats? }, ...] drawn one per bar, or several per bar when
   *   they have `beats` (4 = whole bar, the default; 2 = half).
   *   The lowest note of each chord always goes on the bass staff; the rest go on the treble staff from `split`
   *   (default "C4") upwards; bassLowest: false places every note by pitch alone. Accidentals are drawn when a note differs from the key signature. */
  function grandStaff({ sharps = 0, flats = 0, chords = [], width = 420, split = 'C4', bassLowest = true } = {}) {
    const G = 10, T_TOP = 34, T_BOT = T_TOP + 4 * G, B_TOP = T_BOT + 6 * G, B_BOT = B_TOP + 4 * G;
    const hasLabels = chords.some((c) => c && c.label != null);
    const hasLabels2 = chords.some((c) => c && c.label2);
    const H = B_BOT + 34 + (hasLabels ? 16 : 0) + (hasLabels2 ? 15 : 0);
    const yT = (st) => T_BOT - st * (G / 2);        // treble: step 0 = E4 (bottom line)
    const yB = (st) => B_BOT - (st + 12) * (G / 2); // bass: step -12 = G2 (bottom line)
    const out = [];
    for (let l = 0; l < 5; l++) {
      out.push(`<line x1="0" x2="${width}" y1="${T_TOP + l * G}" y2="${T_TOP + l * G}" stroke="currentColor" stroke-opacity=".45"/>`);
      out.push(`<line x1="0" x2="${width}" y1="${B_TOP + l * G}" y2="${B_TOP + l * G}" stroke="currentColor" stroke-opacity=".45"/>`);
    }
    out.push(`<line x1="0.5" x2="0.5" y1="${T_TOP}" y2="${B_BOT}" stroke="currentColor" stroke-opacity=".6"/>`);
    out.push(`<line x1="${width - 1}" x2="${width - 1}" y1="${T_TOP}" y2="${B_BOT}" stroke="currentColor" stroke-opacity=".6"/>`);
    const ck = ink('𝄞', CLEF_FONT);
    const cs = (7.2 * G) / (ck.a + ck.d);
    out.push(`<text x="4" y="${(T_TOP - 1.7 * G + ck.a * cs).toFixed(1)}" font-size="${cs.toFixed(1)}" fill="currentColor" font-family="${CLEF_FONT.replace(/"/g, '')}">𝄞</text>`);
    const fk = ink('𝄢', CLEF_FONT);
    const fs = (3.5 * G) / (fk.a + fk.d);
    out.push(`<text x="5" y="${(B_TOP - 0.15 * G + fk.a * fs).toFixed(1)}" font-size="${fs.toFixed(1)}" fill="currentColor" font-family="${CLEF_FONT.replace(/"/g, '')}">𝄢</text>`);
    const acc = (a, x, yy, color = 'currentColor') => {
      const size = a < 0 ? 22 : 20;
      const ch = ACC_CH[a];
      const k = ink(ch, ACC_FONT);
      const asc = k.a * size, desc = k.d * size;
      const base = a < 0 ? yy - desc + 0.3 * (asc + desc) : yy + (asc - desc) / 2;
      return `<text x="${x}" y="${base.toFixed(1)}" font-size="${size}" font-family="${ACC_FONT}" text-anchor="middle" fill="${color}">${ch}</text>`;
    };
    let x = 46;
    for (let i = 0; i < sharps; i++, x += 11) { out.push(acc(1, x, yT(SHARP_STEPS[i]))); out.push(acc(1, x, yB(SHARP_STEPS[i] - 14))); }
    for (let i = 0; i < flats; i++, x += 10) { out.push(acc(-1, x, yT(FLAT_STEPS[i]))); out.push(acc(-1, x, yB(FLAT_STEPS[i] - 14))); }
    const sigAcc = {};
    ['F', 'C', 'G', 'D', 'A', 'E', 'B'].slice(0, sharps).forEach((l) => { sigAcc[l] = 1; });
    ['B', 'E', 'A', 'D', 'G', 'C', 'F'].slice(0, flats).forEach((l) => { sigAcc[l] = -1; });
    const splitStep = stepOf(split).step;
    const start = Math.max(x + 14, 72);
    const { pos, bars: nBars } = grandStaffLayout(chords);
    const bar = nBars ? (width - start) / nBars : 0;
    for (let b = 1; b < nBars; b++) out.push(`<line x1="${start + bar * b}" x2="${start + bar * b}" y1="${T_TOP}" y2="${B_BOT}" stroke="currentColor" stroke-opacity=".35"/>`);
    chords.forEach((c, ci) => {
      const q = pos[ci], seg = Math.min(q.beats, 4 - q.off); // the part of the chord before the next bar line
      const cx = Math.min(start + bar * (q.bar + (q.off + seg / 2) / 4), start + bar * (q.bar + 1) - 9); // keep clear of the bar line
      const list = (c.notes || []).map((n) => (typeof n === 'string' ? { pitch: n } : n))
        .map((n) => ({ ...n, ...stepOf(n.pitch), letter: n.pitch[0] }))
        .sort((a, b) => a.step - b.step);
      list.forEach((n, i) => { n.bass = (bassLowest && i === 0) || n.step < splitStep; });
      for (const onBass of [true, false]) {
        const yf = onBass ? yB : yT;
        const notes = list.filter((n) => n.bass === onBass).map((n) => ({ ...n, st: onBass ? n.step + 12 : n.step }));
        // ledger lines (st is steps above the staff's bottom line)
        if (notes.length) {
          const lo = Math.min(...notes.map((n) => n.st)), hi = Math.max(...notes.map((n) => n.st));
          for (let s = -2; s >= lo; s -= 2) out.push(`<line x1="${cx - 11}" x2="${cx + 11}" y1="${yf(onBass ? s - 12 : s)}" y2="${yf(onBass ? s - 12 : s)}" stroke="currentColor" stroke-opacity=".45"/>`);
          for (let s = 10; s <= hi; s += 2) out.push(`<line x1="${cx - 11}" x2="${cx + 11}" y1="${yf(onBass ? s - 12 : s)}" y2="${yf(onBass ? s - 12 : s)}" stroke="currentColor" stroke-opacity=".45"/>`);
        }
        let prev = null, accCol = 0;
        notes.forEach((n) => {
          const second = prev && n.step - prev.step === 1 && !prev.shift;
          n.shift = !!second;
          const nx = cx + (second ? 12 : 0), ny = yf(n.step);
          const col = n.color || 'currentColor';
          if (n.acc !== (sigAcc[n.letter] || 0)) { out.push(acc(n.acc, cx - 16 - accCol * 11, ny, col)); accCol = (accCol + 1) % 3; }
          out.push(`<ellipse cx="${nx}" cy="${ny}" rx="6.5" ry="4.6" fill="none" stroke="${col}" stroke-width="2.2" transform="rotate(-20 ${nx} ${ny})"/>`);
          prev = n;
        });
      }
      if (c.label2) out.push(`<text x="${cx}" y="${H - 6}" font-size="11.5" text-anchor="middle" fill="currentColor" fill-opacity=".6" font-family="${ACC_FONT}">${escXml(c.label2)}</text>`);
      if (c.label != null) out.push(`<text x="${cx}" y="${H - 6 - (hasLabels2 ? 15 : 0)}" font-size="13" font-weight="600" text-anchor="middle" fill="currentColor" fill-opacity=".8" font-family="${ACC_FONT}">${escXml(c.label)}</text>`);
    });
    return `<svg class="staff grand" style="color: var(--ink, #1d1d1f)" viewBox="0 0 ${width} ${H}" role="img" aria-label="Grand staff">${out.join('')}</svg>`;
  }

  /* grandStaffLayout(chords) -> { pos: [{bar, off, beats, start}], bars }: chords follow each other in 4/4 time
   * by their `beats` (default 4 = a whole bar; any length, e.g. 2, 1.5 or 4.5). A chord can cross a bar line
   * (a jazz "push": start on the and of 4, held into the next bar). bar/off = where it starts; start = in beats. */
  function grandStaffLayout(chords) {
    let t = 0;
    const pos = chords.map((c) => {
      const beats = c && c.beats > 0 ? c.beats : 4;
      const bar = Math.floor(t / 4 + 1e-9);
      const p = { bar, off: t - 4 * bar, beats, start: t };
      t += beats;
      return p;
    });
    return { pos, bars: chords.length ? Math.ceil(t / 4 - 1e-9) : 0 };
  }
  // grandStaffChordAt(svg, event, {sharps, flats, chords}) -> index of the chord under the pointer, or -1
  function grandStaffChordAt(svg, e, { sharps = 0, flats = 0, chords = [] } = {}) {
    const { pos, bars } = grandStaffLayout(chords);
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const start = Math.max(46 + sharps * 11 + flats * 10 + 14, 72);
    const barW = (svg.viewBox.baseVal.width - start) / bars;
    const x = (p.x - start) / barW; // in bars
    if (x < 0 || x >= bars) return -1;
    const t = x * 4; // in beats
    const i = pos.findIndex((q) => t >= q.start && t < q.start + q.beats);
    return i >= 0 ? i : pos.findIndex((q) => q.bar === Math.floor(x));
  }

  /* grandStaffBarAt(svgEl, mouseEvent, { sharps, flats, count }) -> bar index under the pointer, or -1.
   * Mirrors grandStaff()'s layout (bars start after the clefs and key signature). */
  function grandStaffBarAt(svg, e, { sharps = 0, flats = 0, count = 1 } = {}) {
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const start = Math.max(46 + sharps * 11 + flats * 10 + 14, 72);
    const bar = (svg.viewBox.baseVal.width - start) / count;
    const i = Math.floor((p.x - start) / bar);
    return i >= 0 && i < count ? i : -1;
  }

  // ---- local synth: same timbre as the app's, but owned by this frame ----
  let actx = null;
  let master = null;
  // makeContext: create the audio graph without starting playback (allowed before any click), so the piano
  // samples can be decoded while the scene loads. audio(): the same, plus resume, for actually playing.
  function audio() {
    makeContext();
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  function makeContext() {
    if (!actx) {
      actx = new AudioContext();
      master = actx.createGain();
      master.gain.value = 0.55;                 // same level + limiter as the app (js/audio.js)
      const lim = actx.createDynamicsCompressor();
      lim.threshold.value = -6; lim.knee.value = 3; lim.ratio.value = 20;
      lim.attack.value = 0.002; lim.release.value = 0.15;
      master.connect(lim).connect(actx.destination);
      if (soundMode === 'piano') loadPiano();
    }
    return actx;
  }
  const midiOf = (p) => {
    const m = /^([A-G])(bb|b|#|x|)(-?\d)$/.exec(String(p).trim());
    if (!m) throw new Error(`bad pitch ${p}`);
    return (Number(m[3]) + 1) * 12 + LETTER_PC[m[1]] + ACC[m[2]];
  };
  // ---- sampled piano (a copy of js/piano.js: scene frames can't import the app's modules) ----
  // Loaded from /samples/piano/ (CORS-enabled, cached by the browser); until then, or if the samples are
  // missing, notes use the synth below. The app tells the scene which sound to use ('sound' message).
  let soundMode = 'piano';
  const SNAMES = { 0: 'C', 3: 'Ds', 6: 'Fs', 9: 'A' };
  const SAMPLE_MIDIS = [21, ...[1, 2, 3, 4, 5, 6, 7].flatMap((o) => [0, 3, 6, 9].map((k) => 12 * (o + 1) + k)), 108];
  const pianoBuf = new Map();
  let pianoLoading = null;
  function loadPiano() {
    if (pianoLoading) return pianoLoading;
    const queue = SAMPLE_MIDIS.slice();
    const worker = async () => {
      while (queue.length) {
        const m = queue.shift();
        try {
          const r = await fetch(`/samples/piano/${SNAMES[m % 12]}${Math.floor(m / 12) - 1}.mp3`);
          if (r.ok) pianoBuf.set(m, await actx.decodeAudioData(await r.arrayBuffer()));
        } catch (_) { /* missing: that range uses the synth */ }
      }
    };
    pianoLoading = Promise.all([worker(), worker(), worker(), worker()]);
    return pianoLoading;
  }
  function pianoVoice(midi, start, end, vel) {
    let best = null;
    for (const m of pianoBuf.keys()) if (best == null || Math.abs(m - midi) < Math.abs(best - midi)) best = m;
    if (best == null || Math.abs(best - midi) > 3) return false;
    const src = actx.createBufferSource();
    src.buffer = pianoBuf.get(best);
    src.playbackRate.value = Math.pow(2, (midi - best) / 12);
    const v = Math.max(0.05, Math.min(1, vel));
    const g = actx.createGain();
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(0.35 + 0.75 * v * v, start + 0.003);
    g.gain.setTargetAtTime(0.0001, end, 0.06); // damper
    src.connect(g).connect(master);
    src.start(start);
    src.stop(end + 0.5);
    track(g, [src]);
    return true;
  }

  // Same dry voice as the app (js/audio.js): triangle body + filtered sawtooth for brightness,
  // gently decaying. No effects.
  function voice(freq, start, end, vel = 0.7) {
    const midi = 69 + 12 * Math.log2(freq / 440);
    if (soundMode === 'piano' && pianoVoice(Math.round(midi), start, end, vel)) return;
    const v = Math.max(0.05, Math.min(1, vel));
    const g = actx.createGain();
    const decay = Math.min(1.2, Math.max(0.35, 0.9 - (midi - 60) * 0.012));
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(0.5 * v, start + 0.005);
    g.gain.setTargetAtTime(0.16 * v, start + 0.005, decay);
    g.gain.setTargetAtTime(0.0001, end, 0.04);              // release
    const filter = actx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.5;
    filter.frequency.setValueAtTime(Math.min(9000, freq * 6 + 2200 * v), start);
    filter.frequency.setTargetAtTime(Math.max(900, freq * 2.5), start + 0.01, 0.35);
    const body = actx.createOscillator();
    body.type = 'triangle';
    body.frequency.value = freq;
    const edge = actx.createOscillator();
    edge.type = 'sawtooth';
    edge.frequency.value = freq;
    const eg = actx.createGain();
    eg.gain.value = 0.3;
    body.connect(g);
    edge.connect(eg).connect(filter).connect(g);
    g.connect(master);
    for (const o of [body, edge]) { o.start(start); o.stop(end + 0.4); }
    track(g, [body, edge]);
  }

  // Every sounding voice, so stop() can silence them (and cancel ones scheduled ahead with opts.delay).
  const live = new Set();
  function track(g, srcs) {
    const v = { g, srcs };
    live.add(v);
    srcs[0].onended = () => live.delete(v);
  }
  function stopAll() {
    if (!actx) return;
    const now = actx.currentTime;
    for (const v of live) {
      try { v.g.gain.cancelScheduledValues(now); v.g.gain.setTargetAtTime(0.0001, now, 0.03); } catch (_) { /* gone */ }
      for (const s of v.srcs) { try { s.stop(now + 0.25); } catch (_) { /* not started or stopped */ } }
    }
    live.clear();
  }

  function play(notes, opts = {}) {
    const ctx = audio();
    // opts.delay: seconds from now (for scenes that schedule ahead); opts.vel: 0..1 loudness
    const t0 = ctx.currentTime + 0.03 + Math.max(0, opts.delay || 0);
    const stagger = opts.arp ? 0.3 : 0; // opts.duration: seconds to hold a (non-arpeggiated) chord or note
    notes.forEach((p, i) => {
      const start = t0 + i * stagger;
      const last = i === notes.length - 1;
      const end = !stagger ? t0 + (opts.duration ?? 1.4) : last ? start + 0.7 : start + stagger * 0.85;
      voice(440 * Math.pow(2, (midiOf(p) - 69) / 12), start, end, opts.vel ?? 0.7);
    });
  }

  window.Lab = {
    params,
    play: (notes, opts = {}) => { try { play(notes, opts); } catch (err) { console.warn(err); } },
    stop: () => stopAll(),
    highlight: (notes, caption = '') => send({ type: 'highlight', notes, caption }),
    setKey: (tonic, mode = 'major') => send({ type: 'setKey', tonic, mode }),
    noteOn: (midi) => send({ type: 'noteOn', midi }),
    noteOff: (midi) => send({ type: 'noteOff', midi }),
    state: savedState,
    saveState: (state) => send({ type: 'saveState', state }),
    onNotes: (fn) => noteListeners.push(fn),
    onAction: (fn) => actionListeners.push(fn),
    report: (text) => send({ type: 'report', text: String(text) }),
    // update: true refreshes a pending attachment quietly (no focus change). onAttachDone fires when the attachment
    // was sent with a message or removed, so a scene can stop keeping it up to date.
    attach: ({ title, text, stage, update } = {}) => send({ type: 'attach', title: String(title ?? ''), text: String(text ?? ''), stage, update: !!update }),
    onAttachDone: (fn) => attachDoneListeners.push(fn),
    theory: { LETTERS, mod, parse, pc, pretty, ascii, scale, withOctaves },
    staff,
    grandStaff,
    grandStaffBarAt,
    grandStaffChordAt,
    grandStaffLayout,
  };
  // Forward key presses so the computer-keyboard piano keeps working while the scene has focus.
  const typingIn = (t) => t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type !== 'checkbox'
    && t.type !== 'button' && t.type !== 'range') || t.isContentEditable);
  for (const [evt, kind] of [['keydown', 'down'], ['keyup', 'up']]) {
    window.addEventListener(evt, (e) => {
      if (typingIn(e.target)) return;
      // action keys (Enter/Esc/Backspace/Space) are handled by the app; stop them clicking focused buttons here
      if (['Enter', 'NumpadEnter', 'Escape', 'Backspace', 'Space'].includes(e.code)) e.preventDefault();
      send({ type: 'key', kind, code: e.code, repeat: e.repeat, mod: e.metaKey || e.ctrlKey || e.altKey });
    });
  }

  send({ type: 'ready' });
})();
