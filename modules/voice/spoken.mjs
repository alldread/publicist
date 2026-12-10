/**
 * spoken.mjs: turn written money and multiples into the words a voice should say.
 * Text to speech voices stumble on "$200" or "$2M". The scripts the person reads keep their figures; only the
 * text sent to a voice (speak.mjs) goes through speakable().
 *   "$2,000,000" -> "two million dollars"      "$2.5M" -> "two point five million dollars"
 *   "$128.7 billion" -> "one hundred twenty eight point seven billion dollars"
 *   "$4K a month" -> "four thousand dollars a month"    "3.3x" -> "three point three times"
 *   "1,000+ deals" -> "more than one thousand deals"    "18%" -> "eighteen percent"
 * Years (a bare 1900 to 2099) are left alone; voices read those well.
 * Tests: node --test modules/voice/tests/
 */
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];

function under1000(n) {
  const out = [];
  if (n >= 100) { out.push(ONES[Math.floor(n / 100)], 'hundred'); n %= 100; }
  if (n >= 20) { out.push(TENS[Math.floor(n / 10)]); n %= 10; if (n) out.push(ONES[n]); }
  else if (n || !out.length) out.push(ONES[n]);
  return out.join(' ');
}

/** A whole number in words (no hyphens: "twenty eight"). */
export function intWords(n) {
  n = Math.round(Number(n));
  if (n === 0) return 'zero';
  if (n < 0) return `minus ${intWords(-n)}`;
  const out = [];
  for (const [v, name] of SCALES) if (n >= v) { out.push(`${under1000(Math.floor(n / v))} ${name}`); n %= v; }
  if (n) out.push(under1000(n));
  return out.join(' ');
}

/** "128.7" -> "one hundred twenty eight point seven"; digits after the point are read one by one. */
export function numWords(s) {
  const [i, d] = String(s).replace(/,/g, '').split('.');
  const head = intWords(Number(i || 0));
  return d ? `${head} point ${d.split('').map((c) => ONES[Number(c)]).join(' ')}` : head;
}

// words that can follow "the $2M" without it being "the two million dollar <thing>"
const NOT_NOUN = new Set('is was are were in of to for and or out a an the at on by with instead that back down up from per each plus times then i we you he she they it into over under as if but so than'.split(' '));
const MAG = { k: 'thousand', thousand: 'thousand', m: 'million', mm: 'million', million: 'million', b: 'billion', bn: 'billion', billion: 'billion', t: 'trillion', trillion: 'trillion' };

export function speakable(text) {
  let s = String(text);
  // money: $ then a number, an optional magnitude (K, M, B, million...), an optional plus
  s = s.replace(/\$(\d[\d,]*(?:\.\d+)?)(?:\s?(k|mm|m|bn|b|t|thousand|million|billion|trillion)\b)?(\+)?/gi, (all, num, mag, plus, at, whole) => {
    const n = num.replace(/,/g, '');
    // "a $2M listing" is said "a two million dollar listing": after a or an, with a word right behind it
    const before = whole.slice(Math.max(0, at - 6), at), next = (whole.slice(at + all.length).match(/^\s([a-z]+)/i) || [])[1];
    const unit = /\b(a|an|this|that|the|my|your|our)\s$/i.test(before) && next && !NOT_NOUN.has(next.toLowerCase()) ? 'dollar' : 'dollars';
    let words;
    if (mag) words = `${numWords(n)} ${MAG[mag.toLowerCase()]} ${unit}`;
    else if (/\.\d{2}$/.test(n) && !/\.\d{3}/.test(n)) {           // dollars and cents
      const [d, c] = n.split('.');
      words = `${intWords(d)} ${Number(d) === 1 ? 'dollar' : 'dollars'}${Number(c) ? ` and ${intWords(c)} cents` : ''}`;
    } else words = `${numWords(n)} ${n === '1' ? 'dollar' : 'dollars'}`;
    return plus ? `more than ${words}` : words;
  });
  // multiples: 3.3x, 5x, 100x (not inside words)
  s = s.replace(/\b(\d+(?:\.\d+)?)x\b/gi, (_, n) => `${numWords(n)} times`);
  // percents
  s = s.replace(/(\d[\d,]*(?:\.\d+)?)\s?%/g, (_, n) => `${numWords(n)} percent`);
  // 1,000+ and other plus counts
  s = s.replace(/\b(\d[\d,]*)\+/g, (_, n) => `more than ${intWords(n.replace(/,/g, ''))}`);
  // numbers with thousands commas ("2,132 businesses")
  s = s.replace(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g, (n) => numWords(n));
  return s;
}
