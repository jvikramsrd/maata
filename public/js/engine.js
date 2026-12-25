// The fading engine. Pure functions, no network, no DOM: the same file runs in
// the browser and in the tests.
//
// Every word has p, our belief that the listener knows it. Evidence moves p.
// Time without calls pulls it back down. p alone decides whether the
// translator still says the word in English.

const DAY = 86_400_000;

export const START = { none: 0.12, some: 0.42, most: 0.72 };
export const CUTOFF = { paired: 0.4, faded: 0.7, owned: 0.92 };
export const MAX_FADED_PER_LINE = 2;

const FLOOR = 0.08;
const CEIL = 0.99;
const BASE_HALF_LIFE = 21; // days
const MAX_HALF_LIFE = 365;

// Chance of learning a word from one exposure while its meaning is available.
const LEARN = { heard: 0.1, paired: 0.18, tapped: 0.1 };

// How much more likely each observation is if the word is known than if not.
const RATIO = { kept: 1.5, tapped: 0.12, spoke: 12, claimed: 8 };

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const bayes = (p, ratio) => {
  const odds = (p / (1 - p)) * ratio;
  return clamp(odds / (1 + odds), FLOOR, CEIL);
};

export function createLearner(lang, level = 'none') {
  return { v: 1, lang, start: START[level] ?? START.none, words: {}, meter: [] };
}

export function halfLife(word) {
  return Math.min(MAX_HALF_LIFE, BASE_HALF_LIFE * 1.6 ** word.strength);
}

// Belief right now, after forgetting since the last time the word came up.
export function knows(word, now) {
  if (!word) return 0;
  const days = Math.max(0, (now - word.last) / DAY);
  const p = FLOOR + (word.p - FLOOR) * 2 ** (-days / halfLife(word));
  return Math.max(Math.min(word.p, FLOOR), p);
}

export function stage(p) {
  if (p >= CUTOFF.owned) return 'owned';
  if (p >= CUTOFF.faded) return 'faded';
  if (p >= CUTOFF.paired) return 'paired';
  return 'english';
}

export function meet(learner, info, now) {
  const id = info.native;
  if (!learner.words[id]) {
    learner.words[id] = {
      native: info.native, roman: info.roman, gloss: info.gloss,
      p: learner.start, strength: 0, seen: 0, first: now, last: now, spoke: 0,
    };
  }
  return learner.words[id];
}

// type: heard | paired | kept | tapped | spoke | claimed | judged
// judged takes { understood, misunderstood, unclear }, which sum to about 1.
export function observe(learner, id, type, now, probs) {
  const w = learner.words[id];
  if (!w) return null;
  let p = clamp(knows(w, now), FLOOR, CEIL);
  let ratio = RATIO[type] ?? 1;

  if (type === 'judged') {
    const u = probs?.understood ?? 0;
    const m = probs?.misunderstood ?? 0;
    const n = probs?.unclear ?? 0;
    // An unclear reply counts equally for both sides, so it changes nothing.
    ratio = clamp((u + n / 2 + 0.01) / (m + n / 2 + 0.01), 0.2, 5);
  }

  p = bayes(p, ratio);
  if (LEARN[type]) p = clamp(p + (1 - p) * LEARN[type], FLOOR, CEIL);

  if (type === 'heard' || type === 'paired') w.strength += 0.25;
  else if (ratio > 1.3) w.strength += 1;
  else if (ratio < 0.8) w.strength = Math.max(0, w.strength - 2);

  if (type === 'heard' || type === 'paired' || type === 'kept') w.seen += 1;
  if (type === 'spoke') w.spoke += 1;
  w.p = p;
  w.last = now;
  return w;
}

// chunks: [{ t: 'rice', word?: { native, roman, surface } }]
// Returns the line as the listener should get it. When every linked word is
// owned the translator stays silent and the original stands on its own. It does
// so only if those words are most of what she said, because a line with three
// unlinked words could be hiding something the listener needs.
export function renderLine(learner, chunks, now, said = '') {
  const linked = chunks.filter((c) => c.word);
  const plan = new Map();
  for (const c of linked) {
    const w = learner.words[c.word.native];
    const p = w ? knows(w, now) : learner.start;
    plan.set(c, { p, mode: stage(p) });
  }
  // Too many half-known words in one line loses the listener, so only the
  // strongest two are faded and the rest keep their English.
  [...plan.values()]
    .filter((x) => x.mode === 'faded')
    .sort((a, b) => b.p - a.p)
    .slice(MAX_FADED_PER_LINE)
    .forEach((x) => { x.mode = 'paired'; });

  const parts = chunks.map((c) => {
    const x = plan.get(c);
    return x ? { t: c.t, word: c.word, mode: x.mode, p: x.p } : { t: c.t, mode: 'plain' };
  });
  const spoken = said.split(/\s+/).filter(Boolean).length;
  const silent = linked.length >= 2 && linked.length >= spoken * 0.6 && [...plan.values()].every((x) => x.mode === 'owned');
  return { parts, silent };
}

export function lineShare(rendered) {
  const w = rendered.parts.filter((p) => p.word);
  if (rendered.silent) return 0;
  if (!w.length) return null;
  return w.filter((p) => p.mode === 'english' || p.mode === 'paired').length / w.length;
}

export function recordMeter(learner, rendered) {
  const share = lineShare(rendered);
  if (share !== null) learner.meter = [...learner.meter, share].slice(-8);
  return meter(learner);
}

// Share of her words that still need the translator, over the last few lines.
export function meter(learner) {
  const m = learner.meter;
  return m.length ? Math.round((100 * m.reduce((a, b) => a + b, 0)) / m.length) : 100;
}

const NO_SPACE_BEFORE = /^[,.!?;:’'”)…।]/;
export function join(pieces) {
  return pieces.map((s) => s.trim()).filter(Boolean).reduce(
    (out, s) => (out && !NO_SPACE_BEFORE.test(s) ? `${out} ${s}` : out + s), '');
}

// What Bulbul reads out. Indian words stay in their own script, because
// romanised text is mispronounced.
export function spokenText(rendered) {
  if (rendered.silent) return '';
  return join(rendered.parts.map((p) => {
    if (p.mode === 'plain' || p.mode === 'english') return p.t;
    if (p.mode === 'paired') return `${p.word.native}, ${p.t},`;
    return p.word.native;
  })).replace(/,\s*([,.!?])/g, '$1');
}

const strip = (s) => s.normalize('NFC').replace(/[\p{P}\p{S}\s]/gu, '');

// Indian languages add endings to the word itself (అన్నం, అన్నానికి), so compare
// stems. Short words must match exactly or they would match everything.
// What follows the stem must be a vowel sign or a case ending. Otherwise అన్నయ్య
// (brother) would count as అన్నం (rice).
const ENDING = /^(?:\p{M}|(?:తో|లో|కు|కి|ను|ని|కోసం)$)/u;
export function wordInText(native, text) {
  const w = strip(native);
  if (!w) return false;
  const stem = w.replace(/[\p{M}]+$/u, '');
  const letters = [...stem].filter((ch) => /\p{L}/u.test(ch)).length;
  return text.split(/\s+/).map(strip).some((tok) =>
    tok === w || (letters >= 2 && [...stem].length >= 3 && tok.startsWith(stem) && (tok === stem || ENDING.test(tok.slice(stem.length)))));
}

// People type vana or vaana. Words of three letters are left out, because पेट
// (pet, stomach) and कल (kal) look like English.
const short = (s) => s.toLowerCase().replace(/aa/g, 'a');
const latin = (text) => text.toLowerCase().split(/[^a-z]+/);

// Typed replies may use her words in Latin letters ("I had annam").
export function wordsSpoken(learner, text) {
  const typed = new Set(latin(text).map(short));
  return Object.values(learner.words)
    .filter((w) => wordInText(w.native, text) || (w.roman.length > 3 && typed.has(short(w.roman))))
    .map((w) => w.native);
}

// Puts those words back in their own script, so they are translated and
// pronounced properly.
export function restoreScript(learner, text) {
  return Object.values(learner.words).reduce(
    (s, w) => (/^[a-z]{4,}$/.test(w.roman) ? s.replace(new RegExp(`\\b${w.roman.replace(/aa/g, 'aa?')}\\b`, 'gi'), w.native) : s), text);
}

// Finds where in the recording she said the word.
export function findClip(surface, timings) {
  const s = strip(surface || '');
  if (!s || !timings?.length) return null;
  const hit = timings.find((w) => strip(w.text) === s)
    ?? timings.find((w) => strip(w.text).startsWith(s) || (strip(w.text).length > 2 && s.startsWith(strip(w.text))));
  if (!hit || hit.start == null || hit.end == null || hit.end <= hit.start) return null;
  return { start: Math.max(0, hit.start - 0.06), end: hit.end + 0.1 };
}

// What a call changed. before: the stage of every word when the call began.
export function stages(learner, now) {
  return new Map(Object.values(learner.words).map((w) => [w.native, stage(knows(w, now))]));
}
export function changes(learner, before, now) {
  const known = (s) => s === 'faded' || s === 'owned';
  const out = { met: [], freed: [], back: [] };
  for (const w of Object.values(learner.words)) {
    // A new word starts where the listener said they were, so it was never translated if they know most words.
    const was = before.get(w.native); const is = stage(knows(w, now));
    if (known(is) && !known(was ?? stage(learner.start))) out.freed.push(w);
    else if (!known(is) && known(was)) out.back.push(w);
    else if (!was) out.met.push(w);
  }
  return out;
}

export function slipping(learner, now) {
  return Object.values(learner.words)
    .filter((w) => w.p >= CUTOFF.faded && knows(w, now) < CUTOFF.faded)
    .sort((a, b) => knows(a, now) - knows(b, now));
}
