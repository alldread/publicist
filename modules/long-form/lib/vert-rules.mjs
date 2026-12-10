export const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9$% ]/g, '').replace(/\s+/g, ' ').trim();

export const normWords = (words) => words.map((w) => norm(w.word));

export function findPhrase(W, phrase, from = 0) {
  const p = norm(phrase).split(' ');
  for (let i = from; i <= W.length - p.length; i++) if (p.every((x, k) => W[i + k] === x)) return i;
  throw new Error(`not found in the video's words: "${phrase}"`);
}

export function rangeSeg(words, i, j, first, duration) {
  const next = words[j + 1];
  const t0 = Math.max(0, words[i].start - (first ? 0.04 : 0.1)), t1 = Math.min(words[j].end + 0.22, next ? next.start - 0.02 : duration);
  return { t0, t1, seg: [+t0.toFixed(3), +Math.max(t1, words[j].end + 0.04).toFixed(3)] };
}

export const visualWordCount = (v) => [v.text, v.sub, v.label, v.kicker, v.value, v.title, ...(v.items || []), ...(v.bars || []).flatMap((b) => [b.label, b.show]), v.left?.label, v.left?.value, v.right?.label, v.right?.value].filter(Boolean).join(' ').split(/\s+/).length;

export const readNeed = (wordCount) => Math.max(2.6, 1 + 0.3 * wordCount);

export const BUSY_PER_MIN = 13;
export const HOLD_DEFAULT = 3;

export function clipFinder(words, segs) {
  const W = normWords(words);
  const inClip = (i) => segs.some(([a, b]) => words[i].start >= a - 0.001 && words[i].start < b);
  const findIn = (phrase, from) => { let i = findPhrase(W, phrase, from); while (!inClip(i)) i = findPhrase(W, phrase, i + 1); return i; };
  return { W, inClip, findIn };
}

export function placeVisuals(words, segs, list) {
  const { findIn } = clipFinder(words, segs);
  let cursor = 0;
  const short = [];
  const visuals = list.map((v) => {
    const { at, end, hold, ats, ...rest } = v;
    const i = findIn(at, cursor); cursor = i;
    const seg = segs.find(([a, b]) => words[i].start >= a - 0.001 && words[i].start < b);
    const t0 = Math.max(seg[0], words[i].start - 0.08);
    const t1 = Math.min(seg[1], end ? words[findIn(end, i + 1)].start - 0.1 : t0 + (hold || HOLD_DEFAULT));
    const said = visualWordCount(rest);
    const need = readNeed(said);
    if (t1 - t0 < need) short.push(`"${at}" is up ${(t1 - t0).toFixed(1)} s, needs ${need.toFixed(1)} s (${said} words)`);
    const out = { ...rest, t0: +t0.toFixed(3), t1: +t1.toFixed(3) };
    if (ats) out.at = rest.kind === 'versus' ? +(words[findIn(ats[0], i)].start - 0.08 - t0).toFixed(2) : ats.map((ph) => +Math.max(0, words[findIn(ph, i)].start - 0.08 - t0).toFixed(2));
    return out;
  });
  const total = segs.reduce((n, [a, b]) => n + (b - a), 0);
  return { visuals, short, total, perMin: total > 0 ? visuals.length / (total / 60) : 0 };
}
