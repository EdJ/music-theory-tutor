import { Synth } from './audio.js';
import { Keyboard } from './keyboard.js';
import { initMidi } from './midi.js';
import { initQwerty } from './qwerty.js';
import { initChat, renderBlock, renderText } from './chat.js';
import { initStage } from './stage.js';
import { initMapping, ACTION_KEYS } from './mapping.js';
import * as T from './theory.js';

const $ = (s) => document.querySelector(s);
const ROOTS = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const KB_LOW = 48; // C3
const KB_HIGH = 84; // C6

const synth = new Synth();
// Sound: sampled piano or the plain synth. The scenes on the stages follow the same setting.
$('#sound').value = synth.sound;
synth.preload(); // decode the piano samples now, so the first note is already the piano
$('#sound').addEventListener('change', (e) => {
  synth.setSound(e.target.value);
  [stage, composer, flashcards].forEach((st) => st?.setSound?.(synth.sound));
});
const held = new Set();
const state = {
  chordRevealed: false,
  keyRevealed: false,
  focus: null, // { midis, labels, caption, hidden }
  activeKeyRow: null,
};
// "Think first": the tutor hides answers in the tools while you work on its question
// (a `think` block in a chat message). It lifts when you reply, or per tool when you click Reveal.
let thinkLock = { on: false, tools: ['chord', 'key'] };
const thinkFirst = (tool) => thinkLock.on && thinkLock.tools.includes(tool);
function setThinkLock(on, { tools } = {}) {
  const next = { on: !!on, tools: Array.isArray(tools) && tools.length ? tools : ['chord', 'key'] };
  if (next.on === thinkLock.on && next.tools.join() === thinkLock.tools.join()) return;
  thinkLock = next;
  state.chordRevealed = false;
  state.keyRevealed = false;
  const pill = $('#think-pill');
  pill.hidden = !thinkLock.on;
  renderKey();
  renderChord();
  renderActive();
}

// Place a root near middle C so chords fit on the keyboard.
const rootMidi = (note) => {
  const m = 60 + T.pcOf(note);
  return m > 66 ? m - 12 : m;
};

// ---- Keyboard + focus ------------------------------------------------------

const kb = new Keyboard($('#keyboard'), {
  fit: true,
  low: KB_LOW,
  high: KB_HIGH,
  onDown: (m) => { synth.noteOn(m); press(m); },
  onUp: (m) => { synth.noteOff(m); release(m); },
});

function setFocus(focus) {
  state.focus = focus;
  if (!focus || focus.hidden) {
    kb.setHighlights();
    $('#kb-caption').textContent = focus?.hidden ? 'Answer hidden — work it out, then Reveal.' : '';
    return;
  }
  kb.setHighlights(new Map(focus.midis.map((m, i) => [m, { label: focus.labels[i], root: i === 0 }])));
  $('#kb-caption').textContent = focus.caption ?? '';
}

// ---- Key context: the key the conversation is in, marked on the keyboard (set by a `key` chat block) ----
// Played notes are spelled in that key too (C♯ in D major, not D♭).
let keyCtx = null; // { name, spell: Map pc -> {letter, acc} }
function setKeyContext(spec) {
  const badge = $('#key-badge');
  let scale = null;
  if (spec?.tonic) {
    try {
      const tonic = String(spec.tonic).replace(/♭/g, 'b').replace(/♯/g, '#');
      scale = T.buildScale(tonic, spec.mode === 'minor' ? 'minor' : 'major');
    } catch (err) { console.warn('key block:', err.message); }
  }
  if (!scale) {
    keyCtx = null;
    kb.setKeyContext(null);
    badge.hidden = true;
  } else {
    const spell = new Map(scale.notes.map((n) => [T.pcOf(n), n]));
    keyCtx = { name: `${T.noteName(scale.tonic)} ${scale.mode}`, spell };
    kb.setKeyContext(new Map(scale.notes.map((n, i) => [T.pcOf(n), { label: T.noteName(n), tonic: i === 0 }])));
    const sharps = scale.notes.filter((n) => n.acc > 0).length, flats = scale.notes.filter((n) => n.acc < 0).length;
    const sig = sharps ? `${sharps}♯` : flats ? `${flats}♭` : 'no ♯/♭';
    badge.querySelector('span').innerHTML =
      `<b>${keyCtx.name}</b> · ${sig} · ${scale.notes.map(T.noteName).join(' ')}`;
    badge.hidden = false;
  }
  renderLive();
}
$('#key-badge button').addEventListener('click', () => setKeyContext(null));
// A note name for midi m, spelled from the current key when the note belongs to it.
function spellMidi(m) {
  const n = keyCtx?.spell.get(((m % 12) + 12) % 12);
  if (!n) return T.midiName(m);
  return T.noteName(n) + (Math.floor((m - n.acc) / 12) - 1); // B♯3 is the C4 key; C♭4 is the B3 key
}

// ---- Chord builder ---------------------------------------------------------

function fillSelect(sel, items) {
  sel.replaceChildren(...items.map(([value, text]) => new Option(text, value)));
}
fillSelect($('#chord-root'), ROOTS.map((r) => [r, T.prettyName(r)]));
fillSelect($('#chord-quality'), T.CHORDS.map((c) => [c.id, `${c.symbol || '(maj)'} — ${c.name}`]));

function currentChord() {
  const c = T.buildChord($('#chord-root').value, $('#chord-quality').value);
  const base = rootMidi(c.root);
  return { ...c, midis: c.notes.map((n) => base + n.semis) };
}

function renderChord() {
  const c = currentChord();
  const hide = thinkFirst('chord') && !state.chordRevealed;
  $('#chord-reveal').hidden = !hide;
  const rows = c.notes.map((n) => `
    <tr><td>${hide ? '<span class="hidden-ans">?</span>' : T.noteName(n.note)}</td>
        <td>${n.label}</td>
        <td class="num">${n.semis}</td></tr>`).join('');
  $('#chord-out').innerHTML = `
    <div class="big">${c.name}</div>
    <table><tr><th>Note</th><th>Interval from root</th><th>Semitones</th></tr>${rows}</table>`;
  setFocus({
    midis: c.midis,
    labels: c.notes.map((n) => T.noteName(n.note)),
    caption: `${c.name}: ${c.notes.map((n) => T.noteName(n.note)).join(' ')}`,
    hidden: hide,
  });
}

for (const id of ['#chord-root', '#chord-quality']) {
  $(id).addEventListener('change', () => { state.chordRevealed = false; renderChord(); });
}
$('#chord-play').addEventListener('click', () => { renderChord(); synth.play(currentChord().midis); });
$('#chord-arp').addEventListener('click', () => {
  renderChord();
  synth.play(currentChord().midis, { stagger: 0.35, duration: 1.2 });
});
$('#chord-reveal').addEventListener('click', () => { state.chordRevealed = true; renderChord(); });

// ---- Key explorer ----------------------------------------------------------

fillSelect($('#key-tonic'), ROOTS.map((r) => [r, T.prettyName(r)]));

function currentKey() {
  const scale = T.buildScale($('#key-tonic').value, $('#key-mode').value);
  const base = rootMidi(scale.tonic);
  return { scale, base, chords: T.diatonicSevenths(scale) };
}

function renderKey() {
  const { scale, base, chords } = currentKey();
  const hide = thinkFirst('key') && !state.keyRevealed;
  $('#key-reveal').hidden = !hide;

  // Step-size layout: C 2 D 2 E 1 F ...
  const names = [...scale.notes, scale.tonic].map(T.noteName);
  $('#key-steps').innerHTML = names.map((n, i) => (i < 7
    ? `${n} <span class="step ${scale.steps[i] === 1 ? 'half' : ''}">${scale.steps[i]}</span> `
    : n)).join('');

  const rows = chords.map((ch, i) => `
    <tr class="clickable ${state.activeKeyRow === i ? 'active' : ''}" data-row="${i}">
      <td>${hide ? ch.numeral : ch.roman}</td>
      <td>${hide ? '<span class="hidden-ans">?</span>' : ch.name}</td>
      <td>${hide ? '<span class="hidden-ans">? ? ? ?</span>' : ch.notes.map(T.noteName).join(' ')}</td>
      <td class="num">${hide ? '' : ch.semis.join('·')}</td>
    </tr>`).join('');
  $('#key-chords').innerHTML = `
    <table><tr><th>Degree</th><th>7th chord</th><th>Notes</th><th>Semitones</th></tr>${rows}</table>`;

  $('#key-chords').querySelectorAll('tr[data-row]').forEach((tr) => {
    tr.addEventListener('click', () => {
      const i = Number(tr.dataset.row);
      state.activeKeyRow = i;
      renderKey();
      const ch = chords[i];
      synth.play(ch.semis.map((s) => base + ch.offsetFromTonic + s));
    });
  });

  const row = state.activeKeyRow;
  if (row == null) {
    const midis = [...scale.offsets, 12].map((o) => base + o);
    setFocus({
      midis,
      labels: names,
      caption: `${T.noteName(scale.tonic)} ${scale.mode}: ${names.join(' ')}`,
      hidden: false,
    });
  } else {
    const ch = chords[row];
    setFocus({
      midis: ch.semis.map((s) => base + ch.offsetFromTonic + s),
      labels: ch.notes.map(T.noteName),
      caption: `${ch.roman} in ${T.noteName(scale.tonic)} ${scale.mode}: ${ch.name}`,
      hidden: hide,
    });
  }
}

for (const id of ['#key-tonic', '#key-mode']) {
  $(id).addEventListener('change', () => {
    state.keyRevealed = false;
    state.activeKeyRow = null;
    renderKey();
  });
}
$('#key-play').addEventListener('click', () => {
  state.activeKeyRow = null;
  renderKey();
  const { scale, base } = currentKey();
  synth.play([...scale.offsets, 12].map((o) => base + o), { stagger: 0.3, duration: 0.5 });
});
$('#key-reveal').addEventListener('click', () => { state.keyRevealed = true; renderKey(); });

// ---- Live input ------------------------------------------------------------

let lastPlayed = []; // the most recent set of simultaneously held notes, kept after release
function press(m) {
  held.add(m);
  lastPlayed = [...held].sort((a, b) => a - b);
  kb.setDown(m, true);
  renderLive();
  notifyStage();
}
function release(m) { held.delete(m); kb.setDown(m, false); renderLive(); notifyStage(); }

function renderLive() {
  const notes = [...held].sort((a, b) => a - b);
  if (!notes.length) {
    $('#live-out').innerHTML = '<span class="live-idle">Play something (MIDI, A–\' keys, or click)</span>';
    return;
  }
  const bass = notes[0];
  const chips = notes.map((m) => `
    <span class="chip" title="${m === bass ? 'bass' : T.describeInterval(m - bass)}">
      ${spellMidi(m)}<small class="num">${m === bass ? 'bass' : `+${m - bass}`}</small></span>`).join('');
  const chords = T.detectChords(notes);
  const name = notes.length >= 3
    ? (chords.length ? chords.map((c) => c.name).join(' / ') : '?')
    : notes.length === 2 ? T.describeInterval(notes[1] - notes[0]) : '';
  $('#live-out').innerHTML = `${chips}<span class="live-name">${name}</span>`;
}

// Scenes on the stage see the held notes too.
function notifyStage() {
  const notes = [...held].sort((a, b) => a - b);
  stage?.setHeld(notes);
  composer?.setHeld(notes);
  flashcards?.setHeld(notes);
}

initMidi({
  onNoteOn: (m, v) => { if ($('#monitor').checked) synth.noteOn(m, v); press(m); },
  onNoteOff: (m) => { synth.noteOff(m); release(m); },
  onControl: (cc, value, ch) => mapping?.handleCC(cc, value, ch),
  onTransport: (rt) => mapping?.handleTransport(rt),
  onStatus: (s) => {
    const el = $('#midi-status');
    el.textContent = s.replace(/\s*\(.*\)\s*$/, ''); // keep the pill short; full text on hover
    el.title = s;
    el.dataset.state = /denied|not supported|unsupported|unavailable|error|failed/i.test(s) ? 'err'
      : /connecting|no (midi )?(inputs|devices)|none/i.test(s) ? 'idle' : 'ok';
  },
});

const qwerty = initQwerty({
  onNoteOn: (m, v) => { synth.noteOn(m, v); press(m); },
  onNoteOff: (m) => { synth.noteOff(m); release(m); },
  onStatus: (s) => { const el = $('#qwerty-status'); el.textContent = s; el.dataset.state = 'on'; },
});

// ---- Chat ------------------------------------------------------------------

function snapshot() {
  const notes = held.size ? [...held].sort((a, b) => a - b) : lastPlayed;
  const c = currentChord();
  return {
    held: [...held].sort((a, b) => a - b).map(spellMidi),
    lastPlayed: lastPlayed.map(spellMidi),
    detected: T.detectChords(notes).map((d) => d.name),
    chordBuilder: c.name,
    key: `${T.prettyName($('#key-tonic').value)} ${$('#key-mode').value}`,
    answersHidden: thinkLock.on,
  };
}

const chatApi = { synth, setFocus, snapshot, setThinkLock, setKeyContext, clearLastPlayed: () => { lastPlayed = []; }, openStage: (spec) => {
  if (spec?.scene === 'composer') openComposer(spec);
  else if (spec?.scene === 'flashcards') openFlashcards(spec);
  else stage.open(spec);
} };

// ---- Stage -----------------------------------------------------------------

const stageOptions = {
  synth,
  setFocus,
  press,
  release,
  renderText,
  renderBlock: (b) => renderBlock(b, chatApi),
  onSetKey: (spec) => setKeyContext(spec),
  onKey: (kind, d) => {
    if (kind === 'down' && ACTION_KEYS[d.code]) { if (!d.repeat && !d.mod) activeStage()?.sendAction(ACTION_KEYS[d.code]); return; }
    qwerty.inject(kind, d);
  },
  onAttach: (a, o) => chat?.attach(a, o),
  onReport: (text) => fetch('/api/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ author: 'lab', text }),
  }),
};
var stage = initStage($('#stage'), { ...stageOptions, onOpen: () => showTab('stage') });

// The Composer tab: its own stage, always holding the composer scene. Opened on first visit with your saved
// piece, or by a chat `stage` block for the composer (a starting piece from Claude).
var composer = initStage($('#composer'), { ...stageOptions, onOpen: () => showTab('composer') });
let composerOpen = false;
function openComposer(spec) {
  composerOpen = true;
  if (spec) localStorage.setItem('composer.last', JSON.stringify(spec));
  else { try { spec = JSON.parse(localStorage.getItem('composer.last')); } catch { spec = null; } }
  composer.open({ ...(spec ?? {}), scene: 'composer' }, { remember: false });
}
// The Flashcards tab: its own stage, always holding the flashcards scene. "Scales & keys" (the built-in
// course, no params) is always there; a chat `stage` block for `flashcards` adds a set from Claude to the
// picker and opens it. Each set keeps its own progress (scene state is saved per params).
var flashcards = initStage($('#flashcards'), { ...stageOptions, onOpen: () => showTab('flashcards') });
let flashcardsOpen = false;
const FC_SETS = 'flashcards.sets';
const FC_CURRENT = 'flashcards.current';
const fcSets = () => { try { return JSON.parse(localStorage.getItem(FC_SETS)) || []; } catch { return []; } };
function renderFcPicker(current) {
  const sel = $('#fc-set');
  sel.replaceChildren(new Option('Scales & keys (course)', ''),
    ...fcSets().map((set, i) => new Option(`${set.title || 'Set from Claude'}`, String(i))));
  sel.value = current;
}
function openFlashcards(spec) {
  flashcardsOpen = true;
  let current = localStorage.getItem(FC_CURRENT) ?? '';
  const params = spec?.params;
  if (params && Object.keys(params).length) {
    const key = JSON.stringify(params);
    const sets = fcSets().filter((s) => JSON.stringify(s.params) !== key);
    sets.unshift({ title: params.title || spec.title || 'Set from Claude', params });
    localStorage.setItem(FC_SETS, JSON.stringify(sets.slice(0, 12)));
    current = '0';
  } else if (spec) current = '';
  const set = current === '' ? null : fcSets()[Number(current)];
  if (!set) current = '';
  localStorage.setItem(FC_CURRENT, current);
  renderFcPicker(current);
  flashcards.open({ scene: 'flashcards', ...(set ? { params: set.params } : {}) }, { remember: false });
}
$('#fc-set').addEventListener('change', (e) => {
  localStorage.setItem(FC_CURRENT, e.target.value);
  openFlashcards();
});
// whichever stage is in view gets the action keys
const activeStage = () => (activeTab === 'composer' ? composer : activeTab === 'flashcards' ? flashcards
  : activeTab === 'stage' ? stage : null);

// ---- Glossary tab: glossary/glossary.md in the repo (git-ignored), kept by Claude ----
let glossaryText = '';
async function loadGlossary() {
  try {
    const r = await fetch('/api/glossary', { cache: 'no-store' });
    glossaryText = r.ok ? (await r.json()).text : '';
  } catch { glossaryText = ''; }
  renderGlossary();
}
function renderGlossary() {
  const q = $('#glossary-filter').value.trim().toLowerCase();
  let text = glossaryText || '_No glossary yet. Claude adds terms as they come up in lessons._';
  if (q) {
    // keep headings, and the list items that mention the filter
    text = text.split('\n').filter((l) => /^#/.test(l) || (/^\s*[-*] /.test(l) && l.toLowerCase().includes(q))).join('\n');
  }
  $('#glossary').innerHTML = renderText(text);
}
$('#glossary-filter').addEventListener('input', renderGlossary);

var chat = initChat($('#chat'), chatApi);
chat.onAttachEnd(() => [stage, composer, flashcards].forEach((st) => st?.attachDone?.()));

// ---- Controls: MIDI CC map + laptop shortcuts -> stage actions ----------------

var mapping = initMapping({
  button: $('#map-toggle'),
  panel: $('#map-panel'),
  onAction: (a) => activeStage()?.sendAction(a),
});
window.addEventListener('keydown', (e) => {
  const action = ACTION_KEYS[e.code];
  if (!action || e.repeat || e.metaKey || e.ctrlKey || e.altKey || !activeStage()) return;
  const t = e.target;
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement
      || (t instanceof HTMLInputElement && t.type !== 'checkbox')) return;
  e.preventDefault();
  activeStage().sendAction(action);
});

// ---- Init ------------------------------------------------------------------

var activeTab = 'chord';
function renderActive() {
  if (activeTab === 'chord') renderChord();
  else if (activeTab === 'key') renderKey();
  // the stage's scene drives highlights itself
}

function showTab(tab) {
  const changed = tab !== activeTab;
  activeTab = tab;
  document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  for (const t of ['stage', 'chord', 'key', 'composer', 'flashcards', 'glossary']) $(`#tab-${t}`).hidden = t !== tab;
  if (tab === 'composer' && !composerOpen) openComposer();
  if (tab === 'flashcards' && !flashcardsOpen) openFlashcards();
  if (tab === 'glossary' && changed) loadGlossary();
  if (changed) renderActive(); // the visible tool tab owns the keyboard highlights
}
document.querySelectorAll('.tabs [data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => showTab(btn.dataset.tab));
});

const setChatVisible = (visible) => {
  $('#layout').classList.toggle('chat-hidden', !visible);
  $('#chat-toggle').textContent = visible ? 'Hide chat' : 'Show chat';
  localStorage.setItem('chatVisible', visible ? '1' : '0');
};
$('#chat-toggle').addEventListener('click', () => setChatVisible($('#layout').classList.contains('chat-hidden')));
setChatVisible(localStorage.getItem('chatVisible') !== '0');


renderKey();
renderChord();
renderActive();
renderLive();
// Flashcards live in their own tab now: don't also reopen them on the Stage (both would save the same progress).
try { if (JSON.parse(localStorage.getItem('stage.last'))?.scene === 'flashcards') localStorage.removeItem('stage.last'); } catch { /* none */ }
stage.restore(); // back to whatever was on stage (or ?scene=name)
