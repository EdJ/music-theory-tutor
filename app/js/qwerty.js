// Computer-keyboard MIDI, Ableton Live layout.
// Home row = white keys (A=C ... '=F), top row = black keys (W=C#, E=D#, T=F#, Y=G#, U=A#, O=C#, P=D#).
// Z/X = octave down/up, C/V = velocity down/up. Uses e.code, so it follows physical key positions.
const NOTE_KEYS = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7,
  KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15,
  Semicolon: 16, Quote: 17,
};
const VELOCITIES = [20, 40, 60, 80, 100, 127];

export function initQwerty({ onNoteOn, onNoteOff, onStatus }) {
  let base = 60; // middle C
  let velIdx = 4; // 100
  const down = new Map(); // code -> midi (so octave changes mid-hold release the right note)

  const status = () => onStatus(
    `Keys: A=${'C' + (Math.floor(base / 12) - 1)} · Z/X octave · C/V vel ${VELOCITIES[velIdx]}`,
  );

  const typing = (e) => {
    const t = e.target;
    return t instanceof HTMLInputElement && t.type !== 'checkbox'
      || t instanceof HTMLTextAreaElement || t?.isContentEditable;
  };

  const keydown = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e)) return;
    if (e.code in NOTE_KEYS) {
      e.preventDefault();
      if (e.repeat || down.has(e.code)) return;
      const midi = base + NOTE_KEYS[e.code];
      down.set(e.code, midi);
      onNoteOn(midi, VELOCITIES[velIdx] / 127);
      return;
    }
    if (e.repeat) return;
    if (e.code === 'KeyZ') base = Math.max(24, base - 12);
    else if (e.code === 'KeyX') base = Math.min(96, base + 12);
    else if (e.code === 'KeyC') velIdx = Math.max(0, velIdx - 1);
    else if (e.code === 'KeyV') velIdx = Math.min(VELOCITIES.length - 1, velIdx + 1);
    else return;
    e.preventDefault();
    status();
  };

  const release = (code) => {
    const midi = down.get(code);
    if (midi == null) return;
    down.delete(code);
    onNoteOff(midi);
  };
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', (e) => release(e.code));
  // Losing focus (cmd-tab etc.) would otherwise leave notes stuck on.
  window.addEventListener('blur', () => [...down.keys()].forEach(release));

  status();

  // Key events forwarded from a stage scene (its iframe has focus, so window listeners miss them).
  return {
    inject(kind, { code, repeat = false, mod = false }) {
      if (typeof code !== 'string') return;
      if (kind === 'up') release(code);
      else keydown({ code, repeat: !!repeat, metaKey: !!mod, target: null, preventDefault() {} });
    },
  };
}
