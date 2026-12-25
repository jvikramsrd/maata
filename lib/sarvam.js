// Thin client for the Sarvam APIs this app uses. Plain fetch, so every request
// the app makes can be read here in one place.

export class SarvamError extends Error {
  constructor(status, message, where) {
    super(message);
    this.status = status;
    this.where = where;
  }
}

const RETRY = new Set([429, 500, 502, 503]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function createSarvam({ key, base = 'https://api.sarvam.ai', onRequest = () => {}, backoff = 400 }) {
  async function call(path, { json, form, timeout = 25_000, tries = 4 }) {
    for (let i = 1; ; i++) {
      onRequest(path);
      let res;
      try {
        res = await fetch(base + path, {
          method: 'POST',
          headers: { 'api-subscription-key': key, ...(json && { 'Content-Type': 'application/json' }) },
          body: json ? JSON.stringify(json) : form(),
          signal: AbortSignal.timeout(timeout),
        });
      } catch (e) {
        if (i < tries) { await wait(backoff * 2 ** i); continue; }
        throw new SarvamError(504, `No answer from Sarvam: ${e.message}`, path);
      }
      if (res.ok) return res.json();
      const body = await res.text();
      if (RETRY.has(res.status) && i < tries) { await wait(backoff * 2 ** i); continue; }
      let message = body.slice(0, 300);
      try { const j = JSON.parse(body); message = j.error?.message ?? j.message ?? message; } catch {}
      throw new SarvamError(res.status, message, path);
    }
  }

  return {
    // Saaras: speech to text. Up to 30 seconds of audio.
    async hear(wav, { language, mode = 'transcribe', timings = false }) {
      const form = () => {
        const f = new FormData();
        f.append('file', new Blob([wav], { type: 'audio/wav' }), 'turn.wav');
        f.append('model', 'saaras:v4');
        f.append('mode', mode);
        f.append('language_code', language);
        if (timings) f.append('timestamp_granularity', 'word');
        return f;
      };
      const r = await call('/speech-to-text', { form });
      return { text: (r.transcript ?? '').trim(), words: r.words ?? [] };
    },

    // Sarvam 105B with a strict JSON schema.
    async ask({ system, user, name, schema, effort = 'low' }) {
      const r = await call('/v2/chat/completions', {
        timeout: 45_000,
        json: {
          model: 'sarvam-105b',
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          temperature: 0.2,
          max_tokens: 4096,
          reasoning_effort: effort,
          response_format: { type: 'json_schema', json_schema: { name, schema, strict: true } },
        },
      });
      const c = r.choices?.[0];
      if (c?.finish_reason === 'length') throw new SarvamError(502, 'The model ran out of room', '/v2/chat/completions');
      try { return JSON.parse(c.message.content); }
      catch { throw new SarvamError(502, 'The model did not return JSON', '/v2/chat/completions'); }
    },

    // Sarvam Prism: questions answered with probabilities.
    async decide(state, questions) {
      const r = await call('/v2/systemone', { json: { model: 'sarvam-prism', state, questions } });
      return r.answers;
    },

    // Mayura: colloquial translation.
    async translate(input, { from, to, mode = 'modern-colloquial' }) {
      const r = await call('/translate', {
        json: { input: input.slice(0, 1000), source_language_code: from, target_language_code: to, mode, model: 'mayura:v1' },
      });
      return r.translated_text;
    },

    // Bulbul: text to speech. Returns base64 audio.
    async speak(text, { language, voice, model, pace = 1, codec = 'mp3', rate = 24000 }) {
      const r = await call('/text-to-speech', {
        json: {
          text: text.slice(0, 2500), language_code: language, model, speaker: voice, pace,
          speech_sample_rate: rate, output_audio_codec: codec, enable_preprocessing: true,
        },
      });
      return r.audios?.[0] ?? '';
    },
  };
}
