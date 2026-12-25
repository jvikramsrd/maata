import { $, el, ago } from './ui.js';
import { knows, stage } from './engine.js';
import { person, clip, forget } from './store.js';
import { play } from './audio.js';

const p = await person(new URLSearchParams(location.search).get('id') ?? '').catch(() => null);
if (!p) location.replace('/');
else {
  const now = Date.now();
  const state = { english: 'Still translated', paired: 'Said both ways', faded: 'Not translated', owned: 'Yours' };
  document.title = `${p.elder}’s words | Maata`;
  $('#title').textContent = `${p.elder}’s words`;
  $('#act').append(el('a', { class: 'btn', href: `/call?id=${p.id}` }, `Call ${p.elder}`));
  const words = Object.values(p.learner.words).sort((a, b) => knows(b, now) - knows(a, now));
  $('#empty').hidden = words.length > 0;
  $('#empty').textContent = `No words yet. They appear here as ${p.elder} says them.`;
  for (const w of words) {
    const c = await clip(p.id, w.native).catch(() => null);
    $('#list').append(el('li', {},
      el('div', {}, el('span', { class: 'w' }, el('span', { lang: p.lang }, w.native), ` ${w.roman}`), el('br'), w.gloss),
      el('p', { class: 'state' }, `${state[stage(knows(w, now))]}. Last heard ${ago(w.last, now)}.${w.spoke ? ` You have said it ${w.spoke} time${w.spoke > 1 ? 's' : ''}.` : ''}`),
      c ? el('button', { class: 'btn plain play', type: 'button', onclick: () => play(c.wav) }, `Hear ${p.elder}`) : null));
  }
  $('#forget').onclick = async () => {
    if (!confirm(`Delete ${p.elder}, the words you learnt and the clips of their voice? This cannot be undone.`)) return;
    await forget(p.id);
    location.href = '/';
  };
}
