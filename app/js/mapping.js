// MIDI CC -> action mapping with a "learn" mode, plus laptop shortcuts for the same actions.
// Actions are sent to the stage (scenes handle them via Lab.onAction).
export const ACTIONS = [
  ['next', 'Next / skip', 'Enter'],
  ['clear', 'Clear attempt', 'Esc'],
  ['undo', 'Undo last note', 'Backspace'],
  ['hear', 'Hear it', 'Space'],
];
export const ACTION_KEYS = { Enter: 'next', NumpadEnter: 'next', Escape: 'clear', Backspace: 'undo', Space: 'hear' };
const STORE = 'midiMap.v1';

export function initMapping({ button, panel, onAction }) {
  let map = {};
  try { map = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { map = {}; }
  let learning = null;
  let lastCC = null;
  const lastValue = new Map(); // "ch:cc" -> value, for rising-edge detection

  const save = () => localStorage.setItem(STORE, JSON.stringify(map));
  const label = (m) => (!m ? '—' : m.rt ? `Transport ${m.rt}` : `CC ${m.cc} · ch ${m.ch}`);
  const same = (a, b) => (a.rt || b.rt ? a.rt === b.rt : a.cc === b.cc && a.ch === b.ch);

  function render() {
    panel.innerHTML = `
      <div class="map-title">MIDI controls <button type="button" class="map-close" aria-label="Close">×</button></div>
      <table class="map-table">
        ${ACTIONS.map(([id, name, key]) => `
          <tr data-id="${id}">
            <td>${name}</td>
            <td class="map-cc ${learning === id ? 'learning' : ''}">${learning === id ? 'move a control…' : label(map[id])}</td>
            <td><button type="button" class="learn">${learning === id ? 'Cancel' : 'Learn'}</button></td>
            <td><button type="button" class="unmap" ${map[id] ? '' : 'disabled'}>Clear</button></td>
            <td class="map-key"><kbd>${key}</kbd></td>
          </tr>`).join('')}
      </table>
      <div class="map-foot">Last control received: <span class="num">${!lastCC ? 'none yet' : lastCC.rt ? `Transport ${lastCC.rt}` : `CC ${lastCC.cc} · ch ${lastCC.ch} = ${lastCC.value}`}</span></div>
      <div class="map-foot">CC buttons, pads, pedals and transport buttons (play/stop) all work. A CC fires when its value crosses the halfway point (64) going up.
        The laptop keys on the right work when the Stage tab is open.</div>`;
    panel.querySelector('.map-close').onclick = () => toggle(false);
    panel.querySelectorAll('tr[data-id]').forEach((tr) => {
      const id = tr.dataset.id;
      tr.querySelector('.learn').onclick = () => { learning = learning === id ? null : id; render(); };
      tr.querySelector('.unmap').onclick = () => { delete map[id]; save(); render(); };
    });
  }

  function toggle(open = panel.hidden) {
    panel.hidden = !open;
    if (!open) learning = null;
    button.classList.toggle('active', open);
    if (open) render();
  }
  button.addEventListener('click', () => toggle());

  function flash() {
    button.classList.add('flash');
    setTimeout(() => button.classList.remove('flash'), 180);
  }

  const api = {
    handleCC(cc, value, ch) {
      lastCC = { cc, value, ch };
      const key = `${ch}:${cc}`;
      const prev = lastValue.get(key) ?? 0;
      lastValue.set(key, value);
      if (value >= 64 && prev < 64) trigger({ cc, ch });
      else if (!panel.hidden) render();
    },
    handleTransport(rt) {
      lastCC = { rt };
      trigger({ rt });
    },
  };

  // A control was pressed: assign it while learning, otherwise fire its action(s).
  function trigger(ctl) {
    if (learning) {
      for (const a of Object.keys(map)) if (same(map[a], ctl)) delete map[a]; // one control, one action
      map[learning] = ctl;
      learning = null;
      save();
      render();
      return;
    }
    if (!panel.hidden) render();
    for (const [action, m] of Object.entries(map)) {
      if (same(m, ctl)) { flash(); onAction(action); }
    }
  }
  return api;
}
