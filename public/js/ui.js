import { join } from './engine.js';

export const $ = (s, root = document) => root.querySelector(s);

export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.filter((k) => k != null));
  return n;
}

export function meterFace(value) {
  const s = String(value);
  return el('div', { class: 'meter' },
    el('div', { class: 'meter-face', role: 'img', 'aria-label': `${value} percent still translated` },
      el('span', { class: 'off', 'aria-hidden': 'true' }, '888'),
      el('span', { class: 'on', 'aria-hidden': 'true' }, s)),
    el('p', { class: 'meter-label' }, '% of words still translated'));
}

// Draws a line. The word and its other half swap places as it is learnt.
export function drawLine(rendered, { native = false, onword, before } = {}) {
  const out = [];
  let text = '';
  for (const p of rendered.parts) {
    const glue = join([text || 'x', p.t]).slice((text || 'x').length).startsWith(' ') && text ? ' ' : '';
    text = join([text, p.t]);
    if (glue) out.push(glue);
    if (!p.word) {
      // Punctuation stays on the same line as the word before it.
      const mark = p.t.match(/^[,.!?;:।]+/)?.[0];
      const prev = out.at(-1);
      if (mark && prev instanceof Element) {
        out[out.length - 1] = el('span', { class: 'hold' }, prev, mark);
        if (p.t.length > mark.length) out.push(p.t.slice(mark.length));
      } else out.push(p.t);
      continue;
    }
    const starts = /^\p{Lu}/u.test(p.t);
    const hers = native ? p.word.native : starts ? p.word.roman[0].toUpperCase() + p.word.roman.slice(1) : p.word.roman;
    const mode = p.mode;
    const [main, small] = mode === 'english' ? [p.t, native ? hers : p.word.roman] : mode === 'paired' ? [hers, p.word.gloss] : [hers, ''];
    const inner = small ? el('ruby', {}, main, el('rt', {}, small)) : main;
    const changed = before && before.get(p.word.native) !== mode;
    out.push(el('button', {
      type: 'button', class: `word ${mode}${changed ? ' changed' : ''}`,
      'aria-label': small ? `${main}, ${small}` : `${main}. Tap for the meaning`,
      onclick: () => onword?.(p),
    }, inner));
  }
  return out;
}

export const modesOf = (r) => new Map(r.parts.filter((p) => p.word).map((p) => [p.word.native, p.mode]));

export async function post(path, body) {
  let r;
  try { r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new Error('No connection. Check your internet and try that again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Try that again.'), { status: r.status });
  return data;
}

export function ago(then, now = Date.now()) {
  const d = Math.floor((now - then) / 86_400_000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}
