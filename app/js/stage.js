// The Stage: a big area in the main window for interactive scenes and written lessons.
//
// open({ scene: "circle-of-fifths", params: {...}, title? })   -> loads scenes/<scene>.html in a
//                                                                  sandboxed iframe (scripts only)
// open({ title?, text?, blocks? })                              -> renders a written lesson
// Either form can carry temp: true -> a one-off display for a single question: it shows a
// "Temporary" badge with a Close button, saves no scene state, and closing it (or reloading
// after it has been closed) brings back the last non-temporary stage.
//
// Scenes talk to the app through postMessage (see scenes/lab.js); messages from anything other
// than the current scene frame are ignored.
import * as T from './theory.js';

const SCENE_RE = /^[a-z0-9-]+$/;
const OWN_TAB = new Set(['flashcards']); // scenes with a tab of their own stay out of the Stage picker
const LAST_KEY = 'stage.last';
const BASE_KEY = 'stage.base'; // last non-temporary stage, to return to when a temporary one closes
const MAX_STATE = 200_000;

// Small stable hash so each (scene, params) pair gets its own saved state.
function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
const stateKey = (scene, params) => `sceneState:${scene}:${hash(JSON.stringify(params ?? {}))}`;
const load = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };

export function initStage(root, { synth, setFocus, press, release, renderBlock, renderText, onOpen, onKey, onReport, onAttach, onSetKey }) {
  root.innerHTML = `
    <div class="stage-bar">
      <select class="stage-picker" aria-label="Scene"><option value="">Open a scene…</option></select>
      <span class="stage-title"></span>
      <span class="stage-temp" hidden><span class="stage-temp-pill">Temporary</span><button type="button" class="stage-temp-close" title="Close and go back to the previous stage">✕ Close</button></span>
      <button type="button" class="stage-expand" title="Make the stage fill the window (Esc to go back)">⤢ Expand</button>
    </div>
    <div class="stage-body"><p class="hint">Nothing on stage yet. Pick a scene, or I'll send one from chat.</p></div>`;
  const body = root.querySelector('.stage-body');
  const picker = root.querySelector('.stage-picker');
  const titleEl = root.querySelector('.stage-title');
  const tempEl = root.querySelector('.stage-temp');
  const emptyHint = body.innerHTML;
  // ⤢ Expand: the stage fills the window (over the chat and keyboard) while working on something big.
  const expandBtn = root.querySelector('.stage-expand');
  const setBig = (on) => {
    root.classList.toggle('big', on);
    expandBtn.textContent = on ? '⤡ Restore' : '⤢ Expand';
    expandBtn.title = on ? 'Back to the normal layout (Esc)' : 'Make the stage fill the window (Esc to go back)';
    localStorage.setItem('stage.big', on ? '1' : '');
  };
  expandBtn.addEventListener('click', () => setBig(!root.classList.contains('big')));
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && root.classList.contains('big')) setBig(false); });
  if (localStorage.getItem('stage.big') && root.id === 'stage') setBig(true);
  let frame = null;
  let frameKey = null; // localStorage key for the open scene's saved state
  let currentScene = ''; // picker selection, kept separately because the options load asynchronously
  let held = [];

  const pitches = (list) => (Array.isArray(list) ? list : []).slice(0, 32).map((p) => T.parsePitch(p));

  window.addEventListener('message', (e) => {
    if (!frame || e.source !== frame.contentWindow || !e.data || e.data.lab !== true) return;
    const d = e.data;
    try {
      switch (d.type) {
        case 'ready':
          frame.contentWindow.postMessage({ lab: true, type: 'notes', held }, '*');
          frame.contentWindow.postMessage({ lab: true, type: 'sound', mode: synth.sound }, '*');
          break;
        case 'play': {
          const ps = pitches(d.notes);
          synth.play(ps.map((p) => p.midi), d.arp ? { stagger: 0.3, duration: 0.9 } : {});
          break;
        }
        case 'highlight': {
          const ps = pitches(d.notes);
          setFocus({ midis: ps.map((p) => p.midi), labels: ps.map((p) => p.name), caption: String(d.caption ?? '') });
          break;
        }
        case 'noteOn':
          if (Number.isInteger(d.midi) && d.midi >= 0 && d.midi < 128) { synth.noteOn(d.midi); press(d.midi); }
          break;
        case 'noteOff':
          if (Number.isInteger(d.midi)) { synth.noteOff(d.midi); release(d.midi); }
          break;
        case 'report':
          if (typeof d.text === 'string' && d.text.trim()) onReport?.(d.text.slice(0, 4000));
          break;
        case 'attach': { // something for the learner's next chat message
          if (typeof d.text !== 'string' || !d.text.trim()) break;
          const st = d.stage && typeof d.stage === 'object' && SCENE_RE.test(String(d.stage.scene ?? ''))
            ? { scene: d.stage.scene, params: d.stage.params ?? {} } : null;
          onAttach?.({ title: String(d.title || 'Attachment').slice(0, 120), text: d.text.slice(0, 4000), stage: st }, { update: !!d.update });
          break;
        }
        case 'saveState': {
          const json = JSON.stringify(d.state ?? null);
          if (frameKey && json.length <= MAX_STATE) localStorage.setItem(frameKey, json);
          break;
        }
        case 'key':
          if (d.kind === 'down' && d.code === 'Escape' && root.classList.contains('big')) { setBig(false); break; }
          onKey?.(d.kind, d);
          break;
        case 'setKey': // mark a key on the main keyboard (tonic "Bb", mode "major"|"minor"), or clear with no tonic
          onSetKey?.(d.tonic ? { tonic: String(d.tonic), mode: d.mode === 'minor' ? 'minor' : 'major' } : null);
          break;
        default:
      }
    } catch (err) {
      console.warn('Stage message rejected:', err.message);
    }
  });

  function open(spec = {}, { remember = true } = {}) {
    frame = null;
    frameKey = null;
    const temp = spec.temp === true;
    if (remember) {
      try {
        localStorage.setItem(LAST_KEY, JSON.stringify(spec));
        if (!temp) localStorage.setItem(BASE_KEY, JSON.stringify(spec));
      } catch { /* quota: skip */ }
    }
    tempEl.hidden = !temp;
    if (spec.scene) {
      if (!SCENE_RE.test(spec.scene)) throw new Error(`bad scene name "${spec.scene}"`);
      frame = document.createElement('iframe');
      frame.className = 'stage-frame';
      frame.setAttribute('sandbox', 'allow-scripts');
      frameKey = temp ? null : stateKey(spec.scene, spec.params); // temporary scenes keep no state
      const saved = frameKey ? load(frameKey) : null;
      const params = { ...(spec.params ?? {}), ...(saved != null ? { __state: saved } : {}) };
      frame.src = `scenes/${spec.scene}.html#${encodeURIComponent(JSON.stringify(params))}`;
      body.replaceChildren(frame);
      currentScene = spec.scene;
      picker.value = spec.scene;
      titleEl.textContent = spec.title ?? '';
    } else {
      const doc = document.createElement('div');
      doc.className = 'stage-doc';
      if (spec.title) {
        const h = document.createElement('h2');
        h.textContent = spec.title;
        doc.append(h);
      }
      if (spec.text) {
        const t = document.createElement('div');
        t.className = 'msg-text';
        t.innerHTML = renderText(spec.text);
        doc.append(t);
      }
      (spec.blocks ?? []).forEach((b) => doc.append(renderBlock(b)));
      body.replaceChildren(doc);
      currentScene = '';
      picker.value = '';
      titleEl.textContent = '';
    }
    onOpen?.();
  }

  async function loadScenes() {
    try {
      const { scenes } = await (await fetch('/api/scenes', { cache: 'no-store' })).json();
      picker.replaceChildren(new Option('Open a scene…', ''), ...scenes
        .filter((s) => !OWN_TAB.has(s.name)).map((s) => new Option(s.title, s.name)));
      picker.value = currentScene;
    } catch { /* server without the API: picker stays empty */ }
  }
  // Close a temporary display: back to the last non-temporary stage, or the empty stage.
  tempEl.querySelector('button').addEventListener('click', () => {
    const base = load(BASE_KEY);
    if (base && (base.scene || base.text || base.blocks)) { open(base); return; }
    frame = null; frameKey = null; tempEl.hidden = true;
    try { localStorage.removeItem(LAST_KEY); } catch { /* none */ }
    body.innerHTML = emptyHint; currentScene = ''; picker.value = ''; titleEl.textContent = '';
  });
  picker.addEventListener('focus', loadScenes); // pick up scenes Claude adds later
  picker.addEventListener('change', () => { if (picker.value) open({ scene: picker.value }); });
  loadScenes();

  // Reopen what was on stage last time (or ?scene=<name> from the URL).
  function restore() {
    const fromUrl = new URLSearchParams(location.search).get('scene');
    if (fromUrl && SCENE_RE.test(fromUrl)) {
      const last = load(LAST_KEY);
      open(last?.scene === fromUrl ? last : { scene: fromUrl });
      return true;
    }
    const last = load(LAST_KEY);
    if (last && (last.scene || last.text || last.blocks)) { open(last, { remember: false }); return true; }
    return false;
  }

  return {
    open,
    restore,
    sendAction(action) {
      frame?.contentWindow?.postMessage({ lab: true, type: 'action', action }, '*');
    },
    attachDone() {
      frame?.contentWindow?.postMessage({ lab: true, type: 'attachDone' }, '*');
    },
    setSound(mode) {
      frame?.contentWindow?.postMessage({ lab: true, type: 'sound', mode }, '*');
    },
    setHeld(midis) {
      held = midis;
      frame?.contentWindow?.postMessage({ lab: true, type: 'notes', held }, '*');
    },
  };
}
