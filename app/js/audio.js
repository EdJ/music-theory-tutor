// Small polyphonic Web Audio synth. Held notes (noteOn/noteOff) for live input,
// scheduled notes (play) for demos.
import { midiToFreq } from './theory.js';

export class Synth {
  constructor() {
    this.ctx = null;
    this.held = new Map();
  }

  ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.22;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  _voice(midi, start, velocity) {
    const ctx = this.ctx;
    const f = midiToFreq(midi);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.6 * velocity, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.25 * velocity, start + 0.5);
    const o1 = ctx.createOscillator();
    o1.type = 'triangle';
    o1.frequency.value = f;
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = f * 2;
    const g2 = ctx.createGain();
    g2.gain.value = 0.12;
    o1.connect(gain);
    o2.connect(g2).connect(gain);
    gain.connect(this.master);
    o1.start(start);
    o2.start(start);
    return { gain, oscs: [o1, o2] };
  }

  // live=true: release now from the current level; otherwise schedule a release at `at`.
  _release(v, at, rel = 0.2, live = false) {
    const g = v.gain.gain;
    // Freeze the envelope where it is at `at`, so a release that lands mid-decay
    // doesn't fight the remaining decay ramp.
    if (g.cancelAndHoldAtTime) {
      g.cancelAndHoldAtTime(at);
    } else if (live) {
      g.cancelScheduledValues(at);
      g.setValueAtTime(Math.max(g.value, 0.0001), at);
    }
    g.setTargetAtTime(0.0001, at, rel / 4);
    v.oscs.forEach((o) => o.stop(at + rel * 2));
  }

  noteOn(midi, velocity = 0.8) {
    this.ensure();
    this.noteOff(midi, 0.02);
    this.held.set(midi, this._voice(midi, this.ctx.currentTime, velocity));
  }

  noteOff(midi, rel) {
    const v = this.held.get(midi);
    if (!v) return;
    this.held.delete(midi);
    this._release(v, this.ctx.currentTime, rel, true);
  }

  // Play a list of MIDI notes together (stagger=0) or as an arpeggio.
  // Arpeggio notes are detached: each one stops just before the next begins
  // (ring=true lets them overlap and sustain to the end instead).
  play(midis, { duration = 1.4, stagger = 0, velocity = 0.7, ring = false, release = 0.12 } = {}) {
    this.ensure();
    const t0 = this.ctx.currentTime + 0.02;
    const last = t0 + (midis.length - 1) * stagger;
    midis.forEach((m, i) => {
      const start = t0 + i * stagger;
      const v = this._voice(m, start, velocity);
      const isLast = i === midis.length - 1;
      const end = !stagger || ring ? last + duration
        : isLast ? start + Math.min(duration, 0.6)
        : start + stagger * 0.85;
      this._release(v, end, release);
    });
  }
}
