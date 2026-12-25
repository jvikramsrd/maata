import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { numbers } from '../lib/phone.js';
import { createMock } from './mock-sarvam.js';
import { createVoiceMock, VOICE_ENV } from './mock-voice.js';

const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
const speech = createMock(); const voice = createVoiceMock(); const open = [speech.server, voice.server];
const fresh = { ...voice.state };
let base; let voiceBase; let clock;
const start = async (env = {}, more = {}) => {
  const s = createApp({ key: 'k', base, perMinute: 1000, backoff: 1, env: { ...VOICE_ENV, ...env }, phone: { base: voiceBase, now: () => clock }, ...more });
  open.push(s);
  return listen(s);
};
const post = async (at, step, body, ip = '9.9.9.9') => {
  const r = await fetch(`${at}/api/phone/${step}`, { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': ip } });
  return { status: r.status, ...(await r.json()) };
};
const ask = { pin: '482913', to: 'Ammamma', lang: 'te', elder: 'Ammamma', young: 'Kanna', message: 'I ate. How are your knees?' };

before(async () => { base = await listen(speech.server); voiceBase = await listen(voice.server); });
beforeEach(() => { voice.calls.length = 0; speech.log.length = 0; Object.assign(voice.state, fresh, { reads: 0 }); clock = Date.now(); });
after(() => open.forEach((s) => { s.closeAllConnections(); s.close(); }));

test('the list of numbers keeps only full international numbers', () => {
  assert.deepEqual([...numbers('Ammamma=+91 98765-43210, Nani 2=+919876500000, Bad=98765, =+919876500000')],
    [['Ammamma', '+919876543210'], ['Nani 2', '+919876500000']]);
});

test('calling stays off unless every setting is there and the PIN is long enough', async () => {
  for (const env of [{ VOICE_KEY: '' }, { CALL_PIN: '1234' }, { CALL_NUMBERS: 'Ammamma=98' }]) {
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

test('names are shown only with the PIN, and numbers never', async () => {
  const at = await start();
  assert.equal((await post(at, 'open', { pin: '000000' })).status, 403);
  const r = await post(at, 'open', { pin: '482913' });
  assert.deepEqual(r.names, ['Ammamma', 'Nani']);
  assert.ok(!JSON.stringify(r).includes('+91'));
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

test('a number that is not on the list is refused before anything is spent', async () => {
  const at = await start();
  for (const to of ['+911234567890', 'Bad', undefined]) assert.equal((await post(at, 'ring', { ...ask, to })).status, 400);
  assert.equal(voice.calls.length + speech.log.length, 0);
});

test('two taps ring once, and the daily cap holds', async () => {
  const at = await start({ DAILY_CALLS: '2' });
  const both = await Promise.all([post(at, 'ring', ask), post(at, 'ring', ask)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(voice.calls.length, 1);
  assert.equal((await post(at, 'ring', { ...ask, to: 'Nani' })).status, 200);
  clock += 20 * 60_000;
  assert.equal((await post(at, 'ring', ask)).status, 429);
  assert.equal(voice.calls.length, 2);
});

test('her answer comes back in her own words', async () => {
  const at = await start();
  const { id } = await post(at, 'ring', ask);
  voice.state.ended = false;
  assert.equal((await post(at, 'result', { id })).state, 'calling');
  voice.state.ended = true;
  assert.equal((await post(at, 'result', { id })).state, 'calling', 'asks Sarvam at most every 15 seconds');
  assert.equal(voice.state.reads, 1);
  clock += 16_000;
  const r = await post(at, 'result', { id });
  assert.equal(r.state, 'answered');
  assert.equal(r.said, voice.state.said.join(' '));
  assert.ok(!JSON.stringify(r).includes('+91'));
  assert.equal((await post(at, 'ring', ask)).status, 200, 'she can be rung again once it is over');
});

test('a missed call, an unknown call and a lost call are told apart', async () => {
  const at = await start();
  const a = await post(at, 'ring', ask);
  voice.state.status = 'no_answer';
  assert.equal((await post(at, 'result', { id: a.id })).state, 'missed');
  assert.equal((await post(at, 'result', { id: 'nope' })).status, 404);
  const b = await post(at, 'ring', ask);
  voice.state.status = '';
  clock += 16 * 60_000;
  assert.equal((await post(at, 'result', { id: b.id })).state, 'lost');
});

test('a failed request is never repeated, because it could ring twice', async () => {
  const at = await start();
  voice.state.hang = true;
  assert.equal((await post(at, 'ring', ask)).status, 504);
  assert.equal((await post(at, 'ring', ask)).status, 409, 'it may be ringing, so she is left alone');
  assert.equal(voice.calls.length, 1);
  voice.state.hang = false; voice.state.fail = 402;
  const r = await post(at, 'ring', { ...ask, to: 'Nani' });
  assert.equal(r.status, 503);
  assert.match(r.error, /credits/);
  voice.state.fail = 0;
  assert.equal((await post(at, 'ring', { ...ask, to: 'Nani' })).status, 200, 'a refused call does not block the next');
});
