import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSarvam, SarvamError } from './lib/sarvam.js';
import { createRooms } from './lib/rooms.js';
import { createPhone, PhoneError } from './lib/phone.js';
import { gloss, judge, toElder } from './lib/talk.js';
import { LANGS } from './public/js/langs.js';

const PUBLIC = join(fileURLToPath(new URL('.', import.meta.url)), 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.json': 'application/json', '.png': 'image/png',
};
const PAGES = { '/': '/index.html', '/call': '/call.html', '/words': '/words.html' };
const MAX_BODY = 2_000_000; // 30 s of 16 kHz speech is 1.3 MB as base64

class BadRequest extends Error {}
const need = (ok, message) => { if (!ok) throw new BadRequest(message); };
const text = (v, max) => { need(typeof v === 'string' && v.trim() && v.length <= max, 'Missing or too long text'); return v.trim(); };

export function createApp({ key, base, daily = 1500, perMinute = 60, env = {}, backoff, phone: phoneOptions } = {}) {
  const rooms = createRooms();
  const phone = createPhone({ env, base: env.VOICE_BASE_URL || undefined, ...phoneOptions });
  const day = { date: '', used: 0 };
  const hits = new Map();
  const spoken = new Map(); // repeated lines, such as the sample call, are paid for once

  const sarvam = createSarvam({
    key, base, backoff,
    onRequest() {
      const today = new Date().toISOString().slice(0, 10);
      if (day.date !== today) Object.assign(day, { date: today, used: 0 });
      if (day.used >= daily) throw new SarvamError(402, 'daily limit', 'budget');
      day.used += 1;
    },
  });

  const voiceFor = (id) => {
    const l = LANGS[id];
    return { language: l.code, model: env.TTS_MODEL || l.ttsModel, voice: env[`TTS_VOICE_${id.toUpperCase()}`] || l.voice };
  };
  const mixVoice = (id) => ({ ...voiceFor(id), ...(env.TTS_VOICE_MIX && { voice: env.TTS_VOICE_MIX }) });
  const langOf = (b) => { need(Object.hasOwn(LANGS, b.lang), 'Unknown language'); return LANGS[b.lang]; };
  const wavOf = (b) => {
    need(typeof b.audio === 'string' && b.audio, 'Missing audio');
    const wav = Buffer.from(b.audio, 'base64');
    need(wav.length > 1000 && wav.subarray(0, 4).toString() === 'RIFF', 'Audio must be WAV');
    return wav;
  };

  // What the grandchild said or typed, put into her language.
  async function answer(b) {
    const lang = langOf(b);
    let said = b.text;
    if (b.audio) {
      // No keyterms on purpose. Given her words as hints, Saaras wrote "festival" as
      // పండగ, and the engine would have believed you said it.
      said = (await sarvam.hear(wavOf(b), { language: lang.code, mode: 'codemix' })).text;
      if (!said) return { said: '' };
    }
    said = text(said, 1000);
    const out = await toElder(sarvam, said, lang, String(b.elder ?? '').slice(0, 40));
    return { said, text: out.text, rewritten: out.rewritten };
  }

  // Each of these spends Sarvam credits.
  const api = {
    // Her voice: transcript in her own script, with the time of every word.
    async hear(b) {
      const lang = langOf(b);
      const r = await sarvam.hear(wavOf(b), { language: lang.code, timings: true });
      return { text: r.text, words: r.words };
    },
    async gloss(b) {
      const known = Array.isArray(b.known) ? b.known.slice(-60) : [];
      return gloss(sarvam, text(b.text, 1000), langOf(b), known.map((w) => text(w, 60)));
    },
    // English with her words inside it.
    async speak(b) {
      langOf(b);
      const id = `${b.lang} ${text(b.text, 1500)}`;
      if (!spoken.has(id)) {
        const audio = await sarvam.speak(b.text.trim(), mixVoice(b.lang));
        if (spoken.size >= 200) spoken.delete(spoken.keys().next().value);
        spoken.set(id, audio);
      }
      return { audio: spoken.get(id) };
    },
    // The grandchild's reply, spoken or typed, turned into her language and voice.
    async reply(b) {
      const out = await answer(b);
      return out.text ? { ...out, audio: await sarvam.speak(out.text, voiceFor(b.lang)) } : out;
    },
    async judge(b) {
      need(Array.isArray(b.words) && b.words.length > 0 && b.words.length <= 8, 'Bad words');
      const words = b.words.map((w) => ({ native: text(w.native, 60), roman: text(w.roman, 60), gloss: text(w.gloss, 60) }));
      return { words: await judge(sarvam, { said: text(b.said, 1000), shown: text(b.shown, 1500), reply: text(b.reply, 1000), words }) };
    },
  };

  // Ringing a real phone. The PIN is checked first, and nothing is translated for
  // a call that would be refused anyway.
  const line = {
    async open(b, ip) { phone.unlock(b.pin, ip); return {}; },
    async ring(b, ip) {
      phone.unlock(b.pin, ip);
      const lang = langOf(b);
      const young = text(b.young, 40);
      const message = text(b.message, 300);
      phone.allow(b.number);
      const out = await toElder(sarvam, message, lang, String(b.elder ?? '').slice(0, 40));
      return { id: await phone.ring({ number: b.number, language: lang.name, opening: lang.phone.ring(young, out.text), lines: lang.phone }), text: out.text };
    },
    // From the page, which knows the call's id.
    async live(b, ip, gone) { return phone.live(b.id, b.after, gone); },
    async say(b) {
      phone.open(b.id);
      const out = await answer(b);
      if (out.text) phone.say(b.id, out.text);
      return out;
    },
    async hangup(b) { return phone.hangup(b.id); },
    // From the voice agent, which knows the call's key.
    async turn(b, ip, gone) { return phone.heard(b.call, typeof b.said === 'string' ? b.said.trim().slice(0, 1000) : '', gone); },
    async over(b) { return phone.over(b.call); },
  };

  function limited(ip) {
    const now = Date.now();
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
    recent.push(now);
    hits.set(ip, recent);
    if (hits.size > 5000) hits.clear();
    return recent.length > perMinute;
  }

  async function body(req) {
    const parts = []; let size = 0;
    for await (const p of req) {
      size += p.length;
      need(size <= MAX_BODY, 'That recording is too long');
      parts.push(p);
    }
    try { return JSON.parse(Buffer.concat(parts).toString() || '{}'); } catch { throw new BadRequest('Bad JSON'); }
  }

  const json = (res, status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer'); // call links are private
    res.setHeader('Content-Security-Policy', "default-src 'self'; media-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; frame-ancestors 'self' https://huggingface.co");

    if (path === '/api/status') return json(res, 200, { live: Boolean(key), phone: Boolean(key) && phone.ready });

    const room = path.match(/^\/api\/rooms(?:\/([\w-]{8,20})(?:\/(events|send|collected))?)?$/);
    if (room) {
      const [, id, what] = room;
      if (!id && req.method === 'POST') {
        if (limited(ipOf(req))) return json(res, 429, { error: 'Too many requests. Wait a minute.' });
        const b = await body(req);
        langOf(b);
        // A returning grandchild reopens the same room, so her link never changes.
        need(b.id === undefined || /^[\w-]{12}$/.test(b.id), 'Bad room id');
        const made = rooms.create({ lang: b.lang, elder: text(b.elder, 40), young: text(b.young, 40) }, b.id);
        return made ? json(res, 200, { id: made }) : json(res, 503, { error: 'Every line is busy. Try again later.' });
      }
      const info = id && rooms.info(id);
      if (!info) return json(res, 404, { error: 'This call link has ended. Ask for a new one.' });
      if (!what) return json(res, 200, info);
      if (what === 'events') {
        const role = url.searchParams.get('role');
        need(role === 'young' || role === 'elder', 'Bad role');
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
        return rooms.join(id, role, res);
      }
      need(req.method === 'POST', 'Use POST');
      if (what === 'send' && limited(ipOf(req))) return json(res, 429, { error: 'Too many requests. Wait a minute.' });
      const b = await body(req);
      if (what === 'collected') { rooms.collected(id, b.role, Number(b.upTo) || 0); return json(res, 200, {}); }
      need(typeof b.audio === 'string' && b.audio, 'Missing audio');
      need(rooms.send(id, b.from, { audio: b.audio, text: typeof b.text === 'string' ? b.text.slice(0, 1000) : '' }), 'Bad sender');
      return json(res, 200, {});
    }

    const step = path.match(/^\/api\/phone\/(\w+)$/)?.[1];
    if (step) {
      if (!Object.hasOwn(line, step) || req.method !== 'POST') return json(res, 404, { error: 'Not found' });
      if (limited(ipOf(req))) return json(res, 429, { error: 'Too many requests. Wait a minute.' });
      const gone = new AbortController();
      res.on('close', () => gone.abort());
      return json(res, 200, await line[step](await body(req), ipOf(req), gone.signal));
    }

    const name = path.match(/^\/api\/(\w+)$/)?.[1];
    if (name) {
      if (!Object.hasOwn(api, name) || req.method !== 'POST') return json(res, 404, { error: 'Not found' });
      if (!key) return json(res, 503, { error: 'This copy has no Sarvam key, so live calls are off. The sample call still works.' });
      if (limited(ipOf(req))) return json(res, 429, { error: 'Too many requests. Wait a minute.' });
      return json(res, 200, await api[name](await body(req)));
    }

    const elder = /^\/e\/[\w-]{8,20}$/.test(path);
    const file = normalize(join(PUBLIC, elder ? '/elder.html' : PAGES[path] ?? decodeURIComponent(path)));
    if (!file.startsWith(PUBLIC)) return json(res, 404, { error: 'Not found' });
    try {
      const data = await readFile(file);
      res.writeHead(200, {
        'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': extname(file) === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(data);
    } catch { json(res, 404, { error: 'Not found' }); }
  }

  // Behind a host's proxy the last forwarded address is the one it vouches for.
  // Render has several proxies, so there the last one is Render's own and keeps
  // changing. Cloudflare stands in front of it and names the visitor itself.
  const ipOf = (req) => (env.RENDER && req.headers['cf-connecting-ip'])
    || req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress;

  return http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) return res.end();
      if (e instanceof BadRequest || e instanceof URIError) return json(res, 400, { error: e.message });
      if (e instanceof PhoneError) return json(res, e.status, { error: e.message });
      if (e instanceof SarvamError) {
        console.error(`Sarvam ${e.status} at ${e.where}: ${e.message}`);
        if (e.where === 'budget') return json(res, 503, { error: 'Today’s shared demo budget is used up. The sample call still works.' });
        if (e.status === 402) return json(res, 503, { error: 'The Sarvam account is out of credits.' });
        if (e.status === 401 || e.status === 403) return json(res, 503, { error: 'Sarvam did not accept this server’s key.' });
        return json(res, 502, { error: 'Sarvam did not answer. Try that again.' });
      }
      console.error(e);
      json(res, 500, { error: 'Something broke on the server. Try that again.' });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { process.loadEnvFile(); } catch { /* No .env file: use the real environment. */ }
  const key = process.env.SARVAM_API_KEY;
  const port = Number(process.env.PORT) || 3000;
  createApp({ key, base: process.env.SARVAM_BASE_URL, daily: Number(process.env.DAILY_REQUESTS) || 1500, env: process.env })
    .listen(port, () => console.log(`Maata is on http://localhost:${port}${key ? '' : ' (no key: sample call only)'}`));
}
