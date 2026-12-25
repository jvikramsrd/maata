// Makes Ammamma's voice for the sample call. Run once, then commit public/audio.
//   npm run sample-audio
import { writeFile } from 'node:fs/promises';
import { createSarvam } from '../lib/sarvam.js';
import { SAMPLE } from '../public/js/sample.js';
import { LANGS } from '../public/js/langs.js';

const s = createSarvam({ key: process.env.SARVAM_API_KEY, base: process.env.SARVAM_BASE_URL });
const files = [];
for (const [i, line] of SAMPLE.entries()) {
  const audio = await s.speak(line.said, { language: 'te-IN', model: LANGS.te.ttsModel, voice: LANGS.te.voice, pace: 0.95 });
  await writeFile(new URL(`../public/audio/sample-${i + 1}.mp3`, import.meta.url), Buffer.from(audio, 'base64'));
  files.push(`/audio/sample-${i + 1}.mp3`);
  console.log(`sample-${i + 1}.mp3  ${line.said}`);
}
await writeFile(new URL('../public/audio/sample.json', import.meta.url), JSON.stringify(files) + '\n');
