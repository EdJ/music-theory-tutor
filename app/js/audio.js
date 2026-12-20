// Small polyphonic Web Audio synth. Held notes (noteOn/noteOff) for live input,
// scheduled notes (play) for demos.
import { midiToFreq } from './theory.js';
import { Piano } from './piano.js';

// Output level, then a brick-wall-ish limiter so big chords can't clip.
export const MASTER_GAIN = 0.55;
export function makeLimiter(ctx) {
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -6;   // dBFS
  lim.knee.value = 3;
  lim.ratio.value = 20;
  lim.attack.value = 0.002;
  lim.release.value = 0.15;
  return lim;
}

export class Synth {
  constructor() {
    this.ctx = null;
    this.held = new Map();
    this.piano = new Piano();
    this.sound = localStorage.getItem('sound') === 'synth' ? 'synth' : 'piano'; // 'piano' (samples) or 'synth'
  }

  // Build the audio graph (a suspended context is allowed before any click) and start loading the samples.
  preload() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = MASTER_GAIN;
      this.master.connect(makeLimiter(this.ctx)).connect(this.ctx.destination);
    }
    if (this.sound === 'piano') this.piano.load(this.ctx);
  }

  setSound(mode) {
    this.sound = mode === 'synth' ? 'synth' : 'piano';
    localStorage.setItem('sound', this.sound);
    if (this.ctx && this.sound === 'piano') this.piano.load(this.ctx);
  }

  ensure() {
    this.preload();
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  // Dry "plain keys" voice: a triangle for the body plus a sawtooth through a low-pass filter for
  // brightness. The filter starts open and settles (brighter attack, rounder tail), and the level
  // decays gently while held, so it doesn't drone like an organ. No effects, no detune.
  _voice(midi, start, velocity) {
    const ctx = this.ctx;
    if (this.sound === 'piano') { // the sampled piano, once its recordings have loaded
      const pv = this.piano.voice(ctx, this.master, midi, start, velocity);
      if (pv) return pv;
    }
    const f = midiToFreq(midi);
    const v = Math.max(0.05, Math.min(1, velocity));
    const gain = ctx.createGain();
    const decay = Math.min(1.2, Math.max(0.35, 0.9 - (midi - 60) * 0.012)); // higher notes fade sooner
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.5 * v, start + 0.005);
    gain.gain.setTargetAtTime(0.16 * v, start + 0.005, decay);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.5;
    const open = Math.min(9000, f * 6 + 2200 * v);
    filter.frequency.setValueAtTime(open, start);
    filter.frequency.setTargetAtTime(Math.max(900, f * 2.5), start + 0.01, 0.35);

    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.value = f;
    const edge = ctx.createOscillator();
    edge.type = 'sawtooth';
    edge.frequency.value = f;
    const edgeGain = ctx.createGain();
    edgeGain.gain.value = 0.3;

    body.connect(gain);
    edge.connect(edgeGain).connect(filter).connect(gain);
    gain.connect(this.master);
    body.start(start);
    edge.start(start);
    return { gain, oscs: [body, edge] };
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
