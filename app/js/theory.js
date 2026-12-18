// Theory engine: spelling-aware notes, intervals, chords, scales, detection.
// Notes are {letter, acc} where acc is -2..2 (bb, b, natural, #, x).

export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ACC_IN = { bb: -2, b: -1, '': 0, '#': 1, x: 2 };
const ACC_OUT = { '-2': '𝄫', '-1': '♭', '0': '', '1': '♯', '2': '𝄪' };

// Default spelling when we only know a pitch class (e.g. live MIDI input).
export const DEFAULT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export const mod = (n, m) => ((n % m) + m) % m;

export function parseNote(name) {
  const m = /^([A-G])(bb|b|#|x|)$/.exec(name);
  if (!m) throw new Error(`Cannot parse note "${name}"`);
  return { letter: m[1], acc: ACC_IN[m[2]] };
}

export const pcOf = ({ letter, acc }) => mod(LETTER_PC[letter] + acc, 12);
export const noteName = ({ letter, acc }) => letter + ACC_OUT[acc];
export const prettyName = (ascii) => noteName(parseNote(ascii));

// Interval = how many letter steps + how many semitones. Spelling falls out of this.
export const INTERVALS = {
  P1: { steps: 0, semis: 0, label: 'root' },
  m3: { steps: 2, semis: 3, label: 'minor 3rd' },
  M3: { steps: 2, semis: 4, label: 'major 3rd' },
  d5: { steps: 4, semis: 6, label: 'diminished 5th' },
  P5: { steps: 4, semis: 7, label: 'perfect 5th' },
  A5: { steps: 4, semis: 8, label: 'augmented 5th' },
  d7: { steps: 6, semis: 9, label: 'diminished 7th' },
  m7: { steps: 6, semis: 10, label: 'minor 7th' },
  M7: { steps: 6, semis: 11, label: 'major 7th' },
};

export const CHORDS = [
  { id: 'maj', symbol: '', name: 'major triad', ivs: ['P1', 'M3', 'P5'] },
  { id: 'min', symbol: 'm', name: 'minor triad', ivs: ['P1', 'm3', 'P5'] },
  { id: 'dim', symbol: '°', name: 'diminished triad', ivs: ['P1', 'm3', 'd5'] },
  { id: 'aug', symbol: '+', name: 'augmented triad', ivs: ['P1', 'M3', 'A5'] },
  { id: 'maj7', symbol: 'maj7', name: 'major 7th', ivs: ['P1', 'M3', 'P5', 'M7'] },
  { id: '7', symbol: '7', name: 'dominant 7th', ivs: ['P1', 'M3', 'P5', 'm7'] },
  { id: 'm7', symbol: 'm7', name: 'minor 7th', ivs: ['P1', 'm3', 'P5', 'm7'] },
  { id: 'mMaj7', symbol: 'm(maj7)', name: 'minor-major 7th', ivs: ['P1', 'm3', 'P5', 'M7'] },
  { id: 'hdim7', symbol: 'ø7', name: 'half-diminished 7th', ivs: ['P1', 'm3', 'd5', 'm7'] },
  { id: 'dim7', symbol: '°7', name: 'diminished 7th', ivs: ['P1', 'm3', 'd5', 'd7'] },
];
export const chordById = (id) => CHORDS.find((c) => c.id === id);

export function transpose(note, ivName) {
  const iv = INTERVALS[ivName];
  const letter = LETTERS[(LETTERS.indexOf(note.letter) + iv.steps) % 7];
  let acc = mod(pcOf(note) + iv.semis - LETTER_PC[letter], 12);
  if (acc > 6) acc -= 12;
  return { letter, acc };
}

export function buildChord(root, chordId) {
  const r = typeof root === 'string' ? parseNote(root) : root;
  const chord = chordById(chordId);
  const notes = chord.ivs.map((iv) => ({
    note: transpose(r, iv),
    iv,
    semis: INTERVALS[iv].semis,
    label: INTERVALS[iv].label,
  }));
  return { root: r, chord, notes, name: noteName(r) + chord.symbol };
}

// ---- Scales ---------------------------------------------------------------

export const SCALE_STEPS = {
  major: [2, 2, 1, 2, 2, 2, 1],
  minor: [2, 1, 2, 2, 1, 2, 2],
};

export function buildScale(tonicName, mode = 'major') {
  const tonic = parseNote(tonicName);
  const steps = SCALE_STEPS[mode];
  const li = LETTERS.indexOf(tonic.letter);
  const offsets = [0];
  const notes = [tonic];
  for (let i = 1; i < 7; i++) {
    offsets.push(offsets[i - 1] + steps[i - 1]);
    const letter = LETTERS[(li + i) % 7];
    let acc = mod(pcOf(tonic) + offsets[i] - LETTER_PC[letter], 12);
    if (acc > 6) acc -= 12;
    notes.push({ letter, acc });
  }
  return { tonic, mode, notes, steps, offsets };
}

const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const ROMAN_SUFFIX = { maj7: 'maj7', 7: '7', m7: '7', mMaj7: '(maj7)', hdim7: 'ø7', dim7: '°7' };

export function diatonicSevenths(scale) {
  const off = (j) => scale.offsets[j % 7] + 12 * Math.floor(j / 7);
  return scale.notes.map((root, i) => {
    const degs = [i, i + 2, i + 4, i + 6];
    const semis = degs.map((d) => off(d) - off(i));
    const notes = degs.map((d) => scale.notes[d % 7]);
    const chord = CHORDS.find(
      (c) => c.ivs.length === 4 && c.ivs.every((iv, k) => INTERVALS[iv].semis === semis[k]),
    );
    const minorish = semis[1] === 3;
    const roman = chord
      ? (minorish ? NUMERALS[i].toLowerCase() : NUMERALS[i]) + ROMAN_SUFFIX[chord.id]
      : NUMERALS[i] + '?';
    return {
      degree: i + 1,
      numeral: NUMERALS[i],
      roman,
      chord,
      name: chord ? noteName(root) + chord.symbol : '?',
      notes,
      offsetFromTonic: off(i),
      semis,
    };
  });
}

// ---- Live input analysis --------------------------------------------------

const SIMPLE_INTERVALS = [
  'unison', 'minor 2nd', 'major 2nd', 'minor 3rd', 'major 3rd', 'perfect 4th',
  'tritone', 'perfect 5th', 'minor 6th', 'major 6th', 'minor 7th', 'major 7th',
];

export function describeInterval(semis) {
  const octaves = Math.floor(semis / 12);
  const rem = semis % 12;
  if (rem === 0 && octaves > 0) return octaves === 1 ? 'octave' : `${octaves} octaves`;
  return SIMPLE_INTERVALS[rem] + (octaves ? ` (+${octaves} oct)` : '');
}

export function detectChords(midis) {
  const sorted = [...midis].sort((a, b) => a - b);
  const pcs = [...new Set(sorted.map((m) => mod(m, 12)))];
  if (pcs.length < 3) return [];
  const bassPc = mod(sorted[0], 12);
  const out = [];
  for (const rootPc of pcs) {
    for (const ch of CHORDS) {
      const set = new Set(ch.ivs.map((iv) => mod(rootPc + INTERVALS[iv].semis, 12)));
      if (set.size !== pcs.length || !pcs.every((p) => set.has(p))) continue;
      const built = buildChord(DEFAULT_NAMES[rootPc], ch.id);
      const bass = built.notes.find((n) => pcOf(n.note) === bassPc);
      out.push({
        name: built.name + (rootPc === bassPc ? '' : '/' + noteName(bass.note)),
        rootPosition: rootPc === bassPc,
        built,
      });
    }
  }
  // Symmetric chords (°7, +) match from several roots; if the bass works as a root, use only that.
  const rootIds = new Set(out.filter((c) => c.rootPosition).map((c) => c.built.chord.id));
  return out
    .filter((c) => c.rootPosition || !rootIds.has(c.built.chord.id))
    .sort((a, b) => b.rootPosition - a.rootPosition);
}

// "C#4", "Eb3", "E#4", "Bbb2" -> { note, octave, midi, name }. Spelling is preserved for labels;
// octave follows scientific pitch (C4 = middle C = MIDI 60), so B#3 sounds as C4.
export function parsePitch(str) {
  const m = /^([A-G])(bb|b|#|x|)(-?\d)$/.exec(String(str).trim());
  if (!m) throw new Error(`Cannot parse pitch "${str}" (expected e.g. C#4, Eb3)`);
  const note = { letter: m[1], acc: ACC_IN[m[2]] };
  const octave = Number(m[3]);
  return { note, octave, midi: (octave + 1) * 12 + LETTER_PC[note.letter] + note.acc, name: noteName(note) };
}

export const midiToFreq =(m) => 440 * Math.pow(2, (m - 69) / 12);
export const midiName = (m) => prettyName(DEFAULT_NAMES[mod(m, 12)]) + (Math.floor(m / 12) - 1);
