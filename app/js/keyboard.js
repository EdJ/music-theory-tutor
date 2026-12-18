// SVG piano keyboard: highlights (with spelled labels), pressed keys, pointer input.
// With { fit: true } it fills its container's width (as many keys as fit) and slides to follow
// notes that are played or highlighted outside the visible range.
const SVGNS = 'http://www.w3.org/2000/svg';
const W = 30, H = 150, BW = 18, BH = 92;
const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
const A0 = 21, C8 = 108;            // full piano range
const KEY_PX = 23;                   // target on-screen width of a white key in fit mode
const whiteAtOrAbove = (m) => (isBlack(m) ? m + 1 : m);
function whitesBetween(lo, hi) { let n = 0; for (let m = lo; m <= hi; m++) if (!isBlack(m)) n++; return n; }
function addWhites(start, n) { let m = start, k = 1; while (k < n && m < C8) { m++; if (!isBlack(m)) k++; } return m; }

const el = (tag, attrs = {}) => {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

export class Keyboard {
  constructor(container, { low = 48, high = 84, fit = false, onDown = () => {}, onUp = () => {} } = {}) {
    this.low = low;
    this.high = high;
    this.fit = fit;
    this.container = container;
    this.hl = new Map();       // current highlights, re-applied after a re-render
    this.keyCtx = null;        // pitch class -> { label, tonic }: the key under discussion, marked in every octave
    this.down = new Set();     // currently pressed keys
    this.onDown = onDown;
    this.onUp = onUp;
    this.keys = new Map();
    this.active = null;
    if (fit) {
      this.center = 62; // keep roughly middle C in the middle until something moves the window
      this._fitWidth();
      new ResizeObserver(() => this._fitWidth()).observe(container);
    } else {
      this.render(container);
    }
    window.addEventListener('pointerup', () => this._up());
    window.addEventListener('pointercancel', () => this._up());
  }

  render(container) {
    let whites = 0;
    const layout = [];
    for (let m = this.low; m <= this.high; m++) {
      if (isBlack(m)) layout.push({ m, x: whites * W - BW / 2, black: true });
      else layout.push({ m, x: whites++ * W, black: false });
    }
    const svg = el('svg', { viewBox: `0 0 ${whites * W} ${H}`, class: `kb${this.fit ? ' kb-fit' : ''}` });
    if (this.fit) svg.setAttribute('preserveAspectRatio', 'none');
    this.keys = new Map();
    const draw = (k) => {
      const g = el('g', { class: `key ${k.black ? 'black' : 'white'}`, 'data-midi': k.m });
      g.appendChild(el('rect', {
        x: k.x, y: 0, width: k.black ? BW : W, height: k.black ? BH : H, rx: 3,
      }));
      const label = el('text', {
        x: k.x + (k.black ? BW : W) / 2, y: (k.black ? BH : H) - 10, 'text-anchor': 'middle',
      });
      g.appendChild(label);
      if (k.m % 12 === 0 && !k.black) {
        const c = el('text', { x: k.x + W / 2, y: H - 30, 'text-anchor': 'middle', class: 'octave' });
        c.textContent = `C${Math.floor(k.m / 12) - 1}`;
        g.appendChild(c);
      }
      g.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this._up();
        this.active = k.m;
        this.onDown(k.m);
      });
      svg.appendChild(g);
      this.keys.set(k.m, { g, label });
    };
    layout.filter((k) => !k.black).forEach(draw);
    layout.filter((k) => k.black).forEach(draw);
    container.replaceChildren(svg);
    this._apply();
  }

  // ---- fit mode: size the range to the container, and slide to follow notes ----
  _fitWidth() {
    const width = this.container.clientWidth;
    if (!width) return;
    const n = Math.max(15, Math.min(52, Math.floor(width / KEY_PX)));
    if (n === this.nWhites) return;
    this.nWhites = n;
    this._placeAround(this.center);
  }
  // choose low/high so `mid` sits in the middle, starting on a white key and clamped to A0..C8
  _placeAround(mid) {
    const n = this.nWhites;
    let low = whiteAtOrAbove(Math.max(A0, mid - Math.round((n * 12) / 7 / 2)));
    let high = addWhites(low, n);
    if (high >= C8) { high = C8; low = C8; let k = 1; while (k < n && low > A0) { low--; if (!isBlack(low)) k++; } }
    this.low = low; this.high = high;
    this.center = Math.round((low + high) / 2);
    this.render(this.container);
  }
  // slide (only if needed) so every midi in `midis` is visible, keeping a little margin
  follow(midis) {
    if (!this.fit || !midis.length) return;
    const lo = Math.min(...midis), hi = Math.max(...midis);
    if (lo >= this.low && hi <= this.high) return;
    const span = whitesBetween(lo, hi);
    let mid = Math.round((lo + hi) / 2);
    if (span + 4 <= this.nWhites) {
      // prefer a window that starts on C, if that still shows everything with a margin
      const half = Math.round((this.nWhites * 12) / 7 / 2);
      const cStart = Math.floor((mid - half) / 12) * 12 + 12;
      if (cStart <= lo - 2 && addWhites(cStart, this.nWhites) >= hi + 2) mid = cStart + half;
    }
    this._placeAround(mid);
  }
  _apply() {
    for (const [m, { g, label }] of this.keys) {
      const h = this.hl.get(m);
      const kc = this.keyCtx?.get(((m % 12) + 12) % 12);
      g.classList.toggle('hl', !!h);
      g.classList.toggle('root', !!h?.root);
      g.classList.toggle('down', this.down.has(m));
      g.classList.toggle('inkey', !!kc);
      g.classList.toggle('tonic', !!kc?.tonic);
      label.textContent = h?.label ?? kc?.label ?? '';
      label.classList.toggle('kc', !h && !!kc);
    }
  }

  _up() {
    if (this.active == null) return;
    const m = this.active;
    this.active = null;
    this.onUp(m);
  }

  // The key under discussion (map: pitch class -> { label, tonic }), or null to clear. Sits beneath highlights.
  setKeyContext(map = null) {
    this.keyCtx = map;
    this._apply();
  }

  // map: midi -> { label, root }
  setHighlights(map = new Map()) {
    this.hl = map;
    this.follow([...map.keys()]);
    this._apply();
  }

  setDown(midi, on) {
    if (on) this.down.add(midi); else this.down.delete(midi);
    if (on) this.follow([midi]);
    this.keys.get(midi)?.g.classList.toggle('down', on);
  }
}
