// Checks every Sarvam API this app uses, for real, without a microphone.
// Bulbul says a Telugu line, Saaras hears it back, and it goes through the rest.
//   npm run smoke
import { createSarvam } from '../lib/sarvam.js';
import { gloss, judge, toElder } from '../lib/talk.js';
import { LANGS } from '../public/js/langs.js';
import { createLearner, renderLine, spokenText, findClip, meet } from '../public/js/engine.js';

const key = process.env.SARVAM_API_KEY;
if (!key) { console.error('Put your key in .env first (copy .env.example).'); process.exit(1); }
const s = createSarvam({ key, base: process.env.SARVAM_BASE_URL });
let failed = 0;
async function step(name, fn) {
  const t = Date.now();
  try { const r = await fn(); console.log(`ok    ${name}  ${Date.now() - t} ms`); return r; }
  catch (e) { failed++; console.log(`FAIL  ${name}  ${e.status ?? ''} ${e.message}`); return null; }
}

for (const [id, line, reply] of [
  ['te', 'కన్నా, అన్నం తిన్నావా? పండక్కి ఊరికి ఎప్పుడు వస్తావు?', 'Yes, I ate. How are you?'],
  ['hi', 'बेटा, खाना खाया? त्योहार पर गाँव कब आओगे?', 'Yes, I ate. How are you?'],
]) {
  const lang = LANGS[id];
  const voice = { language: lang.code, voice: process.env[`TTS_VOICE_${id.toUpperCase()}`] || lang.voice, model: process.env.TTS_MODEL || lang.ttsModel };
  console.log(`\n${lang.name}`);
  const audio = await step(`Bulbul says her line (${voice.voice})`, () => s.speak(line, { ...voice, codec: 'wav', rate: 16000 }));
  const heard = audio && await step('Saaras hears it', () => s.hear(Buffer.from(audio, 'base64'), { language: lang.code, timings: true }));
  if (heard) console.log(`      ${heard.text}\n      ${heard.words.length} word times`);
  const text = heard?.text || line;
  const g = await step('105B translates and links words', () => gloss(s, text, lang));
  if (g) {
    const words = g.chunks.filter((c) => c.word).map((c) => c.word);
    const l = createLearner(id, 'most');
    words.forEach((w) => meet(l, w, Date.now()));
    const mixed = spokenText(renderLine(l, g.chunks, Date.now()));
    console.log(`      ${g.chunks.map((c) => c.t).join(' ')}`);
    console.log(`      links: ${words.map((w) => `${w.roman}=${w.gloss}${findClip(w.surface, heard?.words) ? '' : ' (no clip)'}`).join(', ')}; dropped ${g.dropped}`);
    console.log(`      mixed: ${mixed}`);
    if (mixed) await step('Bulbul says the mixed line', () => s.speak(mixed, { ...voice, voice: process.env.TTS_VOICE_MIX || voice.voice }));
    if (words[0]) {
      const j = await step('Prism judges a reply', () => judge(s, { said: text, shown: mixed || text, reply: 'Yes, I had it with dal', words: words.slice(0, 3) }));
      if (j) console.log(`      ${JSON.stringify(j)}`);
    }
  }
  const e = await step('Mayura and Prism turn a reply into her language', () => toElder(s, reply, lang, lang.call));
  if (e) console.log(`      ${e.text}  (casual ${e.casual}, rewritten ${e.rewritten})`);
}
console.log(failed ? `\n${failed} step(s) failed.` : '\nEverything answered. Now read the lines above: are they right?');
process.exit(failed ? 1 : 0);
