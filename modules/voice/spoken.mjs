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

export function intWords(n) {
  n = Math.round(Number(n));
  if (n === 0) return 'zero';
  if (n < 0) return `minus ${intWords(-n)}`;
  const out = [];
  for (const [v, name] of SCALES) if (n >= v) { out.push(`${under1000(Math.floor(n / v))} ${name}`); n %= v; }
  if (n) out.push(under1000(n));
  return out.join(' ');
}

export function numWords(s) {
  const [i, d] = String(s).replace(/,/g, '').split('.');
  const head = intWords(Number(i || 0));
  return d ? `${head} point ${d.split('').map((c) => ONES[Number(c)]).join(' ')}` : head;
}

const NOT_NOUN = new Set('is was are were in of to for and or out a an the at on by with instead that back down up from per each plus times then i we you he she they it into over under as if but so than'.split(' '));
const MAG = { k: 'thousand', thousand: 'thousand', m: 'million', mm: 'million', million: 'million', b: 'billion', bn: 'billion', billion: 'billion', t: 'trillion', trillion: 'trillion' };

export function speakable(text) {
  let s = String(text);
  s = s.replace(/\$(\d[\d,]*(?:\.\d+)?)(?:\s?(k|mm|m|bn|b|t|thousand|million|billion|trillion)\b)?(\+)?/gi, (all, num, mag, plus, at, whole) => {
    const n = num.replace(/,/g, '');
    const before = whole.slice(Math.max(0, at - 6), at), next = (whole.slice(at + all.length).match(/^\s([a-z]+)/i) || [])[1];
    const unit = /\b(a|an|this|that|the|my|your|our)\s$/i.test(before) && next && !NOT_NOUN.has(next.toLowerCase()) ? 'dollar' : 'dollars';
    let words;
    if (mag) words = `${numWords(n)} ${MAG[mag.toLowerCase()]} ${unit}`;
    else if (/\.\d{2}$/.test(n) && !/\.\d{3}/.test(n)) {
      const [d, c] = n.split('.');
      words = `${intWords(d)} ${Number(d) === 1 ? 'dollar' : 'dollars'}${Number(c) ? ` and ${intWords(c)} cents` : ''}`;
    } else words = `${numWords(n)} ${n === '1' ? 'dollar' : 'dollars'}`;
    return plus ? `more than ${words}` : words;
  });
  s = s.replace(/\b(\d+(?:\.\d+)?)x\b/gi, (_, n) => `${numWords(n)} times`);
  s = s.replace(/(\d[\d,]*(?:\.\d+)?)\s?%/g, (_, n) => `${numWords(n)} percent`);
  s = s.replace(/\b(\d[\d,]*)\+/g, (_, n) => `more than ${intWords(n.replace(/,/g, ''))}`);
  s = s.replace(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g, (n) => numWords(n));
  return s;
}
