// SVG piano keyboard: highlights (with spelled labels), pressed keys, pointer input.
const SVGNS = 'http://www.w3.org/2000/svg';
const W = 30, H = 150, BW = 18, BH = 92;
const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);

const el = (tag, attrs = {}) => {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

export class Keyboard {
  constructor(container, { low = 48, high = 84, onDown = () => {}, onUp = () => {} } = {}) {
    this.low = low;
    this.high = high;
    this.onDown = onDown;
    this.onUp = onUp;
    this.keys = new Map();
    this.active = null;
    this.render(container);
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
    const svg = el('svg', { viewBox: `0 0 ${whites * W} ${H}`, class: 'kb' });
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
  }

  _up() {
    if (this.active == null) return;
    const m = this.active;
    this.active = null;
    this.onUp(m);
  }

  // map: midi -> { label, root }
  setHighlights(map = new Map()) {
    for (const [m, { g, label }] of this.keys) {
      const h = map.get(m);
      g.classList.toggle('hl', !!h);
      g.classList.toggle('root', !!h?.root);
      label.textContent = h?.label ?? '';
    }
  }

  setDown(midi, on) {
    this.keys.get(midi)?.g.classList.toggle('down', on);
  }
}
