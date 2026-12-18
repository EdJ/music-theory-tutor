// Web MIDI input. Works in Chrome/Edge/Firefox on localhost (secure context); not Safari.
const REALTIME = { 0xfa: 'start', 0xfb: 'continue', 0xfc: 'stop' }; // transport buttons (e.g. KeyStep play/stop)

export async function initMidi({ onNoteOn, onNoteOff, onControl, onTransport, onStatus }) {
  if (!navigator.requestMIDIAccess) {
    onStatus('MIDI: not supported in this browser (use Chrome or Edge)');
    return null;
  }
  try {
    const access = await navigator.requestMIDIAccess();
    const handle = (e) => {
      const [status, d1, d2] = e.data;
      if (REALTIME[status]) { onTransport?.(REALTIME[status]); return; }
      if (status >= 0xf8) return; // clock, active sensing etc.
      const cmd = status & 0xf0;
      if (cmd === 0x90 && d2 > 0) onNoteOn(d1, d2 / 127);
      else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) onNoteOff(d1);
      else if (cmd === 0xb0) onControl?.(d1, d2, (status & 0x0f) + 1);
    };
    const bind = () => {
      const names = [];
      for (const input of access.inputs.values()) {
        input.onmidimessage = handle;
        names.push(input.name);
      }
      onStatus(names.length ? `MIDI: ${names.join(', ')}` : 'MIDI: no device connected');
    };
    access.onstatechange = bind;
    bind();
    return access;
  } catch (err) {
    onStatus(`MIDI: access denied (${err.message})`);
    return null;
  }
}
