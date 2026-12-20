// Sampled piano: the Salamander Grand Piano (Alexander Holm, CC-BY 3.0), one recording every minor third,
// fetched once by tools/fetch-piano.sh and served from /samples/piano/. Each note plays the nearest
// recording, re-pitched by at most a semitone. If the samples aren't there, callers fall back to the synth.
// scenes/lab.js carries a copy of this for the scene frames (they can't import modules from the app).

const NAMES = { 0: 'C', 3: 'Ds', 6: 'Fs', 9: 'A' };
export const SAMPLE_MIDIS = [21, ...[1, 2, 3, 4, 5, 6, 7].flatMap((o) => [0, 3, 6, 9].map((k) => 12 * (o + 1) + k)), 108];
const fileOf = (m) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}.mp3`;

export class Piano {
  constructor(base = '/samples/piano/') {
    this.base = base;
    this.buffers = new Map(); // midi -> AudioBuffer
    this.loading = null;
  }

  // Start loading every sample (once). Resolves when done; notes before then use the synth.
  load(ctx) {
    if (!this.loading) {
      this.loading = (async () => {
        const queue = SAMPLE_MIDIS.slice();
        const worker = async () => {
          while (queue.length) {
            const m = queue.shift();
            try {
              const r = await fetch(this.base + fileOf(m));
              if (!r.ok) continue;
              this.buffers.set(m, await ctx.decodeAudioData(await r.arrayBuffer()));
            } catch { /* missing or undecodable: that range falls back to the synth */ }
          }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
      })();
    }
    return this.loading;
  }

  // The nearest loaded recording to `midi`, or null.
  nearest(midi) {
    let best = null;
    for (const m of this.buffers.keys()) if (best == null || Math.abs(m - midi) < Math.abs(best - midi)) best = m;
    return best != null && Math.abs(best - midi) <= 3 ? best : null;
  }

  // A sounding voice { gain, oscs } shaped like the synth's, so the same release code works.
  voice(ctx, dest, midi, start, velocity = 0.7) {
    const s = this.nearest(midi);
    if (s == null) return null;
    const src = ctx.createBufferSource();
    src.buffer = this.buffers.get(s);
    src.playbackRate.value = Math.pow(2, (midi - s) / 12);
    const v = Math.max(0.05, Math.min(1, velocity));
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.35 + 0.75 * v * v, start + 0.003);
    src.connect(gain).connect(dest);
    src.start(start);
    return { gain, oscs: [src] };
  }
}
