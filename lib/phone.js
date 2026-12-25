// Rings an ordinary phone through Sarvam Voice Agents and carries a conversation
// across it. After each thing she says, the agent hands her words to `heard` and
// waits. The grandchild sees them translated, answers, and the agent says that.
//
// Calls cost money and reach real people, so much of this file is refusals: only
// with the owner's PIN, only Indian numbers, one call at a time to each number,
// and a daily cap. A number is used for the call and never logged or sent back.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export class PhoneError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const NEEDED = ['VOICE_KEY', 'VOICE_ORG', 'VOICE_WORKSPACE', 'VOICE_AGENT', 'VOICE_AGENT_VERSION', 'VOICE_CONNECTION', 'VOICE_FROM', 'CALL_PIN'];
const LONGEST = 15 * 60_000; // no call is still going after this
const HOLDS = 4; // how many times she is asked to wait before the call is closed
const hash = (s) => createHash('sha256').update(String(s)).digest();
const secret = () => randomBytes(18).toString('base64url');

// "098765 43210", "+91 98765-43210" and "9876543210" are the same phone. Indian
// numbers only, which also keeps out premium lines abroad. Returns null if not one.
export function indian(typed) {
  const d = String(typed ?? '').replace(/[\s().-]/g, '').match(/^(?:\+91|0091|91(?=\d{10}$)|0)?([2-9]\d{9})$/);
  return d && `+91${d[1]}`;
}

export function createPhone({ env = {}, base = 'https://apps.sarvam.ai', now = Date.now, every = 15_000, hold = 20_000, poll = 10_000 }) {
  const missing = NEEDED.filter((k) => !env[k]);
  if (env.CALL_PIN && !/^\d{6,12}$/.test(env.CALL_PIN)) missing.push('CALL_PIN (6 to 12 digits)');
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
  function allow(typed) {
    const to = indian(typed);
    if (!to) throw new PhoneError(400, 'That is not an Indian phone number. Type all 10 digits.');
    if ([...calls.values()].some((c) => c.to === to && going(c))) throw new PhoneError(409, 'A call to that number is already going.');
    if (today().calls >= daily) throw new PhoneError(429, 'Today’s calls are used up.');
    return to;
  }

  // `lines` are what she hears while an answer is on its way, and at the end.
  async function ring({ number, language, opening, lines }) {
    const to = allow(number);
    for (const [k, c] of calls) if (now() - c.at > 86_400_000) calls.delete(k);
    // The browser knows the call by `id` and the agent by `key`. Neither can act as the other.
    const id = secret();
    const call = { to, key: secret(), lines, at: now(), checked: 0, attempt: null, result: null, said: [], replies: [], holds: 0, ending: false, agent: null, page: null };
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
            agent_variables: { call_key: call.key },
            app_overrides: { initial_bot_message: opening, initial_language_name: language },
          },
          user_config: { user_phone_number: to },
        }),
      });
      call.attempt = r.attempt_id;
      return id;
    } catch (e) {
      // Never tried again here. After a timeout nobody knows whether it rang, so
      // that number stays blocked until the call would be over.
      if (e.status === 504) throw new PhoneError(504, 'Sarvam did not answer, so that phone may still ring. Wait before trying again.');
      calls.delete(id);
      today().calls -= 1;
      if (e.status === 401 || e.status === 403) throw new PhoneError(503, 'Sarvam did not accept the Voice Agents key.');
      if (e.status === 402) throw new PhoneError(503, 'The Sarvam account is out of credits.');
      throw new PhoneError(502, 'Sarvam could not place the call.');
    }
  }

  const byId = (id) => {
    const call = calls.get(id);
    if (!call) throw new PhoneError(404, 'This call is no longer known here.');
    return call;
  };
  const byKey = (key) => {
    const call = [...calls.values()].find((c) => c.key === key);
    if (!call) throw new PhoneError(404, 'No such call.');
    return call;
  };

  // Waits until `wake` is called, the time is up, or the other side has gone.
  const until = (call, side, ms, gone) => new Promise((ok) => {
    call[side]?.(); // a newer request replaces the one still waiting
    const wake = () => { clearTimeout(timer); if (call[side] === wake) call[side] = null; ok(); };
    const timer = setTimeout(wake, ms);
    call[side] = wake;
    gone?.addEventListener('abort', wake, { once: true });
  });

  // The agent, after she has spoken. Answers with what to say to her and what to do next.
  async function heard(key, said, gone) {
    const call = byKey(key);
    if (said) { call.said.push(said); call.holds = 0; call.page?.(); }
    if (!call.replies.length && !call.ending) await until(call, 'agent', hold, gone);
    if (gone?.aborted) return {}; // nobody is there to say it, so it is kept
    const say = call.replies.splice(0).join(' ');
    if (call.ending) return { say: `${say} ${call.lines.bye}`.trim(), next: 'end' };
    if (say) { call.holds = 0; return { say, next: 'listen' }; }
    call.holds += 1;
    if (call.holds >= HOLDS) return { say: call.lines.bye, next: 'end' };
    return { say: call.lines.wait, next: 'wait' };
  }

  // The agent, when the call is over. Without this the page finds out from Sarvam's records.
  function over(key) {
    const call = byKey(key);
    if (call.said.length) call.result = { state: 'answered' };
    call.page?.();
    return {};
  }

  // The grandchild's answer, already in her language.
  function open(id) {
    const call = byId(id);
    if (!going(call) || call.ending) throw new PhoneError(409, 'That phone call has ended.');
    return call;
  }
  function say(id, text) {
    const call = open(id);
    call.replies.push(text);
    call.agent?.();
  }
  function hangup(id) {
    const call = byId(id);
    call.ending = true;
    call.agent?.();
    return {};
  }

  // What the page shows: everything she has said since line `after`, as soon as there is any.
  // state: calling, talking, missed, answered (it is over) or lost
  async function live(id, after = 0, gone) {
    const call = byId(id);
    const from = Math.max(0, Number(after) || 0);
    if (call.said.length <= from && !call.result) {
      check(call); // not awaited, so a slow answer from Sarvam cannot hold up her words
      if (!call.result) await until(call, 'page', poll, gone);
    }
    const lines = call.said.slice(from);
    if (call.result && call.said.length) return { state: 'answered', lines };
    return { ...(call.result ?? { state: call.said.length ? 'talking' : 'calling' }), lines };
  }

  async function check(call) {
    if (!call.result && !going(call)) call.result = { state: 'lost' };
    if (call.result || !call.attempt || now() - call.checked < every) return;
    call.checked = now();
    try {
      call.result ??= await look(call);
      if (call.result) call.page?.();
    } catch { /* Ask again next time. */ }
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

  return { ready, missing, unlock, allow, ring, open, heard, over, say, hangup, live };
}
