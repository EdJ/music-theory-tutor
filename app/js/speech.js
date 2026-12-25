// Lightweight text-to-speech via the browser's Web Speech API (no dependencies; macOS system voices).
// Turns chat markdown + music notation into something that reads aloud naturally.

const PREF_LANGS = ['en-GB', 'en-IE', 'en-AU', 'en-US', 'en'];
let voice = null;

function pickVoice() {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  for (const lang of PREF_LANGS) {
    const local = voices.filter((v) => v.lang.startsWith(lang));
    // prefer the higher-quality system voices when present
    const v = local.find((x) => /Daniel|Serena|Kate|Oliver|Arthur|Martha/i.test(x.name)) || local[0];
    if (v) return v;
  }
  return voices[0] ?? null;
}
if (window.speechSynthesis) {
  voice = pickVoice();
  speechSynthesis.onvoiceschanged = () => { voice = pickVoice(); };
}

const SUFFIXES = [
  [/maj7/g, ' major seven'], [/m\(maj7\)/g, ' minor major seven'], [/ø7/g, ' half-diminished seven'],
  [/°7/g, ' diminished seven'], [/°/g, ' diminished'], [/\bm7\b/g, ' minor seven'],
];

// Markdown/notation -> speakable text.
export function speakable(text) {
  let s = String(text)
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*+/g, '')             // emphasis markers are never spoken
    .replace(/(^|\s)_([^_]+)_(?=\s|$|[.,!?])/g, '$1$2')
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '') // table separator rows
    .replace(/^\s*\|(.*)\|\s*$/gm, (m, r) => r.split('|').map((c) => c.trim()).join(', ') + '.') // table rows read as phrases
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  // chord / note names: "C♯7", "E♭maj7", "Bø7", "Am7", "B♭"
  s = s.replace(/\b([A-G])(𝄫|𝄪|♭|♯|#|b(?=\b|\d|m|maj|°|ø))?((?:maj7|m\(maj7\)|ø7|°7|°|m7|m|7|\+)?)(?![a-z])/g, (all, letter, acc = '', q = '') => {
    if (!acc && !q) return all; // plain capital letters stay as they are (e.g. "A" as a word)
    const accWord = { '♭': ' flat', b: ' flat', '♯': ' sharp', '#': ' sharp', '𝄫': ' double flat', '𝄪': ' double sharp' }[acc] ?? '';
    let qual = q;
    for (const [re, word] of SUFFIXES) qual = qual.replace(re, word);
    qual = qual.replace(/^m$/, ' minor').replace(/^7$/, ' seven').replace(/^\+$/, ' augmented');
    return `${letter}${accWord}${qual}`;
  });
  return s
    .replace(/\bV7\b/g, 'five seven')
    .replace(/→/g, ' to ')
    .replace(/\b(\d+)\/(\d+)\b/g, '$1 $2')      // 3/4 -> "3 4"
    .replace(/[✓✗×▶■◧·•]/g, ' ')
    .replace(/[{}[\]|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const ttsAvailable = () => true; // Kokoro via the server, else the browser voice

// ---- playback: Kokoro (local neural TTS via /api/tts), falling back to the browser voice ----
const VOICE_KEY = 'tts.voice';
export const kokoroVoice = () => localStorage.getItem(VOICE_KEY) || 'af_heart';
export const setKokoroVoice = (v) => localStorage.setItem(VOICE_KEY, v);
let kokoroDown = false; // set when the worker isn't running; retried after a minute
let session = 0;        // bumps on every speak/stop so stale fetches and audio are dropped
let audioEl = null;

// Chunking is planned against a timing model of the Kokoro worker, measured on this machine:
//   rendering n characters takes about GEN_FIXED + GEN_PER_CHAR·n seconds, and the audio lasts PLAY_PER_CHAR·n.
// The fixed cost per request means short chunks fall behind and long ones get ahead (break-even ≈ 130 chars).
// So: cut the text into sentences (a very long one at clause breaks; code blocks are skipped), then keep
// merging the neighbouring pair that most reduces the total wait (time to first sound + every stall between
// chunks), until no merge helps. A short message comes out as one chunk, and a long one opens with a short
// chunk followed by larger ones that keep the worker ahead.
const GEN_FIXED = 2.9, GEN_PER_CHAR = 0.037, PLAY_PER_CHAR = 0.058, BREATH = 0.22;
const MAX_CHUNK = 350; // longer inputs risk the model's token limit and flatten the intonation
const SENTENCE = /[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g;
const CLAUSE = /[^,;:—]+[,;:—]+\s*|[^,;:—]+$/g;

function waitCost(lengths) {
  let ready = 0, playEnd = null, wait = 0;
  for (const n of lengths) {
    ready += GEN_FIXED + GEN_PER_CHAR * n;   // the worker renders the chunks back to back
    const due = playEnd === null ? 0 : playEnd + BREATH;
    const start = Math.max(ready, due);
    wait += start - due;                       // first chunk: time to first sound; later: the stall
    playEnd = start + PLAY_PER_CHAR * n;
  }
  return wait;
}

export function chunks(raw) {
  const pieces = [];
  String(raw)
    .replace(/```[\s\S]*?```/g, '\n\n')                    // drop code blocks
    .split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s)/)              // paragraphs and list items
    .map((p) => speakable(p))
    .filter((p) => /[A-Za-z0-9]/.test(p))
    .forEach((p) => {
      for (const sentence of p.match(SENTENCE) || [p]) {
        const parts = sentence.length > MAX_CHUNK ? (sentence.match(CLAUSE) || [sentence]) : [sentence];
        pieces.push(...parts.map((x) => x.trim()).filter(Boolean));
      }
    });
  let list = pieces;
  for (;;) {
    const lengths = list.map((c) => c.length);
    // Take the best merge that doesn't add waiting: fewer, longer chunks also read more naturally.
    const now = waitCost(lengths);
    let best = Infinity, at = -1;
    for (let i = 0; i + 1 < list.length; i++) {
      const merged = lengths[i] + 1 + lengths[i + 1];
      if (merged > MAX_CHUNK) continue;
      const cost = waitCost([...lengths.slice(0, i), merged, ...lengths.slice(i + 2)]);
      if (cost <= now + 0.01 && cost < best) { best = cost; at = i; }
    }
    if (at < 0) return list;
    list = [...list.slice(0, at), `${list[at]} ${list[at + 1]}`, ...list.slice(at + 2)];
  }
}
async function fetchWav(text, my) {
  const r = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice: kokoroVoice(), speed: 1.0 }),
  });
  if (my !== session) return null;
  if (!r.ok) throw new Error(`tts ${r.status}`);
  const blob = await r.blob();
  // 16-bit mono WAV at 24 kHz with a 44-byte header: the duration follows from the size.
  return { url: URL.createObjectURL(blob), dur: Math.max(0, blob.size - 44) / (2 * 24000) };
}
function playUrl(url, my) {
  return new Promise((resolve) => {
    if (my !== session) { resolve(); return; }
    audioEl = new Audio(url);
    audioEl.onended = audioEl.onerror = () => { URL.revokeObjectURL(url); resolve(); };
    audioEl.play().catch(() => resolve());
  });
}

// Buffering: rendering runs at roughly real time, so starting the moment the first chunk arrives leaves gaps
// later on. Instead, hold the start until the chunks still rendering should be ready before their turn comes,
// judged with the timing model plus a safety margin, then play straight through. Waiting once at the start is
// better than stalling between sentences. The check repeats as chunks arrive, with real durations as they're known.
const SAFETY = 1.2;
function readyToStart(list, done) {
  let playAt = 0;    // seconds from now until each chunk's turn, if playback started now
  let renderAt = 0;  // seconds from now until each chunk is rendered (the worker goes in order)
  for (let i = 0; i < list.length; i++) {
    const n = list[i].length;
    if (!done[i]) {
      renderAt += (GEN_FIXED + GEN_PER_CHAR * n) * SAFETY;
      if (renderAt > playAt) return false;
    }
    playAt += (done[i] ? done[i].dur : PLAY_PER_CHAR * n) + BREATH;
  }
  return true;
}
async function speakKokoro(text, my) {
  const list = chunks(text);
  if (!list.length) return;
  // Request every chunk now: the worker renders them in order without idling between plays.
  const done = list.map(() => null);
  let arrived = () => {};
  const pending = list.map((c, i) => fetchWav(c, my).then((w) => { done[i] = w; arrived(); return w; }));
  pending.forEach((p) => p.catch(() => {})); // a failure surfaces when that chunk is awaited
  await pending[0];
  while (my === session && !readyToStart(list, done)) {
    await new Promise((r) => { arrived = r; setTimeout(r, 500); });
  }
  for (let i = 0; i < list.length; i++) {
    const w = await pending[i];
    if (my !== session || !w) return;
    await playUrl(w.url, my);
    if (i + 1 < list.length) await new Promise((r) => setTimeout(r, BREATH * 1000)); // breath between chunks
  }
}

// Ask Kokoro to render the FIRST chunk of a message ahead of time (results are cached), so 🔊 starts
// without waiting; the rest is rendered while it plays. Rendering whole messages kept the CPU busy after
// every reply. Requests queue behind each other in the worker; nothing is played.
let prefetchChain = Promise.resolve();
export function prefetch(text) {
  if (kokoroDown) return;
  const list = chunks(text).slice(0, 1);
  for (const c of list) {
    prefetchChain = prefetchChain.then(() => fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: c, voice: kokoroVoice(), speed: 1.0 }),
    }).then((r) => { if (r.status === 503) kokoroDown = true; }).catch(() => {}));
  }
}

function speakBrowser(text, onEnd) {
  if (!window.speechSynthesis) { onEnd?.(); return; }
  const u = new SpeechSynthesisUtterance(text);
  if (voice) u.voice = voice;
  u.rate = 1.03;
  u.onend = u.onerror = () => onEnd?.();
  speechSynthesis.speak(u);
}

export function speak(text, { onEnd } = {}) {
  stop();
  const my = session;
  const words = speakable(String(text).replace(/```[\s\S]*?```/g, ' '));
  const done = () => { if (my === session) onEnd?.(); };
  if (kokoroDown) { speakBrowser(words, done); return; }
  speakKokoro(text, my).then(done, (err) => {
    if (my !== session) return;
    console.warn('Kokoro unavailable, using the browser voice:', err.message);
    kokoroDown = true;
    setTimeout(() => { kokoroDown = false; }, 60_000);
    speakBrowser(words, done);
  });
}
export function stop() {
  session += 1;
  if (audioEl) { audioEl.pause(); audioEl = null; }
  window.speechSynthesis?.cancel();
}
export const speaking = () => !!(audioEl && !audioEl.paused) || !!window.speechSynthesis?.speaking;
