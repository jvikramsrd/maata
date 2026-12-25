// Measures how well 105B links words, on scripts/eval-set.js.
//   npm run eval            the lines the prompt was tuned on
//   npm run eval -- --fresh lines written afterwards
// found: expected words that were linked. dropped: links the code refused
// because she had not said that word, or the script was wrong.
import { writeFile } from 'node:fs/promises';
import { createSarvam } from '../lib/sarvam.js';
import { gloss } from '../lib/talk.js';
import { LANGS } from '../public/js/langs.js';
import { SET, FRESH } from './eval-set.js';
import { join } from '../public/js/engine.js';

const s = createSarvam({ key: process.env.SARVAM_API_KEY, base: process.env.SARVAM_BASE_URL });
const stem = (w) => w.normalize('NFC').replace(/[\p{M}]+$/u, '');
const same = (a, b) => stem(a) === stem(b) || a.startsWith(stem(b)) || b.startsWith(stem(a));
const set = process.argv.includes('--fresh') ? FRESH : SET;
async function check([id, text, want]) {
  const t = Date.now();
  try {
    const g = await gloss(s, text, LANGS[id]);
    const got = g.chunks.filter((c) => c.word).map((c) => c.word);
    const found = want.filter((w) => got.some((x) => same(x.native, w))).length;
    return { id, text, english: join(g.chunks.map((c) => c.t)), want, got: got.map((x) => `${x.native}=${x.gloss}`), found, dropped: g.dropped, unsure: g.unsure, ms: Date.now() - t };
  } catch (e) { return { id, text, want, error: e.message, found: 0, dropped: 0, ms: Date.now() - t }; }
}
// Two at a time. More than that, or two evals at once, runs into the rate limit.
const rows = [];
const todo = set.entries();
await Promise.all(Array.from({ length: 2 }, async () => { for (const [i, line] of todo) rows[i] = await check(line); }));
for (const r of rows) console.log(`${r.found}/${r.want.length}  ${r.text}\n      ${r.error ?? r.english}${r.unsure ? '   [unsure]' : ''}\n      ${(r.got ?? []).join(', ')}`);
for (const id of Object.keys(LANGS)) {
  const r = rows.filter((x) => x.id === id);
  const sum = (k) => r.reduce((n, x) => n + x[k], 0);
  const want = r.reduce((n, x) => n + x.want.length, 0);
  const ms = r.map((x) => x.ms).sort((x, y) => x - y)[Math.floor(r.length / 2)];
  console.log(`\n${LANGS[id].name}: found ${sum('found')} of ${want} words in ${r.length} lines, ${sum('dropped')} links refused, ${r.filter((x) => x.error).length} errors, median ${ms} ms`);
}
await writeFile('eval-results.json', JSON.stringify(rows, null, 2));
console.log('\nRead every translation in eval-results.json yourself. This script only counts words.');
