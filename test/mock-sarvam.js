// A stand-in for api.sarvam.ai. It refuses any request that does not match the
// published API reference (checked 24 Dec 2026), so a wrong field name fails here
// and not in front of a judge. It proves request shapes, not model quality.
import http from 'node:http';

const LANG = /^(bn|en|gu|hi|kn|ml|mr|od|pa|ta|te)-IN$/;
const only = (o, keys) => Object.keys(o).filter((k) => !keys.includes(k));

function wav(seconds = 0.4, hz = 330) {
  const n = Math.round(16000 * seconds); const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(5000 * Math.sin((2 * Math.PI * hz * i) / 16000)), 44 + i * 2);
  return b;
}
export const tone = wav;

export const LINE = 'కన్నా, అన్నం తిన్నావా? పండక్కి ఊరికి ఎప్పుడు వస్తావు?';
const link = (surface, native, english, kind) => ({ surface, native, english, kind });
export const GLOSS = {
  english: 'Darling, have you eaten your rice? When are you coming to the village for the festival?',
  links: [
    link('కన్నా', 'కన్నా', 'Darling', 'person'),
    link('అన్నం', 'అన్నం', 'rice', 'food'),
    link('ఎప్పుడు', 'ఎప్పుడు', 'When', 'question'),
    link('ఊరికి', 'ఊరు', 'to the village', 'place'),
    link('పండక్కి', 'పండగ', 'festival', 'time'),
  ],
};

export function createMock() {
  const log = [];
  const state = { fail: [], casual: false, gloss: GLOSS, wrong: [], verbs: [], broken: 0, unfaithful: 0, english: false, reply: 'Yes, I ate అన్నం. I will come in January.' };
  const server = http.createServer(async (req, res) => {
    const parts = []; for await (const p of req) parts.push(p);
    const raw = Buffer.concat(parts);
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    const bad = (m) => { log.push({ path: req.url, bad: m }); send(400, { error: { message: m, code: 'invalid_request_error', request_id: 'x' } }); };
    if (!req.headers['api-subscription-key']) return send(403, { error: { message: 'no key', code: 'invalid_api_key_error' } });
    if (state.fail.length) return send(state.fail.shift(), { error: { message: 'forced', code: 'x' } });

    if (req.url === '/speech-to-text') {
      const f = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData();
      const v = Object.fromEntries(f);
      const extra = only(v, ['file', 'model', 'mode', 'language_code', 'timestamp_granularity', 'keyterms', 'input_audio_codec']);
      if (extra.length) return bad(`unknown ${extra}`);
      if (v.model !== 'saaras:v4' || !['transcribe', 'translate', 'verbatim', 'translit', 'codemix'].includes(v.mode)) return bad('model or mode');
      if (!LANG.test(v.language_code)) return bad('language');
      if (v.keyterms && (JSON.parse(v.keyterms).length > 50)) return bad('keyterms');
      const seconds = (v.file.size - 44) / 32000;
      if (seconds > 30) return bad('audio longer than 30 s');
      log.push({ path: req.url, ...v, file: v.file.size });
      if (v.mode === 'codemix') return send(200, { request_id: 'x', transcript: state.reply, language_code: v.language_code });
      const w = LINE.split(' ');
      return send(200, { request_id: 'x', transcript: LINE, language_code: v.language_code,
        ...(v.timestamp_granularity === 'word' && { words: w.map((text, i) => ({ text, start: +(i * seconds / w.length).toFixed(3), end: +((i + 1) * seconds / w.length).toFixed(3) })) }) });
    }

    const b = JSON.parse(raw);
    log.push({ path: req.url, ...b });
    if (req.url === '/v2/chat/completions') {
      const extra = only(b, ['model', 'messages', 'temperature', 'max_tokens', 'reasoning_effort', 'response_format', 'top_p', 'stream']);
      if (extra.length) return bad(`unknown ${extra}`);
      if (b.model !== 'sarvam-105b' || !['none', 'low', 'medium', 'high', 'max'].includes(b.reasoning_effort)) return bad('model or effort');
      const js = b.response_format?.json_schema;
      if (!js?.schema || !/^[\w-]+$/.test(js.name)) return bad('schema');
      const out = js.name === 'gloss' ? state.gloss : { text: 'మీరు ఎలా ఉన్నారు?' };
      return send(200, { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(out) } }] });
    }
    if (req.url === '/v2/systemone') {
      if (only(b, ['model', 'state', 'questions']).length || b.model !== 'sarvam-prism' || !Object.keys(b.questions ?? {}).length) return bad('body');
      const answers = {};
      for (const [k, q] of Object.entries(b.questions)) {
        if (q.type === 'noul') {
          if (q.criteria && only(q.criteria, ['true', 'false']).length) return bad('noul criteria');
          answers[k] = { type: 'noul', noul: k === 'fluent' ? (state.broken-- > 0 ? 0.05 : 0.95) : k === 'faithful' ? (state.unfaithful-- > 0 ? 0.4 : 0.95) : 0.95 };
        } else if (q.type === 'choice' && 'casual' in (q.criteria ?? {})) {
          const casual = state.casual ? 0.9 : 0.05;
          answers[k] = { type: 'choice', choice: casual > 0.5 ? 'casual' : 'respectful', confidence: 0.9, probabilities: { casual, respectful: 1 - casual, none: 0 } };
        } else if (q.type === 'choice' && 'verb' in (q.criteria ?? {})) {
          const verb = state.verbs.some((w) => q.instructions.includes(w)) ? 0.9 : 0.05;
          answers[k] = { type: 'choice', choice: verb > 0.5 ? 'verb' : 'noun', confidence: 0.9, probabilities: { verb, noun: 1 - verb, other: 0 } };
        } else if (q.type === 'choice' && 'none' in (q.criteria ?? {})) {
          // The meaning check: agrees with option m0 unless told the word is wrong.
          const no = state.wrong.some((w) => q.instructions.includes(w));
          const probabilities = Object.fromEntries(Object.keys(q.criteria).map((o) => [o, 0]));
          probabilities[no ? 'none' : 'm0'] = 1;
          answers[k] = { type: 'choice', choice: no ? 'none' : 'm0', confidence: 1, probabilities };
        } else if (q.type === 'choice' && Object.keys(q.criteria ?? {}).length >= 2) {
          answers[k] = { type: 'choice', choice: 'understood', confidence: 0.8, probabilities: { understood: 0.88, misunderstood: 0.02, unclear: 0.1 } };
        } else return bad('question');
      }
      return send(200, { model: b.model, answers, usage: { input_tokens: 1, output_tokens: 0 } });
    }
    if (req.url === '/translate') {
      if (only(b, ['input', 'source_language_code', 'target_language_code', 'mode', 'model', 'speaker_gender', 'output_script', 'numerals_format']).length) return bad('fields');
      if (!b.input || b.input.length > 1000 || b.model !== 'mayura:v1' || !LANG.test(b.target_language_code)) return bad('translate');
      if (!['formal', 'modern-colloquial', 'classic-colloquial', 'code-mixed'].includes(b.mode)) return bad('mode');
      return send(200, { request_id: 'x', translated_text: state.english && b.mode !== 'formal' ? 'నాకు job వచ్చింది' : 'తిన్నాను అమ్మమ్మా. జనవరిలో వస్తాను.', source_language_code: b.source_language_code });
    }
    if (req.url === '/text-to-speech') {
      if (only(b, ['text', 'language_code', 'model', 'speaker', 'pace', 'pitch', 'loudness', 'temperature', 'speech_sample_rate', 'output_audio_codec', 'enable_preprocessing', 'dict_id']).length) return bad('fields');
      if (!b.text || b.text.length > 2500 || !LANG.test(b.language_code)) return bad('text');
      if (!['bulbul:v3', 'bulbul:v4-flash'].includes(b.model) || !b.speaker) return bad('voice');
      if (b.model === 'bulbul:v4-flash' && !/^[a-z]+_[a-z]+_[a-z_]+$/.test(b.speaker)) return bad('speaker does not match model');
      return send(200, { request_id: 'x', audios: [wav().toString('base64')] });
    }
    return send(404, { error: { message: 'no such path' } });
  });
  return { server, log, state };
}
