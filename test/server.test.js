import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { createMock, tone, GLOSS, LINE } from './mock-sarvam.js';
import { checkLinks, weave } from '../lib/talk.js';
import { gloss } from '../lib/talk.js';
import { join } from '../public/js/engine.js';
import { createRooms } from '../lib/rooms.js';
import { LANGS } from '../public/js/langs.js';

const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
const mock = createMock();
const open = [];
let base; let app;
const start = async (opts) => { const s = createApp(opts); open.push(s); return listen(s); };
const post = async (path, body, at = app) => {
  const r = await fetch(at + path, { method: 'POST', body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const audio = tone(2).toString('base64');

before(async () => {
  base = await listen(mock.server);
  open.push(mock.server);
  app = await start({ key: 'k', base, perMinute: 1000, backoff: 1 });
});
beforeEach(() => { mock.log.length = 0; mock.state.fail = []; mock.state.casual = false; mock.state.gloss = GLOSS; Object.assign(mock.state, { wrong: [], verbs: [], broken: 0, unfaithful: 0, english: false }); });
after(() => open.forEach((s) => { s.closeAllConnections(); s.close(); }));

test('hearing returns her words with their times', async () => {
  const r = await post('/api/hear', { lang: 'te', audio });
  assert.equal(r.text, LINE);
  assert.equal(r.words.length, LINE.split(' ').length);
  assert.equal(mock.log[0].timestamp_granularity, 'word');
});

test('gloss keeps the whole English sentence and links words inside it', async () => {
  const r = await post('/api/gloss', { lang: 'te', text: LINE });
  assert.equal(r.dropped, 0);
  assert.deepEqual(r.chunks.filter((c) => c.word).map((c) => c.word.roman), ['kanna', 'annam', 'eppudu', 'ooru', 'pandaga']);
  assert.ok(r.chunks.every((c) => !c.word || !/[?,]/.test(c.t)));
  assert.equal(join(r.chunks.map((c) => c.t)), GLOSS.english);
  assert.equal(r.chunks.find((c) => c.word?.roman === 'ooru').t, 'village');
});

test('a meaning Prism does not confirm is never taught, and the English stays whole', async () => {
  mock.state.wrong = ['అన్నం'];
  const r = await post('/api/gloss', { lang: 'te', text: LINE });
  assert.equal(r.dropped, 1);
  assert.ok(!r.chunks.some((c) => c.word?.native === 'అన్నం'));
  assert.equal(join(r.chunks.map((c) => c.t)), GLOSS.english);
});

test('a verb labelled as something else is not taught', async () => {
  mock.state.verbs = ['ఎప్పుడు'];
  const r = await post('/api/gloss', { lang: 'te', text: LINE });
  assert.ok(!r.chunks.some((c) => c.word?.native === 'ఎప్పుడు'));
});

test('broken English is tried again, then handed to Mayura', async () => {
  const asked = () => mock.log.filter((l) => l.path === '/v2/chat/completions').length;
  mock.state.broken = 1;
  assert.ok((await post('/api/gloss', { lang: 'te', text: LINE })).chunks.some((c) => c.word));
  assert.equal(asked(), 2);
  mock.log.length = 0; mock.state.broken = 2;
  assert.ok(!(await post('/api/gloss', { lang: 'te', text: LINE })).chunks.some((c) => c.word));
  assert.equal(asked(), 2);
  assert.ok(mock.log.some((l) => l.path === '/translate'));
});

test('a translation that may be wrong is tried again, then marked and not taught from', async () => {
  mock.state.unfaithful = 1;
  assert.equal((await post('/api/gloss', { lang: 'te', text: LINE })).unsure, false);
  mock.state.unfaithful = 2;
  const r = await post('/api/gloss', { lang: 'te', text: LINE });
  assert.equal(r.unsure, true);
  assert.ok(!r.chunks.some((c) => c.word));
});

test('if meanings cannot be checked, the line is translated but teaches nothing', async () => {
  const r = await gloss({ ask: async () => GLOSS, decide: async () => { throw new Error('down'); } }, LINE, LANGS.te);
  assert.ok(!r.chunks.some((c) => c.word));
  assert.equal(join(r.chunks.map((c) => c.t)), GLOSS.english);
});

test('an empty translation falls back to Mayura', async () => {
  mock.state.gloss = { english: '', links: [] };
  const r = await post('/api/gloss', { lang: 'te', text: LINE });
  assert.ok(r.chunks[0].t.length > 0);
  assert.ok(mock.log.some((l) => l.path === '/translate' && l.target_language_code === 'en-IN'));
});

const links = (o, english = 'Have you eaten your rice?') => checkLinks({ english, links: [{ ...GLOSS.links[1], ...o }].flat() }, LINE, LANGS.te);

test('only words she really said, in the right script, with their English in the line', () => {
  assert.equal(links({}).links.length, 1);
  for (const bad of [{ surface: 'చపాతీ' }, { native: 'annam' }, { english: 'bread' }, { english: '' }, { kind: 'verb' }]) {
    assert.deepEqual([links(bad).links.length, links(bad).dropped], [0, 1], JSON.stringify(bad));
  }
  const twice = checkLinks({ english: 'rice', links: [GLOSS.links[1], GLOSS.links[1]] }, LINE, LANGS.te);
  assert.deepEqual([twice.links.length, twice.dropped], [1, 1]);
  assert.deepEqual(checkLinks(null, LINE, LANGS.te).links, []);
});

test('English words she uses are not taught back', () => {
  const said = 'డాక్టర్ ఫోన్ చేశాడు';
  const r = checkLinks({ english: 'The doctor made a phone call', links: [
    { surface: 'డాక్టర్', native: 'డాక్టర్', english: 'doctor', kind: 'person' }, { surface: 'ఫోన్', native: 'ఫోన్', english: 'phone', kind: 'thing' }] }, said, LANGS.te);
  assert.deepEqual([r.links.length, r.dropped], [0, 2]);
});

test('two words never claim the same English, and part of a word does not match', () => {
  const r = checkLinks({ english: 'The price of rice', links: [GLOSS.links[1], { ...GLOSS.links[0], english: 'rice' }] }, LINE, LANGS.te);
  assert.equal(r.links.length, 1);
  assert.deepEqual(weave('The price of rice', r.links).map((c) => c.t), ['The price of', 'rice']);
});

test('a spoken reply comes back in her language, and Saaras is given no hints', async () => {
  const r = await post('/api/reply', { lang: 'te', elder: 'Ammamma', audio });
  assert.match(r.said, /అన్నం/);
  assert.ok(r.text && r.audio);
  assert.equal(r.rewritten, false);
  assert.equal(mock.log[0].keyterms, undefined);
});

test('no English is left in what she hears', async () => {
  mock.state.english = true;
  const r = await post('/api/reply', { lang: 'te', elder: 'Ammamma', text: 'I got a job' });
  assert.ok(!/[a-z]/i.test(r.text));
});

test('a reply that is too casual for a grandparent is rewritten', async () => {
  mock.state.casual = true;
  const r = await post('/api/reply', { lang: 'te', elder: 'Ammamma', text: 'How are you?' });
  assert.equal(r.rewritten, true);
  assert.match(r.text, /మీరు/);
});

test('a reply already in her language is not translated', async () => {
  await post('/api/reply', { lang: 'te', elder: 'Ammamma', text: 'నేను బాగున్నాను' });
  assert.ok(!mock.log.some((l) => l.path === '/translate'));
});

test('judging returns probabilities for each hidden word', async () => {
  const words = [{ native: 'అన్నం', roman: 'annam', gloss: 'rice' }];
  const r = await post('/api/judge', { said: LINE, shown: 'have you eaten your annam?', reply: 'Yes, with dal', words });
  assert.ok(r.words['అన్నం'].understood > 0.8);
});

test('every request matched the published API', async () => {
  await post('/api/speak', { lang: 'te', text: 'Have you eaten your అన్నం?' });
  await post('/api/speak', { lang: 'hi', text: 'खाना ready' });
  assert.deepEqual(mock.log.filter((l) => l.bad), []);
});

test('a busy answer is retried, a refused key is not', async () => {
  mock.state.fail = [503, 429];
  assert.equal((await post('/api/speak', { lang: 'te', text: 'hi' })).status, 200);
  mock.state.fail = [403, 403, 403];
  const r = await post('/api/speak', { lang: 'te', text: 'hello' });
  assert.equal(r.status, 503);
  assert.equal(mock.state.fail.length, 2);
});

test('bad input is refused before any credits are spent', async () => {
  for (const [p, b] of [['hear', { lang: 'te' }], ['hear', { lang: 'xx', audio }], ['hear', { lang: 'te', audio: 'AAAA' }],
    ['gloss', { lang: 'te', text: '' }], ['gloss', { lang: '__proto__', text: 'x' }], ['judge', { words: [] }]]) {
    assert.equal((await post(`/api/${p}`, b)).status, 400, p);
  }
  assert.equal(mock.log.length, 0);
});

test('a line said twice is only paid for once', async () => {
  await post('/api/speak', { lang: 'te', text: 'same line' });
  await post('/api/speak', { lang: 'te', text: 'same line' });
  assert.equal(mock.log.length, 1);
});

test('the daily budget stops spending', async () => {
  const at = await start({ key: 'k', base, daily: 1, backoff: 1 });
  assert.equal((await post('/api/speak', { lang: 'te', text: 'a' }, at)).status, 200);
  const r = await post('/api/speak', { lang: 'te', text: 'b' }, at);
  assert.equal(r.status, 503);
  assert.match(r.error, /budget/);
  assert.equal(mock.log.length, 1);
});

test('one address cannot flood the server', async () => {
  const at = await start({ key: 'k', base, perMinute: 2 });
  const s = [];
  for (let i = 0; i < 3; i++) s.push((await post('/api/speak', { lang: 'te', text: 'a' }, at)).status);
  assert.deepEqual(s, [200, 200, 429]);
});

test('on Render each visitor has their own limit, and cannot dodge it', async () => {
  const at = await start({ key: 'k', base, perMinute: 2, env: { RENDER: 'true' } });
  const from = async (ip, hop) => (await fetch(`${at}/api/gloss`, { method: 'POST', body: '{}',
    headers: { 'cf-connecting-ip': ip, 'x-forwarded-for': `${hop}, 10.0.0.${hop.length}` } })).status;
  // The proxy addresses change on every request, and the visitor can invent the first one.
  assert.deepEqual([await from('1.1.1.1', 'a'), await from('1.1.1.1', 'bb'), await from('1.1.1.1', 'ccc')], [400, 400, 429]);
  assert.equal(await from('2.2.2.2', 'a'), 400);
});

test('without a key the site still loads and says why calls are off', async () => {
  const at = await start({});
  assert.equal((await (await fetch(`${at}/api/status`)).json()).live, false);
  assert.match((await post('/api/speak', { lang: 'te', text: 'a' }, at)).error, /no Sarvam key/);
});

test('the key and server files are never served', async () => {
  for (const p of ['/../server.js', '/%2e%2e/server.js', '/..%2f.env', '/lib/sarvam.js']) {
    assert.equal((await fetch(app + p)).status, 404, p);
  }
});

test('a room passes a recording to the other phone, and waits if it is away', async () => {
  const { id } = await post('/api/rooms', { lang: 'te', elder: 'Ammamma', young: 'Vikram' });
  await post(`/api/rooms/${id}/send`, { from: 'elder', audio });
  const read = async () => {
    const stop = new AbortController();
    const r = await fetch(`${app}/api/rooms/${id}/events?role=young`, { signal: stop.signal });
    let got = '';
    const t = setTimeout(() => stop.abort(), 250);
    try { for await (const p of r.body) got += Buffer.from(p).toString(); } catch {}
    clearTimeout(t);
    return got;
  };
  assert.ok((await read()).includes(audio.slice(0, 200)));
  await post(`/api/rooms/${id}/collected`, { role: 'young', upTo: 1 });
  assert.ok(!(await read()).includes(audio.slice(0, 200)));
});

test('an unknown room says so', async () => {
  assert.equal((await fetch(`${app}/api/rooms/abcdefghijkl`)).status, 404);
});

test('rooms end after a day and the number is capped', () => {
  let t = 0; const r = createRooms({ now: () => t, maxRooms: 1 });
  const id = r.create({});
  assert.equal(r.create({}), null);
  t = 86_400_001;
  assert.ok(r.create({}));
  assert.equal(r.info(id), null);
});
