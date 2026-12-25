# Maata (మాట)

**A call translator that wants to be fired.**

You speak English. Your grandmother speaks Telugu. Maata translates between you, and stops translating each word once you know it. Stop calling, and the translator comes back.

![The same sentence after seven weekly calls: most of her words are no longer translated](docs/front.png)

**Try it: [maata-s50q.onrender.com](https://maata-s50q.onrender.com)**. The host sleeps when nobody is using it, so the first page can take a minute.

Built for the Sarvam Year-End Hackathon, track: Call Family More.

## Why

Translation apps let a grandchild and a grandparent talk, and guarantee they will always need the app. Language apps teach words nobody in the family says. Maata uses the calls themselves: the words you learn are the ones she uses, in her voice, and the only way to keep them is to call again.

## What happens in a call

1. She presses one big button and talks. No app, no login.
2. You hear her real voice, then the line in English with the words you know left in Telugu: *"Kanna, have you eaten your annam?"*
3. Lost? Tap a word for its meaning, and to hear the moment she said it.
4. You answer in English, mixed, or typed. She hears everyday, respectful Telugu.
5. The meter shows what share of her words still needs translating. When you own every word in a line, Maata says nothing at all.

When the call ends, Maata shows which words it stopped translating, and gives you a weekly calendar reminder to call again.

## Ringing an ordinary phone

She may have no smartphone. Maata can ring her normal phone, mobile or landline, through Sarvam Voice Agents. You type her number and a first message. An automated voice says who it is calling for and gives the message in her language. From then on each thing she says is translated on your page as the call goes on, with the words you are learning left in, and whatever you say or type back is said to her in her language.

It takes turns, like an interpreter: she hears "one moment" while you answer. This is off unless the server's owner sets it up, and every call needs the owner's PIN. Setup is in [docs/voice-agent.md](docs/voice-agent.md). It is tested against a stand-in for the Voice Agents API, and has not yet made a real call.

## Where each Sarvam model is used

| Model | Job | Code |
|---|---|---|
| Saaras v4 | Her speech with a time for every word, so each word can be cut out in her voice. Your mixed speech in `codemix` mode | `lib/sarvam.js` `hear` |
| Sarvam 105B | One natural translation, then the everyday words in it linked to what she said, in a strict JSON schema | `lib/talk.js` `gloss` |
| Sarvam Prism | Checks every translation and every word link before you see it. Judges whether your reply shows you understood. Catches replies too casual for a grandparent | `lib/talk.js` `verify`, `judge`, `toElder` |
| Mayura | Your reply in her language, with no English left in | `lib/talk.js` `toElder` |
| Bulbul v4 Flash | The mixed line for you, the full line for her | `lib/sarvam.js` `speak` |

## One model checks another

Teaching you a wrong word is the worst thing this app could do, so 105B is never trusted alone. In one extra request, about a tenth of a second, Prism answers:

- **Meaning.** Which word in the English line does her word mean? It is not told which one 105B proposed.
- **Kind.** Is it really not a verb?
- **Fluent.** Is this English, or a word-by-word translation?
- **Faithful.** Does it say the same thing she said?

A line that fails is translated again. If it still fails, Maata says the translation may be wrong and teaches nothing from it.

## How it decides to stop translating

The language model never decides that. It only links words. A small, tested engine (`public/js/engine.js`) keeps a probability that you know each word:

- **Evidence moves it.** Saying the word yourself counts most. Tapping for help counts strongly against. In between, Prism's probabilities for "understood", "misunderstood" and "unclear" are used directly as evidence, so an unclear reply changes nothing.
- **Time pulls it back.** Each word fades with a half-life that grows as you use it.
- **The probability picks the form.** *rice* with a small *annam*, then *annam* with a small *rice*, then *annam*. At most two half-known words are left untranslated in a line.

Code checks each link too: she really said the word, it is in the right script, and its meaning stands in the English line. The Latin spelling comes from fixed rules (`public/js/roman.js`), not from a model. Maata stays silent only when the words you own are most of what she said.

## Run it

Needs Node 20.12 or newer. There is nothing to install.

```sh
cp .env.example .env     # paste your key from https://indus.sarvam.ai
npm run smoke            # checks every Sarvam API for real, no microphone needed
npm run dev              # http://localhost:3000
```

Without a key the front page and the sample call still work.

```sh
npm test                 # engine, server and API request shapes
npm run eval             # how well words get linked, on 20 lines it was tuned on
npm run eval -- --fresh  # and on 13 lines written afterwards
npm run sample-audio     # makes the voice for the sample call
```

Browser tests: `node test/serve-mock.js`, then `python3 test/e2e.py` (needs Playwright and Chrome).

**Deploy:** the repo has a `Dockerfile` and a `render.yaml`. Set `SARVAM_API_KEY` on the host. `DAILY_REQUESTS` caps what a public link can spend. Phones only allow the microphone on `https`.

## How well it works

Measured on 25 December 2026 against the live API. The first version asked 105B for the sentence and the links in one step, and it translated word by word. The current one writes the whole sentence first.

| | Expected words linked | Example: పండక్కి ఇంటికి రా |
|---|---|---|
| First version, 20 lines | 21 of 34 | "to the festival home come" |
| Now, the same 20 lines | 31 of 34 | "Come home for the festival." |
| Now, 13 lines written afterwards | 19 of 28 (19 to 23 across four runs) | |

The median line takes 0.3 to 0.7 seconds to translate and check. These are small sets written for this project, answers vary a little from run to run, and a native speaker has not reviewed them yet. A missed word is only translated, never taught wrongly.

Two things we measured and dropped: giving Saaras her words as `keyterms` made it write "festival" as పండగ when you had said it in English, so Maata would have believed you knew the word. And Mayura's `modern-colloquial` mode told a grandmother "మీ knees ఎలా ఉన్నాయి?", so she now gets `classic-colloquial`, or `formal` if any English is left.

## Privacy

- Words and voice clips are stored in the grandchild's browser, and can be deleted there.
- Recordings pass through the server to Sarvam. The server never writes them to disk; one waiting for the other phone is held in memory for up to a day.
- She is told, in her language, that her voice is recorded before the button appears.
- Anyone with a call link can use it, so send it only to her.
- Phone calls are handled by Sarvam Voice Agents, which keeps its own transcript and recording. The call says at the start that it is automated and recorded. The number you type is kept in your browser so you need not type it again. The server uses it to place the call and does not store or log it.

## Limits

- Turns are up to 28 seconds. It takes turns and does not talk over people.
- Prism misses some wrong translations. In testing, a misheard "big rain" became "are you grown up?" and passed.
- Hindi verbs show the speaker's gender, and Mayura has to guess yours. In testing it chose the feminine form.
- Verbs are always translated, because they do not drop into English sentences cleanly.
- The starting probabilities and half-lives are sensible guesses, not fitted to real learners.
- Telugu and Hindi for now. A language is one entry in `public/js/langs.js`, read by a native speaker.

## Licences

Code: MIT. Fonts: Tiro, Anek and DSEG, all under the SIL Open Font License.
