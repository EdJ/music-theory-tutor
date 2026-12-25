// Chat with Claude + rich "blocks" (the diagram hook).
//
// Message: { id, author: "you"|"claude", ts, text, blocks?: [...], context?: {...} }
// Text supports a small markdown subset: **bold**, *italic*, `code`, ``` fences, # headings, "- " lists, "1. " lists,
// | tables | (header row, then a |---| row), and "> " quotes.
//
// Block types (pitches are spelled with octave, e.g. "C#4", "Eb3", "E#4"; C4 = middle C):
//   { type: "keyboard", notes: [...], title?, caption?, root?: bool }   mini keyboard + play buttons
//   { type: "sequence", steps: [{ notes, label?, caption? }], title?, tempo?: sec, motion?: bool }
//                                                                        playable progression; motion
//                                                                        shows per-voice movement
//   { type: "play", notes: [...], label?, arp?: bool }                   a single play button
//   { type: "reveal", label?, text }                                     hidden hint / answer
//   { type: "svg", svg: "<svg…>", height? }                              custom diagram (sandboxed)
//   { type: "html", html: "…", height? }                                 custom HTML (sandboxed, no JS)
//   { type: "stage", scene?, params?, title?, text?, blocks?, temp? }   open on the Stage (auto when live; temp = one-off)
//   { type: "think", tools?: ["chord","key"], off?: bool }              hide answers in the tools until the
//                                                                        learner replies (off: lift it now)
import { Keyboard } from './keyboard.js';
import * as T from './theory.js';
import { speak, stop, ttsAvailable, prefetch } from './speech.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*((?:[^*]|\*(?!\*))+?)\*\*/g, '<strong>$1</strong>') // bold may contain *italics*
  .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![\w*])/g, '$1<em>$2</em>');

// Line-based, so a list may directly follow a paragraph line without a blank line.
export function renderText(text = '') {
  const out = [];
  let para = [];
  let list = null; // { tag: 'ul'|'ol', items: [] }
  let fence = null; // lines inside a ``` block
  let table = null; // rows of cells
  let quote = null; // lines of a "> " block
  const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  const flushTable = () => {
    if (!table) return;
    const sep = table.length > 1 && table[1].every((c) => /^:?-+:?$/.test(c));
    const head = sep ? table[0] : null, body = sep ? table.slice(2) : table;
    out.push(`<div class="md-table"><table>${head ? `<thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>` : ''}<tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    table = null;
  };
  const flushQuote = () => { if (quote) out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`); quote = null; };
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (const line of text.trim().split('\n')) {
    if (/^\s*```/.test(line)) {
      if (fence) { out.push(`<pre class="md-pre">${esc(fence.join('\n'))}</pre>`); fence = null; }
      else { flushPara(); flushList(); fence = []; }
      continue;
    }
    if (fence) { fence.push(line); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) { flushPara(); flushList(); flushQuote(); (table ||= []).push(cells(line)); continue; }
    flushTable();
    const q = /^\s*>\s?(.*)$/.exec(line);
    if (q) { flushPara(); flushList(); (quote ||= []).push(q[1]); continue; }
    flushQuote();
    const h = /^(#{1,3}) (.*)$/.exec(line);
    const li = /^\s*(?:([-*])|\d+\.) (.*)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      flushList();
    } else if (h) {
      flushPara();
      flushList();
      out.push(`<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`);
    } else if (li) {
      flushPara();
      const tag = li[1] ? 'ul' : 'ol';
      if (list?.tag !== tag) { flushList(); list = { tag, items: [] }; }
      list.items.push(li[2]);
    } else {
      flushList();
      para.push(line);
    }
  }
  if (fence) out.push(`<pre class="md-pre">${esc(fence.join('\n'))}</pre>`);
  flushTable();
  flushQuote();
  flushPara();
  flushList();
  return out.join('');
}

const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};
const button = (label, onClick) => {
  const b = el('button', null, esc(label));
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};
const pitches = (list) => (list ?? []).map(T.parsePitch);
const focusOf = (ps, caption) => ({ midis: ps.map((p) => p.midi), labels: ps.map((p) => p.name), caption });

function miniKeyboard(host, ps, api, root = true) {
  const midis = ps.map((p) => p.midi);
  const low = Math.floor(Math.min(...midis) / 12) * 12;
  const high = Math.max(low + 24, Math.ceil((Math.max(...midis) + 1) / 12) * 12);
  const kb = new Keyboard(host, {
    low, high, onDown: (m) => api.synth.noteOn(m), onUp: (m) => api.synth.noteOff(m),
  });
  kb.setHighlights(new Map(ps.map((p, i) => [p.midi, { label: p.name, root: root && i === 0 }])));
  return kb;
}

function sandboxed(markup, height = 260) {
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', '');
  f.className = 'sandbox';
  f.style.height = `${height}px`;
  f.srcdoc = `<!DOCTYPE html><style>body{margin:0;font:14px system-ui,sans-serif;display:flex;
    justify-content:center;align-items:center;min-height:100vh}svg{max-width:100%;height:auto}</style>${markup}`;
  return f;
}

const BLOCKS = {
  key(b) {
    // Applied in add(); here just a quiet note in the message.
    const name = b.off ? 'Keyboard: key marking off' : `Keyboard: showing ${String(b.tonic).replace(/b$/, '♭').replace(/#$/, '♯')} ${b.mode === 'minor' ? 'minor' : 'major'}`;
    return el('div', 'block-note hint', esc(name));
  },
  keyboard(b, api) {
    const ps = pitches(b.notes);
    const div = el('div', 'block');
    if (b.title) div.append(el('div', 'block-title', inline(b.title)));
    const host = el('div', 'mini');
    div.append(host);
    miniKeyboard(host, ps, api, b.root !== false);
    const row = el('div', 'controls');
    row.append(
      button('Play', () => api.synth.play(ps.map((p) => p.midi))),
      button('Arpeggio', () => api.synth.play(ps.map((p) => p.midi), { stagger: 0.35, duration: 1 })),
      button('Show on main keyboard', () => api.setFocus(focusOf(ps, b.caption ?? b.title ?? ''))),
    );
    div.append(row);
    if (b.caption) div.append(el('div', 'caption', inline(b.caption)));
    return div;
  },

  sequence(b, api) {
    const steps = (b.steps ?? []).map((s) => ({ ...s, ps: pitches(s.notes) }));
    const tempo = b.tempo ?? 1.1;
    const div = el('div', 'block');
    if (b.title) div.append(el('div', 'block-title', inline(b.title)));
    const strip = el('div', 'seq');
    const cards = [];
    const playStep = (i) => {
      const s = steps[i];
      cards.forEach((c, j) => c.classList.toggle('active', j === i));
      api.setFocus(focusOf(s.ps, s.caption ?? s.label ?? ''));
      api.synth.play(s.ps.map((p) => p.midi), { duration: tempo * 0.9 });
    };
    steps.forEach((s, i) => {
      if (i > 0 && b.motion !== false) {
        const prev = steps[i - 1].ps;
        if (prev.length === s.ps.length) {
          const moves = prev.map((p, k) => {
            const d = s.ps[k].midi - p.midi;
            return `${p.name}→${s.ps[k].name} <span class="num">${d > 0 ? '+' : ''}${d}</span>`;
          }).reverse(); // top voice first
          strip.append(el('div', 'motion', moves.join('<br>')));
        } else {
          strip.append(el('div', 'motion', '→'));
        }
      }
      const card = el('div', 'seq-card', `
        <div class="seq-label">${inline(s.label ?? '')}</div>
        <div class="seq-notes">${s.ps.map((p) => esc(p.name)).reverse().join('<br>')}</div>`);
      card.addEventListener('click', () => playStep(i));
      cards.push(card);
      strip.append(card);
    });
    div.append(strip);
    const row = el('div', 'controls');
    row.append(button('Play sequence', () => {
      steps.forEach((_, i) => setTimeout(() => playStep(i), i * tempo * 1000));
      setTimeout(() => cards.forEach((c) => c.classList.remove('active')), steps.length * tempo * 1000);
    }));
    div.append(row);
    if (b.caption) div.append(el('div', 'caption', inline(b.caption)));
    return div;
  },

  play(b, api) {
    const ps = pitches(b.notes);
    const div = el('div', 'block inline-block');
    div.append(button(b.label ?? `▶ ${ps.map((p) => p.name).join(' ')}`, () => {
      api.setFocus(focusOf(ps, b.label ?? ''));
      api.synth.play(ps.map((p) => p.midi), b.arp ? { stagger: 0.35, duration: 1 } : {});
    }));
    return div;
  },

  // Something a scene attached to the learner's message (e.g. a voicing): title, text, optional stage spec.
  attachment(b, api) {
    const div = el('div', 'block attachment');
    div.append(el('span', 'attachment-title', `📎 ${inline(b.title ?? 'Attachment')}`));
    div.append(el('div', 'msg-text', renderText(String(b.text ?? ''))));
    if (b.stage?.scene) div.append(button('Open on stage', () => api.openStage({ type: 'stage', ...b.stage })));
    return div;
  },

  reveal(b) {
    const div = el('div', 'block');
    const body = el('div', 'reveal-body', renderText(b.text));
    body.hidden = true;
    const btn = button(b.label ?? 'Show hint', () => { body.hidden = false; btn.remove(); });
    div.append(btn, body);
    return div;
  },

  svg(b) {
    const div = el('div', 'block');
    div.append(sandboxed(b.svg, b.height));
    return div;
  },

  // Opens a scene or a written lesson on the Stage. Auto-opens when it arrives live.
  stage(b, api) {
    const div = el('div', 'block stage-card');
    const label = b.title ?? (b.scene ? `Scene: ${b.scene}` : 'Lesson');
    div.append(el('span', 'stage-card-title', `◧ ${b.temp ? 'Temporary: ' : ''}${inline(label)}`));
    div.append(button('Open on stage', () => api.openStage(b)));
    return div;
  },

  // Think first: hides answers in the Chord builder / Key explorer until the learner replies.
  think(b) {
    return el('div', 'block think-note', b.off ? '🔓 Answers unlocked in the tools.'
      : '🔒 Answers are hidden in the tools until you reply.');
  },

  html(b) {
    const div = el('div', 'block');
    div.append(sandboxed(b.html, b.height));
    return div;
  },
};

export function renderBlock(b, api) {
  try {
    const fn = BLOCKS[b?.type];
    if (!fn) throw new Error(`unknown block type "${b?.type}"`);
    return fn(b, api);
  } catch (err) {
    return el('div', 'block block-error', esc(`Block error: ${err.message}`));
  }
}

function describeContext(c) {
  const parts = [];
  if (c.held?.length) parts.push(`holding ${c.held.join(' ')}`);
  else if (c.lastPlayed?.length) parts.push(`last played ${c.lastPlayed.join(' ')}`);
  if (c.detected?.length) parts.push(`(${c.detected.join(' / ')})`);
  if (c.chordBuilder) parts.push(`· builder: ${c.chordBuilder}`);
  if (c.key) parts.push(`· key: ${c.key}`);
  return parts.join(' ');
}

export function initChat(root, api) {
  root.innerHTML = `
    <div class="chat-log"></div>
    <form class="chat-form">
      <div class="note-pad" title="Quick note entry: click to insert at the cursor">
        ${['C', 'D', 'E', 'F', 'G', 'A', 'B'].map((n) => `<button type="button" data-ins="${n}">${n}</button>`).join('')}
        <span class="sep"></span>
        ${[['♯', 'sharp'], ['♭', 'flat'], ['♮', 'natural'], ['𝄪', 'double sharp'], ['𝄫', 'double flat']]
          .map(([c, t]) => `<button type="button" class="acc" data-ins="${c}" title="${t}">${c}</button>`).join('')}
        <span class="sep"></span>
        ${[['→', 'arrow'], ['°', 'diminished'], ['ø', 'half-diminished']]
          .map(([c, t]) => `<button type="button" class="acc" data-ins="${c}" title="${t}">${c}</button>`).join('')}
      </div>
      <div class="pending-attach" hidden></div>
      <textarea rows="2" placeholder="Message Claude…  (Enter to send, Shift+Enter for a new line)"></textarea>
      <div class="chat-actions">
        <label><input type="checkbox" class="attach" checked> include what I'm playing / viewing</label>
        <label class="tts-opt" title="Read Claude's new messages aloud as they arrive"><input type="checkbox" class="autoread"> read replies aloud</label>
        <span class="chat-status hint"></span>
        <button type="submit">Send</button>
      </div>
    </form>`;
  const log = root.querySelector('.chat-log');
  const form = root.querySelector('form');
  const input = root.querySelector('textarea');
  const status = (s) => { root.querySelector('.chat-status').textContent = s; };

  // A pending attachment from a scene: shown as a chip above the box, sent with the next message.
  let pending = null;
  let onAttachEnd = null; // tells the scene its attachment was sent or removed
  const chip = root.querySelector('.pending-attach');
  const setPending = (a, { update = false } = {}) => {
    if (update && !pending) return; // a late refresh after the attachment was sent/removed
    if (pending && !a) onAttachEnd?.();
    pending = a;
    chip.hidden = !a;
    chip.replaceChildren();
    if (!a) return;
    chip.append(el('span', '', `📎 ${esc(a.title)}`), el('span', 'hint', ' goes with your next message'));
    const x = button('✕', () => setPending(null));
    x.title = 'Remove the attachment';
    chip.append(x);
    if (!update) input.focus();
  };

  // Note pad: insert at the cursor without taking focus from the message box.
  const pad = root.querySelector('.note-pad');
  pad.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  pad.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-ins]');
    if (!b) return;
    input.focus();
    input.setRangeText(b.dataset.ins, input.selectionStart, input.selectionEnd, 'end');
  });
  let last = 0;
  let unseen = 0;
  let loaded = false; // false while the first poll replays history

  // ---- conversation status: presence pill + a status bubble pinned to the end of the log ----
  const bubble = el('div', 'typing');
  bubble.hidden = true;
  log.append(bubble);
  const presence = document.getElementById('presence');
  let st = { state: 'idle', listening: false };
  let sinceLocal = Date.now();
  const fmt = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const dots = '<span class="dots"><span></span><span></span><span></span></span>';
  const renderStatus = () => {
    if (presence) {
      presence.classList.toggle('on', !!st.listening);
      presence.textContent = st.listening ? 'listening' : 'not connected';
      presence.title = st.listening
        ? 'Claude Code is watching this chat'
        : 'Claude Code is not watching this chat right now: messages will wait until it is';
    }
    const timer = `<span class="timer">${fmt(Date.now() - sinceLocal)}</span>`;
    bubble.className = 'typing';
    bubble.hidden = st.state === 'idle';
    if (st.state === 'sent') {
      bubble.innerHTML = st.listening ? `Sent, waiting for Claude ${dots}` : 'Sent. Claude isn\'t connected, so it will be read later.';
    } else if (st.state === 'seen') {
      bubble.innerHTML = `Claude has seen your message ${dots}${timer}`;
    } else if (st.state === 'thinking') {
      bubble.classList.add('thinking');
      bubble.innerHTML = `Claude is working${st.note ? `: ${inline(st.note)}` : ''} ${dots}${timer}`;
    }
  };
  const setStatus = (s) => {
    if (!s) return;
    const wasHidden = bubble.hidden;
    st = s;
    sinceLocal = Date.now() - (s.now - s.since) * 1000;
    renderStatus();
    if (wasHidden && !bubble.hidden) log.scrollTop = log.scrollHeight;
  };
  setInterval(renderStatus, 1000);
  const baseTitle = document.title;

  // ---- text-to-speech ----
  const autoread = root.querySelector('.autoread');
  if (!ttsAvailable()) root.querySelector('.tts-opt').hidden = true;
  autoread.checked = localStorage.getItem('tts.auto') === '1';
  autoread.addEventListener('change', () => {
    localStorage.setItem('tts.auto', autoread.checked ? '1' : '0');
    if (!autoread.checked) stop();
  });
  let speakingBtn = null;
  const say = (text, btn) => {
    if (speakingBtn) speakingBtn.classList.remove('on');
    if (speakingBtn === btn) { stop(); speakingBtn = null; return; } // second click stops
    speakingBtn = btn;
    btn?.classList.add('on');
    speak(text, { onEnd: () => { btn?.classList.remove('on'); if (speakingBtn === btn) speakingBtn = null; } });
  };

  const add = (m) => {
    if (m.id <= last) return; // overlapping polls can return the same message twice
    last = m.id;
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    const msg = el('div', `msg ${m.author}`);
    const time = new Date(m.ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const who = { claude: 'Claude', you: 'You', lab: 'Lab · exercise result' }[m.author] ?? m.author;
    const head = el('div', 'msg-head', `${esc(who)} <span>${time}</span>`);
    let speakBtn = null;
    if (m.author === 'claude' && m.text && ttsAvailable()) {
      speakBtn = button('🔊', () => say(m.text, speakBtn));
      speakBtn.className = 'speak';
      speakBtn.title = 'Read aloud (click again to stop)';
      head.append(speakBtn);
    }
    msg.append(head);
    if (m.text) msg.append(el('div', 'msg-text', renderText(m.text)));
    (m.blocks ?? []).forEach((b) => msg.append(renderBlock(b, api)));
    // Live (not history): send the latest stage block straight to the stage.
    const stageBlock = loaded && m.author === 'claude' && (m.blocks ?? []).filter((b) => b?.type === 'stage').pop();
    if (stageBlock) {
      try { api.openStage(stageBlock); } catch (err) { console.warn(err); }
    }
    // Think-first lock: derived from the log, so it survives reloads. A `think` block turns it on (or off),
    // and any reply from the learner lifts it.
    const keyBlock = m.author === 'claude' && (m.blocks ?? []).filter((b) => b?.type === 'key').pop();
    if (keyBlock) api.setKeyContext?.(keyBlock.off ? null : keyBlock);
    const think = m.author === 'claude' && (m.blocks ?? []).filter((b) => b?.type === 'think').pop();
    if (think) api.setThinkLock?.(!think.off, think);
    else if (m.author === 'you') api.setThinkLock?.(false);
    if (m.context) msg.append(el('div', 'msg-context', esc(describeContext(m.context))));
    log.insertBefore(msg, bubble);
    if (nearBottom || m.author === 'you') log.scrollTop = log.scrollHeight;
    if (loaded && m.author === 'claude' && m.text) {
      if (autoread.checked) say(m.text, speakBtn);
      else prefetch(m.text);
    }
    if (m.author === 'claude' && document.hidden) {
      unseen += 1;
      document.title = `(${unseen}) ${baseTitle}`;
    }
  };

  const poll = async () => {
    try {
      const r = await fetch(`/api/messages?since=${last}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      const data = await r.json();
      data.messages.forEach(add);
      setStatus(data.status);
      loaded = true;
      status('');
    } catch {
      status('Chat offline: start the app with `python3 server.py`');
    }
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text && !pending) return;
    const body = { author: 'you', text };
    if (pending) body.blocks = [{ type: 'attachment', ...pending }];
    if (root.querySelector('.attach').checked) body.context = api.snapshot();
    try {
      const r = await fetch('/api/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(r.status);
      input.value = '';
      setPending(null);
      api.clearLastPlayed?.(); // each message reports only what was played since the previous one
      poll();
    } catch {
      status('Send failed: is server.py running?');
    }
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { unseen = 0; document.title = baseTitle; }
  });

  poll();
  setInterval(poll, 1500);
  return { attach: (a, o) => setPending(a, o), onAttachEnd: (fn) => { onAttachEnd = fn; } };
}
