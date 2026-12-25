// Her side. One button, her language, nothing else to learn.
import { $, el, post } from './ui.js';
import { LANGS } from './langs.js';
import { record, play, toBase64 } from './audio.js';

const room = location.pathname.split('/').pop();
const big = $('#big');
const view = (...k) => $('#view').replaceChildren(...k.filter(Boolean));
let info; let t; let last = null; let rec = null; let sending = false; let starting = false;

async function find() {
  try {
    const r = await fetch(`/api/rooms/${room}`);
    if (r.ok) return r.json();
  } catch { /* try again below */ }
  // The other side has not opened the call yet today. Keep trying quietly.
  view(el('h1', {}, '☎'), el('p', {}, 'Waiting for your family to open the call'));
  await new Promise((r) => setTimeout(r, 8000));
  return find();
}

function idle(note) {
  big.textContent = t.talk;
  big.classList.remove('on');
  view(
    note ? el('p', { class: 'words-now' }, note) : el('h1', {}, t.hello),
    last ? el('button', { class: 'btn plain', type: 'button', onclick: () => play(last.audio) }, t.again) : null);
}

function heard() {
  view(el('p', {}, info.young), el('p', { class: 'words-now' }, last.text),
    el('button', { class: 'btn plain', type: 'button', onclick: () => play(last.audio) }, t.again));
  if (!rec) play(last.audio);
}

async function finish() {
  if (!rec || sending) return;
  sending = true;
  const r = rec; rec = null;
  big.disabled = true; big.classList.remove('on'); big.textContent = t.sending;
  try {
    const wav = await r.stop();
    if (wav) await post(`/api/rooms/${room}/send`, { from: 'elder', audio: toBase64(wav) });
    idle(wav ? t.sent : null);
  } catch { idle(t.fail); }
  big.disabled = false;
  sending = false;
}

async function begin() {
  const events = new EventSource(`/api/rooms/${room}/events?role=elder`);
  let seen = 0;
  events.onmessage = (e) => {
    const id = Number(e.lastEventId);
    if (id <= seen) return;
    seen = id;
    last = JSON.parse(e.data);
    post(`/api/rooms/${room}/collected`, { role: 'elder', upTo: id }).catch(() => {});
    if (!rec) heard();
  };
  big.onclick = async () => {
    if (rec) return finish();
    if (starting || sending) return;
    starting = true;
    try {
      rec = await record({ onlimit: finish });
      big.textContent = t.stop; big.classList.add('on');
    } catch { idle(t.mic); }
    starting = false;
  };
  idle();
}

info = await find();
const lang = LANGS[info.lang];
t = lang.elder;
document.documentElement.lang = info.lang;
document.title = info.young;
view(el('h1', {}, t.hello), el('p', {}, t.from(info.young)), el('p', {}, t.consent));
big.hidden = false;
big.textContent = t.start;
big.onclick = begin; // This tap is her consent, and lets the page play sound.
