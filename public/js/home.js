import { $, el, drawLine, meterFace, modesOf, ago } from './ui.js';
import { lineShare, createLearner, meter, slipping } from './engine.js';
import { HERO, heroAt } from './sample.js';
import { LANGS } from './langs.js';
import { people, save } from './store.js';

$('#said').textContent = HERO.said;
let before;
function hero(gap = 0) {
  const week = Number($('#week').value);
  const r = heroAt(week, gap);
  $('#hero').replaceChildren(...drawLine(r, { before, onword: () => {} }));
  before = modesOf(r);
  const share = Math.round(100 * lineShare(r));
  $('#heroMeter').replaceChildren(meterFace(share));
  $('#weekname').textContent = gap ? 'After two months without a call' : `After ${week} weekly call${week > 1 ? 's' : ''}${r.silent ? '. In a real call, Maata now says nothing here.' : ''}`;
  $('#gap').textContent = gap ? 'Start calling again' : 'Now stop calling for two months';
  $('#gap').onclick = () => hero(gap ? 0 : 60);
}
$('#week').addEventListener('input', () => hero());
hero();

const lang = $('#lang');
for (const [id, l] of Object.entries(LANGS)) lang.append(el('option', { value: id }, `${l.name} (${l.own})`));
const suggest = () => { $('#elder').placeholder = LANGS[lang.value].call; };
lang.addEventListener('change', suggest);
suggest();

$('#form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const id = crypto.randomUUID();
  await save({
    id, lang: f.lang, elder: f.elder.trim(), young: f.young.trim(), mode: f.mode,
    created: Date.now(), lastCall: null, room: null, learner: createLearner(f.lang, f.level),
  });
  location.href = `/call?id=${id}`;
});

const list = (await people().catch(() => [])).sort((a, b) => (b.lastCall ?? b.created) - (a.lastCall ?? a.created));
if (list.length) {
  $('#yours').hidden = false;
  $('#people').append(...list.map((p) => {
    const slip = slipping(p.learner, Date.now()).slice(0, 3).map((w) => w.roman);
    const known = Object.keys(p.learner.words).length;
    return el('article', { class: 'person' },
      el('div', {},
        el('h3', {}, p.elder),
        el('p', {}, p.lastCall ? `Last call ${ago(p.lastCall)}. ${meter(p.learner)}% of words still translated.` : 'No calls yet.'),
        slip.length ? el('p', { class: 'bad' }, `Slipping away: ${slip.join(', ')}`) : null),
      el('div', { class: 'replies' },
        el('a', { class: 'btn', href: `/call?id=${p.id}` }, `Call ${p.elder}`),
        known ? el('a', { class: 'btn plain', href: `/words?id=${p.id}` }, `${known} word${known > 1 ? 's' : ''}`) : null));
  }));
}
