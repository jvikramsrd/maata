// Rings an ordinary phone through Sarvam Voice Agents. The agent gives her a
// message, asks for her answer, and the transcript comes back here.
//
// Calls cost money and reach real people, so this file is mostly refusals: only
// numbers the owner listed, only with the owner's PIN, one call at a time to each
// person, and a daily cap. A phone number is never sent to the browser.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export class PhoneError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const NEEDED = ['VOICE_KEY', 'VOICE_ORG', 'VOICE_WORKSPACE', 'VOICE_AGENT', 'VOICE_AGENT_VERSION', 'VOICE_CONNECTION', 'VOICE_FROM', 'CALL_PIN', 'CALL_NUMBERS'];
const E164 = /^\+[1-9]\d{7,14}$/;
const LONGEST = 15 * 60_000; // no call is still going after this
const hash = (s) => createHash('sha256').update(String(s)).digest();

// "Ammamma=+91..., Nani=+91..."
export function numbers(list = '') {
  const out = new Map();
  for (const part of list.split(',')) {
    const [name = '', number = ''] = part.split('=').map((s) => s.trim());
    const digits = number.replace(/[\s-]/g, '');
    if (name && E164.test(digits)) out.set(name, digits);
  }
  return out;
}

export function createPhone({ env = {}, base = 'https://apps.sarvam.ai', now = Date.now, every = 15_000 }) {
  const people = numbers(env.CALL_NUMBERS);
  const missing = NEEDED.filter((k) => !env[k]);
  if (env.CALL_PIN && !/^\d{6,12}$/.test(env.CALL_PIN)) missing.push('CALL_PIN (6 to 12 digits)');
  if (env.CALL_NUMBERS && !people.size) missing.push('CALL_NUMBERS (Name=+91...)');
  const ready = missing.length === 0;
  const daily = Number(env.DAILY_CALLS) || 10;

  const calls = new Map(); // by our own random id, so Sarvam's never leaves the server
  const wrong = new Map(); // failed PINs by address
  let day = { date: '', calls: 0, wrong: 0 };
  const today = () => {
    const date = new Date(now()).toISOString().slice(0, 10);
    if (day.date !== date) day = { date, calls: 0, wrong: 0 };
    return day;
  };

  async function sarvam(url, options) {
    let res;
    try {
      res = await fetch(base + url, {
        ...options, signal: AbortSignal.timeout(20_000),
        headers: { 'X-API-Key': env.VOICE_KEY, ...(options?.body && { 'Content-Type': 'application/json' }) },
      });
    } catch { throw new PhoneError(504, ''); }
    if (!res.ok) {
      // The body can repeat the phone number, so only the status is logged.
      console.error(`Voice Agents ${res.status} at ${url.split('?')[0].split('/').at(-1)}`);
      throw new PhoneError(res.status, '');
    }
    return res.json();
  }

  function unlock(pin, ip) {
    if (!ready) throw new PhoneError(503, 'Phone calls are not set up on this copy.');
    const recent = (wrong.get(ip) ?? []).filter((t) => now() - t < 15 * 60_000);
    if (recent.length >= 5 || today().wrong >= 100) throw new PhoneError(429, 'Too many wrong PINs. Try again later.');
    if (typeof pin === 'string' && timingSafeEqual(hash(pin), hash(env.CALL_PIN))) return;
    wrong.set(ip, [...recent, now()]);
    if (wrong.size > 5000) wrong.clear();
    today().wrong += 1;
    throw new PhoneError(403, 'That PIN is not right.');
  }

  const going = (c) => !c.result && now() - c.at < LONGEST;

  // Everything that can refuse a call, before anything is spent on it.
  function allow(name) {
    if (!people.has(name)) throw new PhoneError(400, 'That person is not on this copy’s list of numbers.');
    if ([...calls.values()].some((c) => c.name === name && going(c))) throw new PhoneError(409, `A call to ${name} is already going.`);
    if (today().calls >= daily) throw new PhoneError(429, 'Today’s calls are used up.');
  }

  async function ring({ name, language, opening }) {
    allow(name);
    for (const [k, c] of calls) if (now() - c.at > 86_400_000) calls.delete(k);
    const id = randomBytes(12).toString('base64url');
    const call = { name, at: now(), checked: 0, attempt: null, result: null };
    calls.set(id, call); // before the request, so a second tap cannot ring twice
    today().calls += 1;
    try {
      const r = await sarvam(`/api/outbounds/v1/orgs/${env.VOICE_ORG}/workspaces/${env.VOICE_WORKSPACE}/outbounds`, {
        method: 'POST',
        body: JSON.stringify({
          app_config: {
            app_id: env.VOICE_AGENT,
            app_version: Number(env.VOICE_AGENT_VERSION),
            connection_config: { connection_id: env.VOICE_CONNECTION, agent_phone_number: env.VOICE_FROM },
            app_overrides: { initial_bot_message: opening, initial_language_name: language },
          },
          user_config: { user_phone_number: people.get(name) },
        }),
      });
      call.attempt = r.attempt_id;
      return id;
    } catch (e) {
      // Never tried again here. After a timeout nobody knows whether it rang, so
      // that person stays blocked until the call would be over.
      if (e.status === 504) throw new PhoneError(504, `Sarvam did not answer, so ${name}’s phone may still ring. Wait before trying again.`);
      calls.delete(id);
      today().calls -= 1;
      if (e.status === 401 || e.status === 403) throw new PhoneError(503, 'Sarvam did not accept the Voice Agents key.');
      if (e.status === 402) throw new PhoneError(503, 'The Sarvam account is out of credits.');
      throw new PhoneError(502, 'Sarvam could not place the call.');
    }
  }

  // state: calling, missed, answered (with what she said), or lost
  async function result(id) {
    const call = calls.get(id);
    if (!call) throw new PhoneError(404, 'This call is no longer known here.');
    if (call.result) return call.result;
    if (!call.attempt || now() - call.checked < every) return { state: 'calling' };
    call.checked = now();
    try {
      const found = await look(call);
      if (found) call.result = found;
    } catch (e) { if (!(e instanceof PhoneError)) throw e; /* Ask again next time. */ }
    if (!call.result && !going(call)) call.result = { state: 'lost' };
    return call.result ?? { state: 'calling' };
  }

  async function look(call) {
    const at = `/api/analytics/v1/${env.VOICE_ORG}/${env.VOICE_WORKSPACE}/${env.VOICE_AGENT}`;
    const q = new URLSearchParams({
      start_datetime: new Date(call.at - 3_600_000).toISOString(),
      end_datetime: new Date(now() + 60_000).toISOString(),
      filter_conditions: JSON.stringify([{ field: 'attempt_id', operator: 'equals', value: call.attempt }]),
    });
    const a = (await sarvam(`${at}/attempts?${q}`)).items?.find((x) => x.attempt_id === call.attempt);
    if (!a?.connectivity_status) return null;
    if (a.connectivity_status !== 'connected') return { state: 'missed' };
    if (!a.end_datetime || !a.interaction_id) return null;
    if (a.ended_by === 'VOICEMAIL') return { state: 'missed' };
    const { messages = [] } = await sarvam(`${at}/transcripts/${encodeURIComponent(a.interaction_id)}`);
    if (!messages.length) return null; // not written yet
    const said = messages.filter((m) => m.role === 'user').sort((x, y) => x.turn_id - y.turn_id)
      .map((m) => m.content.trim()).filter(Boolean).join(' ');
    return { state: 'answered', said: said.slice(0, 1000) };
  }

  return { ready, missing, unlock, allow, ring, result, names: () => [...people.keys()] };
}
