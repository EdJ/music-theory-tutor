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

// Chunk by paragraph (blank lines, list items), working on the raw markdown so the structure survives.
// Code blocks (ASCII diagrams, skill maps) are skipped. A long paragraph is split at sentence ends, and if
// the first paragraph is long, its first sentence goes alone so playback starts quickly.
const MAX_CHUNK = 450;
function splitSentences(p) {
  const parts = p.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [p];
  const out = [];
  for (const s of parts) {
    const last = out[out.length - 1];
    if (last && last.length + s.length <= MAX_CHUNK) out[out.length - 1] = last + s;
    else out.push(s);
  }
  return out;
}
export function chunks(raw) {
  const paras = String(raw)
    .replace(/```[\s\S]*?```/g, '\n\n')                    // drop code blocks
    .split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s)/)              // paragraphs and list items
    .map((p) => speakable(p))
    .filter((p) => /[A-Za-z0-9]/.test(p));
  const out = [];
  paras.forEach((p, i) => {
    let pieces = p.length > MAX_CHUNK ? splitSentences(p) : [p];
    if (i === 0 && pieces[0].length > 160) {
      const [first, ...rest] = pieces[0].match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [pieces[0]];
      pieces = [first, rest.join(''), ...pieces.slice(1)];
    }
    out.push(...pieces);
  });
  return out.map((c) => c.trim()).filter(Boolean);
}
async function fetchWav(text, my) {
  const r = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice: kokoroVoice(), speed: 1.0 }),
  });
  if (my !== session) return null;
  if (!r.ok) throw new Error(`tts ${r.status}`);
  return URL.createObjectURL(await r.blob());
}
function playUrl(url, my) {
  return new Promise((resolve) => {
    if (my !== session) { resolve(); return; }
    audioEl = new Audio(url);
    audioEl.onended = audioEl.onerror = () => { URL.revokeObjectURL(url); resolve(); };
    audioEl.play().catch(() => resolve());
  });
}
async function speakKokoro(text, my) {
  const list = chunks(text);
  if (!list.length) return;
  let next = fetchWav(list[0], my);
  for (let i = 0; i < list.length; i++) {
    const url = await next;
    if (my !== session || !url) return;
    next = i + 1 < list.length ? fetchWav(list[i + 1], my) : null; // generate ahead while this plays
    await playUrl(url, my);
    if (i + 1 < list.length) await new Promise((r) => setTimeout(r, 220)); // breath between chunks
  }
}

// Ask Kokoro to render a message ahead of time (results are cached), so 🔊 plays without waiting.
// Requests queue behind each other in the worker; nothing is played.
let prefetchChain = Promise.resolve();
export function prefetch(text) {
  if (kokoroDown) return;
  const list = chunks(text);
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
