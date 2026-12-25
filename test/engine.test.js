import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../public/js/engine.js';
import { romanise } from '../public/js/roman.js';
import { weekly } from '../public/js/remind.js';

const DAY = 86_400_000;
const rice = { native: 'అన్నం', roman: 'annam', gloss: 'rice', surface: 'అన్నం' };
const village = { native: 'ఊరు', roman: 'ooru', gloss: 'village', surface: 'ఊరికి' };
const fest = { native: 'పండగ', roman: 'pandaga', gloss: 'festival', surface: 'పండక్కి' };
const chunks = [
  { t: 'Did you eat' }, { t: 'rice', word: rice }, { t: '? Come to the' },
  { t: 'village', word: village }, { t: 'for the' }, { t: 'festival', word: fest }, { t: '.' },
];
const learner = (p, words = [rice, village, fest]) => {
  const l = E.createLearner('te', 'none');
  for (const w of words) E.meet(l, w, 0).p = p;
  return l;
};

test('a new listener gets plain English', () => {
  const r = E.renderLine(E.createLearner('te', 'none'), chunks, 0);
  assert.equal(E.spokenText(r), 'Did you eat rice? Come to the village for the festival.');
  assert.equal(E.lineShare(r), 1);
});

test('hearing a word often enough moves it through every stage in order', () => {
  const l = learner(0.12, [rice]);
  const seen = [];
  for (let i = 0; i < 20; i++) {
    const s = E.stage(E.knows(l.words[rice.native], i * 60_000));
    if (seen.at(-1) !== s) seen.push(s);
    E.observe(l, rice.native, { english: 'heard', paired: 'paired' }[s] ?? 'kept', i * 60_000);
  }
  assert.deepEqual(seen, ['english', 'paired', 'faded', 'owned']);
});

test('paired words are said both ways', () => {
  const r = E.renderLine(learner(0.5), chunks, 0);
  assert.match(E.spokenText(r), /అన్నం, rice\?/);
});

test('no line hides more than two half-known words', () => {
  const r = E.renderLine(learner(0.8), chunks, 0);
  assert.equal(r.parts.filter((p) => p.mode === 'faded').length, 2);
  assert.equal(r.parts.filter((p) => p.mode === 'paired').length, 1);
});

test('the translator goes silent once every word is owned', () => {
  const r = E.renderLine(learner(0.97), chunks, 0);
  assert.equal(r.silent, true);
  assert.equal(E.spokenText(r), '');
  assert.equal(E.lineShare(r), 0);
});

test('tapping for help brings the English back', () => {
  const l = learner(0.75, [rice]);
  E.observe(l, rice.native, 'tapped', 0);
  assert.ok(E.knows(l.words[rice.native], 0) < E.CUTOFF.faded);
});

test('saying the word yourself is the strongest evidence', () => {
  const by = (type) => { const l = learner(0.5, [rice]); return E.observe(l, rice.native, type, 0).p; };
  assert.ok(by('spoke') > by('claimed'));
  assert.ok(by('claimed') > by('kept'));
  assert.ok(by('spoke') >= E.CUTOFF.owned);
});

test('an unclear reply leaves belief where it was', () => {
  const l = learner(0.75, [rice]);
  E.observe(l, rice.native, 'judged', 0, { understood: 0, misunderstood: 0, unclear: 1 });
  assert.ok(Math.abs(l.words[rice.native].p - 0.75) < 1e-9);
});

test('judged replies move belief in the right direction and are bounded', () => {
  const run = (probs) => { const l = learner(0.75, [rice]); return E.observe(l, rice.native, 'judged', 0, probs).p; };
  assert.ok(run({ understood: 0.95, misunderstood: 0.02, unclear: 0.03 }) > 0.75);
  const wrong = run({ understood: 0, misunderstood: 1, unclear: 0 });
  assert.ok(wrong < 0.75 && wrong > 0.3);
});

test('without calls, words slip and the translator comes back', () => {
  const l = learner(0.93, [rice]);
  assert.equal(E.stage(E.knows(l.words[rice.native], 0)), 'owned');
  assert.equal(E.stage(E.knows(l.words[rice.native], 60 * DAY)), 'english');
  assert.equal(E.slipping(l, 60 * DAY).length, 1);
});

test('well practised words last longer', () => {
  const weak = learner(0.93, [rice]); const strong = learner(0.93, [rice]);
  strong.words[rice.native].strength = 6;
  assert.ok(E.knows(strong.words[rice.native], 60 * DAY) > E.knows(weak.words[rice.native], 60 * DAY));
});

test('forgetting never raises belief', () => {
  for (const p of [0.08, 0.3, 0.7, 0.99]) {
    const l = learner(p, [rice]);
    let prev = 1;
    for (const d of [0, 1, 7, 30, 400]) {
      const k = E.knows(l.words[rice.native], d * DAY);
      assert.ok(k <= prev + 1e-12 && k <= p + 1e-12); prev = k;
    }
  }
});

test('words are recognised with their endings, not inside other words', () => {
  assert.ok(E.wordInText('అన్నం', 'నేను అన్నం తిన్నాను'));
  assert.ok(E.wordInText('పండగ', 'పండగకి వస్తాను'));
  assert.ok(!E.wordInText('అన్నం', 'అమ్మ వచ్చింది'));
  assert.ok(!E.wordInText('ఊరు', 'ఊరికే అన్నాను'));
  assert.ok(E.wordInText('खाना', 'मैंने खाना खाया'));
});

test('clips are found in the word timings', () => {
  const t = [{ text: 'అన్నం', start: 0.4, end: 0.9 }, { text: 'తిన్నావా?', start: 0.9, end: 1.5 }];
  const c = E.findClip('తిన్నావా', t);
  assert.ok(c.start < 0.9 && c.end > 1.5);
  assert.equal(E.findClip('లేదు', t), null);
  assert.equal(E.findClip('అన్నం', [{ text: 'అన్నం', start: null, end: null }]), null);
});

test('typed Latin spellings count as saying the word and go back to her script', () => {
  const l = learner(0.5);
  assert.deepEqual(E.wordsSpoken(l, 'I had Annam today'), [rice.native]);
  assert.deepEqual(E.wordsSpoken(l, 'plannam'), []);
  assert.equal(E.restoreScript(l, 'I had Annam today'), 'I had అన్నం today');
});

test('a line with too many unlinked words is never left untranslated', () => {
  const l = learner(0.97);
  assert.equal(E.renderLine(l, chunks, 0, 'అన్నం తిన్నావా? పండక్కి ఊరికి రా').silent, true);
  assert.equal(E.renderLine(l, chunks, 0, 'అన్నం తిన్నావా? పండక్కి ఊరికి రా, నాకు ఒంట్లో బాగాలేదు, భయంగా ఉంది').silent, false);
});

test('a longer word that only starts the same is not the word', () => {
  assert.ok(!E.wordInText('అన్నం', 'అన్నయ్య వచ్చాడు'));
  assert.ok(E.wordInText('అన్నం', 'అన్నానికి రండి'));
  assert.ok(E.wordInText('गाँव', 'गाँवों में'));
});

test('the end of a call says what it changed', () => {
  const l = learner(0.5, [rice, village]);
  E.observe(l, village.native, 'spoke', 0);
  const before = E.stages(l, 0);
  E.meet(l, fest, 0);
  E.observe(l, rice.native, 'spoke', 0);
  E.observe(l, village.native, 'tapped', 0);
  const c = E.changes(l, before, 0);
  assert.deepEqual([c.met, c.freed, c.back].map((x) => x.map((w) => w.roman)), [['pandaga'], ['annam'], ['ooru']]);
});

test('a word you were assumed to know is new, not newly learnt', () => {
  const l = E.createLearner('te', 'most');
  E.meet(l, rice, 0);
  const c = E.changes(l, new Map(), 0);
  assert.deepEqual([c.met.length, c.freed.length], [1, 0]);
});

test('the reminder repeats weekly, a week from now, with names made safe', () => {
  const ics = weekly({ id: 'x', elder: 'Ammamma, అమ్మమ్మ అమ్మమ్మ అమ్మమ్మ', url: 'http://localhost:3000/call?id=x' }, new Date(2026, 11, 28, 18, 41));
  assert.match(ics, /DTSTART:20270104T183000\r\n/);
  assert.match(ics, /RRULE:FREQ=WEEKLY/);
  assert.match(ics, /SUMMARY:Call Ammamma\\, /);
  assert.ok(ics.split('\r\n').every((x) => Buffer.byteLength(x) <= 75));
});

test('Latin spellings follow fixed rules', () => {
  const check = (script, list) => { for (const [w, r] of Object.entries(list)) assert.equal(romanise(w, script), r, w); };
  check('Telugu', { నిన్న: 'ninna', అన్నం: 'annam', కన్నా: 'kanna', ఊరు: 'ooru', పండగ: 'pandaga', ఎప్పుడు: 'eppudu', వాన: 'vaana', పచ్చడి: 'pachadi',
    గుడి: 'gudi', చెట్టు: 'chettu', బంగారం: 'bangaaram', ప్రసాదం: 'prasaadam', దుప్పటి: 'duppati', ఇల్లు: 'illu', చీర: 'cheera', అమ్మ: 'amma', ముద్దు: 'muddu', కుటుంబం: 'kutumbam' });
  check('Devanagari', { घर: 'ghar', खाना: 'khaana', बेटा: 'beta', कपड़ा: 'kapda', बिजली: 'bijli', मंदिर: 'mandir', चिट्ठी: 'chitthi', नींद: 'neend', सब्ज़ी: 'sabzi',
    मेहमान: 'mehmaan', सुबह: 'subah', बारिश: 'baarish', गर्मी: 'garmi', अचार: 'achaar', बहुत: 'bahut', त्योहार: 'tyohaar', लड्डू: 'laddoo', बच्चा: 'bacha', पानी: 'paani', माँ: 'maan' });
});

test('short words that look like English are not taken from typing', () => {
  const l = E.createLearner('hi', 'some');
  E.meet(l, { native: 'पेट', roman: 'pet', gloss: 'stomach' }, 0);
  E.meet(l, { native: 'वान', roman: 'vaana', gloss: 'rain' }, 0);
  assert.deepEqual(E.wordsSpoken(l, 'My pet likes vana'), ['वान']);
  assert.equal(E.restoreScript(l, 'My pet likes vana'), 'My pet likes वान');
});
