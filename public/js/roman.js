// Spells a Telugu or Hindi word in Latin letters. These are fixed rules, so the
// spelling is always the same and never a model's guess. It follows how families
// text each other (annam, vaana, chitthi), not a scholarly scheme.
const TABLE = {
  Telugu: {
    from: 0x0c00,
    letters: 'క k ఖ kh గ g ఘ gh ఙ n చ ch ఛ chh జ j ఝ jh ఞ n ట t ఠ th డ d ఢ dh ణ n త t థ th ద d ధ dh న n ప p ఫ ph బ b భ bh మ m య y ర r ఱ r ల l ళ l వ v శ sh ష sh స s హ h',
    vowels: 'అ a ఆ aa ఇ i ఈ ee ఉ u ఊ oo ఋ ru ఎ e ఏ e ఐ ai ఒ o ఓ o ఔ au',
    signs: 'ా aa ి i ీ ee ు u ూ oo ృ ru ె e ే e ై ai ొ o ో o ౌ au',
    stop: '్', nasal: 'ంఁ', breath: 'ః',
  },
  Devanagari: {
    from: 0x0900,
    letters: 'क k ख kh ग g घ gh ङ n च ch छ chh ज j झ jh ञ n ट t ठ th ड d ढ dh ण n त t थ th द d ध dh न n प p फ ph ब b भ bh म m य y र r ल l ळ l व v श sh ष sh स s ह h',
    vowels: 'अ a आ aa इ i ई ee उ u ऊ oo ऋ ri ए e ऐ ai ऑ o ओ o औ au',
    signs: 'ा aa ि i ी ee ु u ू oo ृ ri े e ै ai ॉ o ो o ौ au',
    stop: '्', nasal: 'ंँ', breath: 'ः',
  },
};
const pairs = (s) => { const a = s.split(' '); return new Map(a.flatMap((k, i) => (i % 2 ? [] : [[k, a[i + 1]]]))); };
for (const t of Object.values(TABLE)) for (const k of ['letters', 'vowels', 'signs']) t[k] = pairs(t[k]);

export function romanise(word, script) {
  const t = TABLE[script];
  // [consonant, vowel] units. A vowel of null is the unwritten "a".
  const units = [];
  for (const ch of word.normalize('NFD')) {
    const last = units.at(-1);
    if (ch === '\u093c') { // the dot that turns ज into z, फ into f, and ड into the r-like d
      if (last) last.c = { j: 'z', ph: 'f' }[last.c] ?? last.c;
    } else if (t.letters.has(ch)) units.push({ c: t.letters.get(ch), v: null });
    else if (t.vowels.has(ch)) units.push({ c: '', v: t.vowels.get(ch) });
    else if (t.signs.has(ch) && last) last.v = t.signs.get(ch);
    else if (ch === t.stop && last) last.v = '';
    else if (t.nasal.includes(ch) && last) last.n = true;
    else if (ch === t.breath && last) last.h = true;
  }
  if (script === 'Devanagari') {
    // Hindi drops the unwritten "a" at the end of a word, and between two
    // syllables that both keep their vowel: कपड़ा is kapda.
    const end = units.at(-1);
    if (units.length > 1 && end.v === null && !end.n) end.v = '';
    for (let i = units.length - 2; i > 0; i--) {
      if (units[i].v === null && !units[i].n && units[i - 1].v !== '' && units[i + 1].v !== '') units[i].v = '';
    }
  }
  return units.map(({ c, v, n, h }, i) => {
    const next = units[i + 1];
    // Doubled letters: చ్చ is ch, not chch, and ट्ठ is tth.
    const own = v === '' && c.length > 1 && c === next?.c ? '' : c;
    const vowel = v ?? 'a';
    const shown = !next && !n ? { aa: 'a', ee: 'i' }[vowel] ?? vowel : vowel;
    return own + (units.length === 1 ? vowel : shown) + (n ? (!next || /^[pbm]/.test(next.c) ? (script === 'Telugu' || next ? 'm' : 'n') : 'n') : '') + (h ? 'h' : '');
  }).join('');
}
