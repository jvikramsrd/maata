// Scripted lines for the front page and the sample call. The words and replies
// are fixed, but the fading is computed by the same engine that runs real calls.
import { createLearner, meet, observe, renderLine, knows, stage } from './engine.js';

const w = (native, roman, gloss, surface = native) => ({ native, roman, gloss, surface });
const kanna = w('కన్నా', 'kanna', 'darling');
const annam = w('అన్నం', 'annam', 'rice');
const eppudu = w('ఎప్పుడు', 'eppudu', 'when');
const vaana = w('వాన', 'vaana', 'rain', 'వానలు');
const mamidi = w('మామిడికాయ', 'mamidikaya', 'mango');
const pachadi = w('పచ్చడి', 'pachadi', 'pickle');
const pandaga = w('పండగ', 'pandaga', 'festival', 'పండక్కి');
const ooru = (surface) => w('ఊరు', 'ooru', 'village', surface);
const c = (t, word) => (word ? { t, word } : { t });

export const HERO = {
  said: 'కన్నా, అన్నం తిన్నావా? పండక్కి ఊరికి ఎప్పుడు వస్తావు?',
  chunks: [c('Darling', kanna), c(', have you eaten your'), c('rice', annam), c('?'), c('When', eppudu),
    c('are you coming to the'), c('village', ooru('ఊరికి')), c('for the'), c('festival', pandaga), c('?')],
};

export const SAMPLE = [
  { said: 'కన్నా, అన్నం తిన్నావా?', chunks: [c('Darling', kanna), c(', have you eaten your'), c('rice', annam), c('?')],
    replies: ['Yes, I had annam and dal.', 'Not yet, I just got home.'] },
  { said: 'మామిడికాయ పచ్చడి పెట్టాను, నీ కోసం దాచాను.',
    chunks: [c('I made some'), c('mango', mamidi), c('pickle', pachadi), c(', and kept it aside for you.')],
    replies: ['Save the pachadi for me!', 'I miss your cooking.'] },
  { said: 'ఊళ్ళో వానలు బాగా పడుతున్నాయి.',
    chunks: [c('There is a lot of'), c('rain', vaana), c('in the'), c('village', ooru('ఊళ్ళో')), c('.')],
    replies: ['We have vaana here too.', 'Stay inside, okay?'] },
  { said: HERO.said, chunks: HERO.chunks,
    replies: ['I will come for the pandaga.', 'I will book tickets tonight.'] },
];

const DAY = 86_400_000;
export const WEEKS = 12;

// One call a week. How many times each word comes up in a call, and how often.
const HABIT = [
  // word, times per call, every n weeks, first week
  [kanna, 3, 1, 0], [annam, 2, 1, 0], [ooru('ఊరికి'), 3, 2, 0], [eppudu, 2, 1, 3], [pandaga, 3, 1, 6],
  [vaana, 1, 2, 0], [mamidi, 1, 2, 0], [pachadi, 1, 2, 0],
];

export function learnerAt(week) {
  const l = createLearner('te', 'none');
  for (let k = 0; k < week; k++) {
    for (const [word, times, every, first] of HABIT) {
      if (k < first || (k - first) % every) continue;
      for (let i = 0; i < times; i++) {
        const now = k * 7 * DAY + i * 60_000;
        meet(l, word, now);
        const s = stage(knows(l.words[word.native], now));
        if (s === 'english') observe(l, word.native, 'heard', now);
        else if (s === 'paired') observe(l, word.native, 'paired', now);
        else observe(l, word.native, 'judged', now, { understood: 0.6, misunderstood: 0.05, unclear: 0.35 });
      }
    }
  }
  return l;
}

export function heroAt(week, extraDays = 0) {
  const now = Math.max(0, week - 1) * 7 * DAY + 200_000 + extraDays * DAY;
  return renderLine(learnerAt(week), HERO.chunks, now, HERO.said);
}
