import { $, el, drawLine, meterFace, modesOf, post } from './ui.js';
import * as E from './engine.js';
import { SAMPLE, learnerAt } from './sample.js';
import { LANGS } from './langs.js';
import { person, save, saveClip, clip } from './store.js';
import { record, play, toBase64, fromBase64, cutWav } from './audio.js';

import { weekly, saveFile } from './remind.js';

const q = new URLSearchParams(location.search);
const sample = q.has('sample');
const DAY = 86_400_000;
let live = false;
let phone = false; // this copy can ring a real phone
let pin = ''; // kept for this visit only
let me;
let native = false;
let busy = false;
let open = null; // her latest line, waiting for a reply
let began; // what you knew when this call began
const spoken = new Set(); // her words you said yourself in this call
const clips = new Map(); // this visit's clips, by word

const status = (t = '', bad = false) => { $('#status').textContent = t; $('#status').classList.toggle('bad', bad); };
const showMeter = () => $('#meter').replaceChildren(meterFace(E.meter(me.learner)));
const keep = () => (sample ? null : save(me));
const lang = () => LANGS[me.lang];

function add(node) {
  $('#talk').append(node);
  document.querySelectorAll('.turn.hers.now').forEach((n) => n !== node && n.classList.remove('now'));
  if (!$('#invite') && document.querySelector('.turn.mine, .turn.hers:nth-of-type(2)')) document.querySelectorAll('.notice:not(.summary)').forEach((n) => n.remove());
  show(node);
  return node;
}
function show(node) {
  document.documentElement.style.setProperty('--desk', `${$('.desk').offsetHeight + 16}px`);
  node.scrollIntoView({ block: 'end', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

// ---- Her turn

// From a recording, from a phone call's transcript, or already worked out (the sample).
async function hers({ wav, chunks, said, after }) {
  const raw = !chunks;
  settle();
  const box = add(el('article', { class: 'turn hers now' }, el('p', { class: 'who' }, me.elder), el('p', { class: 'line' }, '…')));
  try {
    let timings = []; let unsure = false;
    if (wav) {
      status(`Listening to ${me.elder}`);
      const h = await post('/api/hear', { lang: me.lang, audio: toBase64(wav) });
      if (!h.text) { box.remove(); status('No words came through. Ask them to say it again.', true); return; }
      said = h.text; timings = h.words;
    }
    if (raw) {
      box.querySelector('.line').textContent = said;
      status('Working out the words');
      ({ chunks, unsure } = await post('/api/gloss', { lang: me.lang, text: said, known: Object.keys(me.learner.words).slice(-60) }));
    }
    const now = Date.now();
    const words = chunks.filter((c) => c.word).map((c) => c.word);
    // The first spelling of a word is kept, so it looks the same every time.
    words.forEach((w) => { w.roman = E.meet(me.learner, w, now).roman; });
    const rendered = E.renderLine(me.learner, chunks, now, said);
    const turn = { said, chunks, unsure, rendered, wav, box, tapped: new Set(), english: E.join(chunks.map((c) => c.t)) };

    // Her words with their meaning beside them count as learning straight away.
    // Untranslated ones wait to see how you answer.
    for (const p of rendered.parts) {
      if (p.mode === 'english') E.observe(me.learner, p.word.native, 'heard', now);
      if (p.mode === 'paired') E.observe(me.learner, p.word.native, 'paired', now);
    }
    E.recordMeter(me.learner, rendered);
    me.lastCall = now;
    open = turn;
    draw(turn);
    showMeter();
    if (wav) await keepClips(turn, words, timings, now);
    await keep();
    status();
    // Not awaited: you can answer without waiting for it to finish.
    Promise.resolve(after).then(() => open === turn && say(turn));
  } catch (e) {
    if (raw) {
      box.replaceChildren(...[el('p', { class: 'who' }, me.elder), said ? el('p', { class: 'orig', lang: me.lang }, said) : null, el('p', { class: 'bad' }, e.message),
        el('div', { class: 'tools' },
          ...(wav ? [el('button', { class: 'link', type: 'button', onclick: () => play(wav) }, 'Play the recording')] : []),
          el('button', { class: 'link', type: 'button', onclick: () => { box.remove(); guard(() => hers(wav ? { wav } : { said })); } }, 'Translate it again'))].filter(Boolean));
      status();
    } else throw e;
  }
}

async function keepClips(turn, words, timings, now) {
  for (const w of words) {
    const at = E.findClip(w.surface, timings);
    const cut = at && cutWav(turn.wav, at.start, at.end);
    if (!cut) continue;
    const c = { wav: cut, said: turn.said, english: turn.english, on: now };
    clips.set(w.native, c);
    await saveClip(me.id, w.native, c).catch(() => {});
  }
}

async function say(turn, all = false) {
  const text = all ? turn.english : E.spokenText(turn.rendered);
  if (!text) return;
  if (!live) return;
  try {
    const key = all ? 'audioAll' : 'audio';
    turn[key] ??= (await post('/api/speak', { lang: me.lang, text })).audio;
    await play(turn[key]);
  } catch (e) { status(e.message, true); }
}

function draw(turn, before) {
  const { rendered, box } = turn;
  const kids = [el('p', { class: 'who' }, me.elder)];
  if (rendered.silent && !turn.shown) {
    kids.push(el('p', { class: 'line', lang: me.lang }, turn.said),
      el('p', {}, 'No translation. You know the words in this one.'),
      el('div', { class: 'tools' },
        el('button', { class: 'link', type: 'button', onclick: () => { turn.shown = true; draw(turn); } }, 'Show it word by word')));
  } else {
    kids.push(el('p', { class: 'line' }, ...drawLine(rendered, { native, before, onword: (p) => card(p, turn) })),
      el('p', { class: 'orig', lang: me.lang }, turn.said),
      turn.unsure ? el('p', { class: 'bad' }, `This translation may be wrong. Ask ${me.elder} to say it another way.`) : null);
  }
  const tools = el('div', { class: 'tools' });
  if (turn.wav) tools.append(el('button', { class: 'link', type: 'button', onclick: () => play(turn.wav) }, `Hear ${me.elder}`));
  if (live && !rendered.silent) tools.append(el('button', { class: 'link', type: 'button', onclick: () => say(turn) }, 'Hear it again'));
  if (rendered.parts.some((p) => p.mode === 'faded' || p.mode === 'owned')) {
    tools.append(el('button', { class: 'link', type: 'button', onclick: (e) => { e.target.replaceWith(el('span', {}, turn.english)); help(turn); } }, 'All in English'));
  }
  kids.push(tools);
  box.replaceChildren(...kids.filter(Boolean));
  if (turn === open) show(box);
}

// ---- What the listener does with a word

function tapped(turn, id) {
  const p = turn.rendered.parts.find((x) => x.word?.native === id);
  if (turn !== open || turn.tapped.has(id) || !['faded', 'owned'].includes(p?.mode)) return false;
  turn.tapped.add(id);
  E.observe(me.learner, id, 'tapped', Date.now());
  keep();
  return true;
}
const help = (turn) => turn.rendered.parts.forEach((p) => p.word && tapped(turn, p.word.native));

async function card(p, turn) {
  const id = p.word.native;
  const hid = tapped(turn, id);
  const c = clips.get(id) ?? (sample ? null : await clip(me.id, id).catch(() => null));
  const d = $('#card');
  const w = me.learner.words[id];
  d.replaceChildren(
    el('h2', { id: 'cardWord' }, el('span', { lang: me.lang }, id), ` ${p.word.roman}`),
    el('p', { class: 'means' }, w?.gloss ?? p.t),
    el('div', { class: 'stack' },
      c ? el('button', { class: 'btn', type: 'button', onclick: () => play(c.wav) }, `Hear ${me.elder} say it`) : null,
      p.mode === 'english' || p.mode === 'paired'
        ? el('button', { class: 'btn plain', type: 'button', onclick: () => {
          E.observe(me.learner, id, 'claimed', Date.now());
          const before = modesOf(turn.rendered);
          turn.rendered = E.renderLine(me.learner, turn.chunks, Date.now(), turn.said);
          delete turn.audio;
          draw(turn, before); keep(); d.close();
        } }, 'I know this word') : null,
      hid ? el('p', { class: 'note' }, `Next time ${me.elder} says it, you’ll get the English too.`) : null,
      el('button', { class: 'link', type: 'button', onclick: () => d.close() }, 'Close')));
  d.showModal();
}
$('#card').addEventListener('click', (e) => { if (e.target.id === 'card') e.target.close(); });

// If no reply came, a word left untapped is weak evidence that it was understood.
function settle() {
  if (!open) return;
  for (const p of open.rendered.parts) {
    if ((p.mode === 'faded' || p.mode === 'owned') && !open.tapped.has(p.word.native)) {
      E.observe(me.learner, p.word.native, 'kept', Date.now());
    }
  }
  open = null;
}

// ---- Your turn

// `sent` is a message that has already gone out by phone.
async function mine({ wav, text, sent }) {
  const box = add(el('article', { class: 'turn mine' }, el('p', { class: 'said' }, text ?? '…')));
  const turn = open;
  open = null;
  let r = { said: text };
  try {
    if (sent) r = sent;
    else if (!sample) {
      status('Translating your reply');
      // On a phone call the agent says it to her, so no sound comes back here.
      r = await post(me.ringing ? '/api/phone/say' : '/api/reply', {
        lang: me.lang, elder: me.elder, id: me.ringing?.id,
        ...(wav ? { audio: toBase64(wav) } : { text: E.restoreScript(me.learner, text) }),
      });
      if (!r.said) { box.remove(); open = turn; status('No words came through. Try again, a little closer to the mic.', true); return; }
    }
  } catch (e) {
    open = turn;
    box.remove();
    if (text) $('#typed').value = text;
    throw e;
  }
  const said = text ?? r.said;
  const now = Date.now();
  const spoke = E.wordsSpoken(me.learner, said);
  spoke.forEach((id) => { E.observe(me.learner, id, 'spoke', now); spoken.add(id); });

  box.replaceChildren(el('p', { class: 'said' }, said));
  if (r.text) box.append(el('p', { class: 'orig', lang: me.lang }, r.text));
  const tools = el('div', { class: 'tools' });
  if (spoke.length) {
    const names = spoke.map((id) => me.learner.words[id].roman).join(', ');
    tools.append(el('span', {}, `You said ${names} yourself`));
  }
  if (r.audio) tools.append(el('button', { class: 'link', type: 'button', onclick: () => play(r.audio) }, `Hear what ${me.elder} hears`));
  if (tools.children.length) box.append(tools);
  show(box);

  const judged = turn ? weigh(turn, said, spoke) : null;
  if (r.audio && me.mode === 'apart') await post(`/api/rooms/${me.room}/send`, { from: 'young', audio: r.audio, text: r.text });
  status((me.ringing || (me.mode === 'apart' && !sample)) && !sent ? `Sent to ${me.elder}` : '');
  if (r.audio && me.mode === 'together') play(r.audio);
  await judged;
  await keep();
}

// Prism reads the reply and says how likely it is that each hidden word was understood.
async function weigh(turn, reply, spoke) {
  const hidden = turn.rendered.parts.filter((p) => (p.mode === 'faded' || p.mode === 'owned')
    && !turn.tapped.has(p.word.native) && !spoke.includes(p.word.native)).map((p) => p.word);
  if (!hidden.length) return;
  let probs = {};
  if (live && !sample) {
    try {
      const shown = turn.rendered.silent ? turn.said : E.join(turn.rendered.parts.map((p) => (p.mode === 'faded' || p.mode === 'owned' ? p.word.roman : p.t)));
      probs = (await post('/api/judge', { said: turn.said, shown, reply, words: hidden.slice(0, 8) })).words;
    } catch { /* Falls back to the weaker evidence below. */ }
  }
  for (const w of hidden) {
    if (probs[w.native]) E.observe(me.learner, w.native, 'judged', Date.now(), probs[w.native]);
    else E.observe(me.learner, w.native, 'kept', Date.now());
  }
}

// ---- The end of a call

async function wrapUp() {
  settle();
  const { met, freed, back } = E.changes(me.learner, began, Date.now());
  const names = (list) => list.map((w) => w.roman).join(', ');
  const row = (label, list) => (list.length ? el('p', {}, el('strong', {}, `${label}: `), names(list)) : null);
  const own = [...spoken].map((id) => me.learner.words[id]);
  document.querySelectorAll('.summary').forEach((n) => n.remove());
  add(el('section', { class: 'notice summary' },
    el('h2', {}, 'What this call changed'),
    row('No longer translated for you', freed),
    row('You said yourself', own),
    row('New to you', met),
    row('Translated again, because they slipped', back),
    met.length + freed.length + back.length + own.length ? null : el('p', {}, `Nothing yet. It starts when ${me.elder} speaks.`),
    el('p', {}, 'Every word fades if you stop calling.'),
    el('div', { class: 'row' }, sample
      ? el('a', { class: 'btn', href: '/#start' }, 'Set up a call with your own family')
      : el('button', { class: 'btn', type: 'button', onclick: () => {
        saveFile('call-reminder.ics', weekly({ id: me.id, elder: me.elder, url: location.href }), 'text/calendar');
        status('Open the file to add the reminder to your calendar.');
      } }, 'Remind me every week'),
    sample ? null : el('a', { class: 'btn plain', href: `/words?id=${me.id}` }, 'See all the words'))));
  showMeter();
  await keep();
}

// ---- Buttons

async function guard(fn) {
  if (busy) return;
  busy = true;
  document.querySelectorAll('.desk button').forEach((b) => { b.disabled = true; });
  try { await fn(); } catch (e) { status(e.message, true); }
  busy = false;
  document.querySelectorAll('.desk button').forEach((b) => { b.disabled = false; });
}

function talkButton(label, stopLabel, cls, done) {
  let rec = null;
  let starting = false;
  const b = el('button', { class: `btn ${cls}`, type: 'button' }, label);
  const others = (off) => document.querySelectorAll('.desk button').forEach((x) => { if (x !== b) x.disabled = off; });
  async function finish() {
    if (!rec) return;
    const r = rec; rec = null;
    b.textContent = label; b.classList.remove('on'); others(false);
    const wav = await r.stop();
    if (!wav) { status('Tap once to start and once to finish.'); return; }
    guard(() => done(wav));
  }
  b.addEventListener('click', async () => {
    if (rec) return finish();
    if (starting) return;
    starting = true;
    try {
      rec = await record({ onlimit: finish });
      b.textContent = stopLabel; b.classList.add('on'); others(true); status('Recording. Up to 28 seconds.');
    } catch { status('The microphone is blocked. Allow it in your browser settings, or type below.', true); }
    starting = false;
  });
  return b;
}

function scriptSwitch() {
  const b = el('button', { class: 'link', type: 'button', onclick: () => {
    native = !native;
    b.textContent = native ? 'Show words in English letters' : `Show words in ${lang().name} script`;
    if (open) draw(open);
  } }, `Show words in ${lang().name} script`);
  return b;
}

// ---- Two phones

async function connect() {
  const made = await post('/api/rooms', { id: me.room ?? undefined, lang: me.lang, elder: me.elder, young: me.young });
  if (me.room !== made.id) { me.room = made.id; await keep(); }
  const url = `${location.origin}/e/${me.room}`;
  const copy = el('button', { class: 'btn', type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(url); copy.textContent = 'Link copied'; }
    catch { status('Select the link above and copy it.'); }
  } }, 'Copy the link');
  $('#talk').prepend(el('div', { class: 'notice', id: 'invite' },
    el('p', {}, `Send this link to ${me.elder}. It opens one big button in ${lang().name}, and it stays the same for every call.`),
    el('code', {}, url),
    el('div', { class: 'row' }, copy, el('a', { class: 'btn plain', target: '_blank', rel: 'noreferrer', href: `https://wa.me/?text=${encodeURIComponent(url)}` }, 'Send on WhatsApp'))));

  const events = new EventSource(`/api/rooms/${me.room}/events?role=young`);
  const waiting = [];
  let last = 0;
  events.addEventListener('here', (e) => {
    const { here } = JSON.parse(e.data);
    $('#presence').textContent = here ? `${me.elder} is on the line` : `${me.elder} is not on the line yet`;
    if (here) $('#invite')?.remove();
  });
  const next = () => {
    if (busy) return setTimeout(next, 500);
    const m = waiting.shift();
    if (!m) return;
    guard(async () => {
      const wav = fromBase64(m.audio);
      await hers({ wav, after: play(wav) }); // Her real voice first, then the translation.
      next();
    });
  };
  events.onmessage = (e) => {
    const id = Number(e.lastEventId);
    if (id <= last) return;
    last = id;
    waiting.push(JSON.parse(e.data));
    post(`/api/rooms/${me.room}/collected`, { role: 'young', upTo: id }).catch(() => {});
    next();
  };
  events.onerror = () => { $('#presence').textContent = 'Reconnecting'; };
}

// ---- Ringing her ordinary phone

function ringing() {
  const d = $('#ring');
  const close = () => el('button', { class: 'link', type: 'button', onclick: () => d.close() }, 'Close');
  const problem = el('p', { class: 'bad', role: 'alert' });
  // Each form talks to the server itself, so a mistake is explained where it was made.
  const form = (title, button, fields, send) => {
    const go = el('button', { class: 'btn' }, button);
    const f = el('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      if (go.disabled) return;
      go.disabled = true; problem.textContent = '';
      try { await send(new FormData(f)); } catch (err) {
        if (err.status === 403 && pin) { pin = ''; askPin(); }
        problem.textContent = err.message;
      }
      go.disabled = false;
    } }, el('h2', { id: 'ringTitle' }, title), ...fields, problem, go, close());
    problem.textContent = '';
    d.replaceChildren(f);
    f.querySelector('input, textarea')?.focus();
  };
  const field = (label, node) => el('div', { class: 'field' }, el('label', { for: node.id }, label), node);

  function askPin() {
    form(`Ring ${me.elder}`, 'Continue', [
      el('p', {}, 'Calls ring a real phone and cost money, so they need this site owner’s PIN.'),
      field('PIN', el('input', { id: 'pin', name: 'pin', type: 'password', inputmode: 'numeric', autocomplete: 'off', required: true })),
    ], async (data) => {
      await post('/api/phone/open', { pin: data.get('pin') });
      pin = data.get('pin');
      askNumber();
    });
  }

  function askNumber() {
    form(`Ring ${me.elder}`, 'Ring now', [
      el('p', {}, `An automated voice tells ${me.elder} it is calling for you and says your first message in ${lang().name}. After that, what they say is translated here as they talk, and your replies are said to them.`),
      field(`${me.elder}’s phone number`, el('input', { id: 'number', name: 'number', type: 'tel', autocomplete: 'off', placeholder: '98765 43210', maxlength: 20, value: me.number ?? '', required: true })),
      field('Your first message, in English', el('textarea', { id: 'message', name: 'message', rows: 3, maxlength: 300, required: true })),
    ], async (data) => {
      const text = data.get('message').trim();
      if (!text) throw new Error('Write a message first.');
      const number = data.get('number').trim();
      const r = await post('/api/phone/ring', {
        pin, number, lang: me.lang, elder: me.elder, young: me.young, message: E.restoreScript(me.learner, text),
      });
      me.number = number;
      me.ringing = { id: r.id, seen: 0 };
      await keep();
      d.close();
      await guard(() => mine({ text, sent: { said: text, text: r.text } }));
      follow();
    });
  }

  askPin();
  d.showModal();
  $('#pin').focus();
}

// Shows what she says while the call goes on. It carries on if the page is opened again.
async function follow() {
  const call = me.ringing;
  const button = $('#ringHer');
  const together = $('#keys .hers'); // she is on the phone, not beside you
  const free = async () => { while (busy || document.querySelector('.desk .btn.on')) await new Promise((ok) => setTimeout(ok, 200)); };
  button.textContent = 'Hang up the phone';
  if (together) together.hidden = true;
  $('#invite')?.remove();
  const before = $('#presence').textContent;
  $('#presence').textContent = `Ringing ${me.elder}`;
  let r = null;
  while (!r) {
    try {
      const now = await post('/api/phone/live', { id: call.id, after: call.seen });
      if (now.state === 'talking') $('#presence').textContent = `${me.elder} is on the phone`;
      for (const said of now.lines) {
        await free();
        await guard(() => hers({ said }));
        call.seen += 1;
        await keep();
      }
      if (!['calling', 'talking'].includes(now.state)) r = now;
    } catch (e) {
      if (e.status === 404) r = { state: 'lost' };
      else await new Promise((ok) => setTimeout(ok, 3000));
    }
  }
  delete me.ringing;
  await keep();
  await free();
  button.disabled = false;
  button.textContent = `Ring ${me.elder}`;
  if (together) together.hidden = false;
  $('#presence').textContent = before;
  // Only when nothing arrived during the call: what Sarvam wrote down afterwards.
  if (r.said) return guard(() => hers({ said: r.said }));
  status({
    answered: call.seen ? 'The phone call has ended.' : `${me.elder} picked up, but no words were heard.`,
    missed: `${me.elder} did not pick up.`,
    lost: 'The phone call was lost. Try ringing again later.',
  }[r.state], !(r.state === 'answered' && call.seen));
}

async function hangUp(button) {
  button.textContent = 'Hanging up';
  try { await post('/api/phone/hangup', { id: me.ringing.id }); } catch (e) { status(e.message, true); }
}

// ---- Sample call

async function runSample() {
  let i = 0;
  const has = await fetch('/audio/sample.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const turn = async () => {
    const s = SAMPLE[i];
    $('#keys').replaceChildren(...s.replies.map((t) => el('button', { class: 'btn plain', type: 'button', onclick: () => guard(async () => {
      await mine({ text: t });
      i += 1;
      if (i < SAMPLE.length) return turn();
      $('#keys').replaceChildren();
      await wrapUp();
    }) }, t)));
    const after = has?.[i] && fetch(has[i]).then((r) => r.arrayBuffer()).then((b) => play(new Uint8Array(b))).catch(() => {});
    await hers({ ...s, chunks: structuredClone(s.chunks), after });
  };
  $('#talk').append(el('div', { class: 'notice' },
    el('p', {}, `A scripted call, picked up after five weekly calls. Tap any red word if you get lost, then choose a reply.${has ? ' Ammamma’s voice here is Bulbul, not a real person.' : ' This copy has no voices yet, so it runs silently.'}`)));
  await turn();
}

// ---- Start

({ live = false, phone = false } = await fetch('/api/status').then((r) => r.json()).catch(() => ({})));

if (sample) {
  const learner = learnerAt(5);
  const shift = Date.now() - 4 * 7 * DAY - 200_000; // move the sample's five weeks up to today
  for (const w of Object.values(learner.words)) { w.last += shift; w.first += shift; }
  me = { id: 'sample', lang: 'te', elder: 'Ammamma', young: 'Kanna', mode: 'together', learner };
  E.recordMeter(learner, E.renderLine(learner, SAMPLE.at(-1).chunks, Date.now(), SAMPLE.at(-1).said));
} else {
  me = await person(q.get('id') ?? '').catch(() => null);
  if (!me) location.replace('/#start');
}
if (me) began = E.stages(me.learner, Date.now());

if (me) {
  document.title = `Call with ${me.elder} | Maata`;
  $('#who').textContent = sample ? 'Sample call with Ammamma' : `Call with ${me.elder}`;
  showMeter();
  $('.desk .status').after(scriptSwitch());
  if (sample) guard(runSample);
  else {
    if (me.mode === 'together') $('#keys').append(talkButton(`${me.elder} speaks`, 'Done', 'hers', (wav) => hers({ wav })));
    $('#keys').append(talkButton('You speak', 'Done', '', (wav) => mine({ wav })));
    if (phone) {
      $('.desk .status').after(el('button', { class: 'link', id: 'ringHer', type: 'button', onclick: (e) => (me.ringing ? hangUp(e.target) : ringing()) }, `Ring ${me.elder}`));
      if (me.ringing) follow();
    }
    $('#type').hidden = false;
    $('#end').hidden = false;
    $('#end').onclick = () => guard(wrapUp);
    $('#type').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = $('#typed').value.trim();
      if (!text) return;
      $('#typed').value = '';
      guard(() => mine({ text }));
    });
    if (!live) status('This copy has no Sarvam key, so live calls are off. The sample call still works.', true);
    else if (me.mode === 'apart') connect().catch((e) => status(e.message, true));
    else $('#talk').append(el('div', { class: 'notice' }, el('p', {}, `Put the phone between you. Tap “${me.elder} speaks” before they talk and “Done” after.`)));
  }
}
