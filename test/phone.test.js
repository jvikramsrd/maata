import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { indian } from '../lib/phone.js';
import { createMock } from './mock-sarvam.js';
import { createVoiceMock, VOICE_ENV } from './mock-voice.js';

const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
const speech = createMock(); const voice = createVoiceMock(); const open = [speech.server, voice.server];
const fresh = { ...voice.state };
let base; let voiceBase; let clock;
const start = async (env = {}, more = {}) => {
  const s = createApp({ key: 'k', base, perMinute: 1000, backoff: 1, env: { ...VOICE_ENV, ...env }, phone: { base: voiceBase, now: () => clock, hold: 60, poll: 60 }, ...more });
  open.push(s);
  return listen(s);
};
const post = async (at, step, body, ip = '9.9.9.9') => {
  const r = await fetch(`${at}/api/phone/${step}`, { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': ip } });
  return { status: r.status, ...(await r.json()) };
};
const ask = { pin: '482913', number: '98765 43210', lang: 'te', elder: 'Ammamma', young: 'Kanna', message: 'I ate. How are your knees?' };

before(async () => { base = await listen(speech.server); voiceBase = await listen(voice.server); });
beforeEach(() => { voice.calls.length = 0; speech.log.length = 0; Object.assign(voice.state, fresh, { reads: 0, heard: [] }); clock = Date.now(); });
after(() => open.forEach((s) => { s.closeAllConnections(); s.close(); }));

const keyOf = (i = 0) => voice.calls[i].app_config.agent_variables.call_key;

test('a number is understood however it is typed, and only if it is Indian', () => {
  for (const n of ['9876543210', '098765 43210', '+91 98765-43210', '919876543210', '0091 9876543210', '(0) 98765.43210']) assert.equal(indian(n), '+919876543210', n);
  assert.equal(indian('040 2345 6789'), '+914023456789', 'a landline');
  for (const n of ['', undefined, '98765', '1860 266 2666', '112', '+1 212 555 0100', '+44 7911 123456', '98765432101', '9876543210;1']) assert.equal(indian(n), null, String(n));
});

test('calling stays off unless every setting is there and the PIN is long enough', async () => {
  for (const env of [{ VOICE_KEY: '' }, { CALL_PIN: '1234' }]) {
    const at = await start(env);
    assert.equal((await (await fetch(`${at}/api/status`)).json()).phone, false);
    assert.equal((await post(at, 'ring', ask)).status, 503);
  }
  assert.equal(voice.calls.length, 0);
});

test('a call says it is a machine, who sent it, and the message in her language', async () => {
  const at = await start();
  assert.equal((await (await fetch(`${at}/api/status`)).json()).phone, true);
  const r = await post(at, 'ring', ask);
  assert.equal(r.status, 200);
  assert.equal(voice.calls.length, 1);
  const { app_config: a, user_config: u } = voice.calls[0];
  assert.equal(u.user_phone_number, '+919876543210');
  const first = a.app_overrides.initial_bot_message;
  for (const part of ['ఆటోమేటిక్', 'కంప్యూటర్', 'రికార్డ్', 'Kanna', r.text]) assert.ok(first.includes(part), part);
  assert.equal(a.app_overrides.initial_language_name, 'Telugu');
  assert.ok(!JSON.stringify(r).includes('98765'));
});

test('wrong PINs lock that visitor out, even with the right PIN after', async () => {
  const at = await start();
  for (let i = 0; i < 5; i++) assert.equal((await post(at, 'ring', { ...ask, pin: '111111' })).status, 403);
  assert.equal((await post(at, 'ring', ask)).status, 429);
  assert.equal((await post(at, 'open', { pin: '482913' }, '8.8.8.8')).status, 200);
  clock += 16 * 60_000;
  assert.equal((await post(at, 'open', { pin: '482913' })).status, 200);
  assert.equal(voice.calls.length, 0);
});

test('a number that is not Indian is refused before anything is spent', async () => {
  const at = await start();
  for (const number of ['+12125550100', 'Bad', undefined]) assert.equal((await post(at, 'ring', { ...ask, number })).status, 400);
  assert.equal(voice.calls.length + speech.log.length, 0);
});

test('two taps ring once, and the daily cap holds', async () => {
  const at = await start({ DAILY_CALLS: '2' });
  const both = await Promise.all([post(at, 'ring', ask), post(at, 'ring', { ...ask, number: '+919876543210' })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(voice.calls.length, 1);
  assert.equal((await post(at, 'ring', { ...ask, number: '9876500000' })).status, 200);
  clock += 20 * 60_000;
  assert.equal((await post(at, 'ring', ask)).status, 429);
  assert.equal(voice.calls.length, 2);
});

test('what she says reaches the page while the call is going, and the reply reaches her', async () => {
  const at = await start();
  const { id } = await post(at, 'ring', ask);
  voice.state.status = ''; // Sarvam has no record of it yet
  const page = post(at, 'live', { id, after: 0 });
  const agent = post(at, 'turn', { call: keyOf(), said: 'నేను బాగున్నాను.' });
  assert.deepEqual(await page, { status: 200, state: 'talking', lines: ['నేను బాగున్నాను.'] });
  const mine = await post(at, 'say', { id, lang: 'te', elder: 'Ammamma', text: 'I will come home.' });
  assert.equal(mine.status, 200);
  assert.equal(mine.audio, undefined, 'the agent speaks, so no voice is paid for');
  const back = await agent;
  assert.equal(back.next, 'listen');
  assert.equal(back.say, mine.text);
  assert.deepEqual((await post(at, 'live', { id, after: 1 })).lines, [], 'a line is shown once');
});

test('a reply sent while she is talking waits for her to finish', async () => {
  const at = await start();
  const { id } = await post(at, 'ring', ask);
  const mine = await post(at, 'say', { id, lang: 'te', text: 'One more thing.' });
  assert.equal((await post(at, 'turn', { call: keyOf(), said: 'సరే' })).say, mine.text);
});

test('she is asked to wait, and a call nobody answers is closed politely', async () => {
  const at = await start();
  await post(at, 'ring', ask);
  const next = [];
  for (let i = 0; i < 4; i++) next.push(await post(at, 'turn', { call: keyOf(), said: i ? '' : 'హలో' }));
  assert.deepEqual(next.map((r) => r.next), ['wait', 'wait', 'wait', 'end']);
  assert.ok(next.every((r) => r.say));
});

test('hanging up lets the agent say goodbye, and ends the call at once', async () => {
  const at = await start();
  const { id } = await post(at, 'ring', ask);
  const agent = post(at, 'turn', { call: keyOf(), said: 'హలో' });
  await post(at, 'hangup', { id });
  assert.equal((await agent).next, 'end');
  assert.equal((await post(at, 'say', { id, lang: 'te', text: 'Wait' })).status, 409);
  await post(at, 'over', { call: keyOf() });
  assert.equal((await post(at, 'live', { id, after: 1 })).state, 'answered');
  assert.equal((await post(at, 'ring', ask)).status, 200, 'she can be rung again once it is over');
});

test('the page and the agent cannot use each other’s key', async () => {
  const at = await start();
  const r = await post(at, 'ring', ask);
  assert.ok(!JSON.stringify(r).includes(keyOf()));
  assert.equal((await post(at, 'turn', { call: r.id, said: 'x' })).status, 404);
  assert.equal((await post(at, 'live', { id: keyOf() })).status, 404);
  for (const call of [undefined, '', 'nope']) assert.equal((await post(at, 'turn', { call, said: 'x' })).status, 404);
});

test('if nothing arrived during the call, her words come from Sarvam’s record of it', async () => {
  const at = await start();
  const { id } = await post(at, 'ring', ask);
  voice.state.ended = false;
  assert.equal((await post(at, 'live', { id })).state, 'calling');
  voice.state.ended = true;
  assert.equal((await post(at, 'live', { id })).state, 'calling', 'asks Sarvam at most every 15 seconds');
  assert.equal(voice.state.reads, 1);
  clock += 16_000;
  const r = await post(at, 'live', { id });
  assert.equal(r.state, 'answered');
  assert.equal(r.said, voice.state.said.join(' '));
  assert.ok(!JSON.stringify(r).includes('+91'));
});

test('a missed call, an unknown call and a lost call are told apart', async () => {
  const at = await start();
  const a = await post(at, 'ring', ask);
  voice.state.status = 'no_answer';
  assert.equal((await post(at, 'live', { id: a.id })).state, 'missed');
  assert.equal((await post(at, 'live', { id: 'nope' })).status, 404);
  const b = await post(at, 'ring', ask);
  voice.state.status = '';
  clock += 16 * 60_000;
  assert.equal((await post(at, 'live', { id: b.id })).state, 'lost');
});

test('a failed request is never repeated, because it could ring twice', async () => {
  const at = await start();
  voice.state.hang = true;
  assert.equal((await post(at, 'ring', ask)).status, 504);
  assert.equal((await post(at, 'ring', ask)).status, 409, 'it may be ringing, so she is left alone');
  assert.equal(voice.calls.length, 1);
  voice.state.hang = false; voice.state.fail = 402;
  const r = await post(at, 'ring', { ...ask, number: '9876500000' });
  assert.equal(r.status, 503);
  assert.match(r.error, /credits/);
  voice.state.fail = 0;
  assert.equal((await post(at, 'ring', { ...ask, number: '9876500000' })).status, 200, 'a refused call does not block the next');
});
