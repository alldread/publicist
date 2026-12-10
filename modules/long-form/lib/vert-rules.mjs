// vert-rules.mjs: the maths of a vertical clip, in one place. vert.mjs cuts with it and vert-plan.mjs
// checks a planned clip with it, so the planner can never accept a clip the cutter would refuse.
//   node --test test/vert-plan.test.mjs

/** A word as the finder compares it: lower case, letters, digits, $ and % only. */
export const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9$% ]/g, '').replace(/\s+/g, ' ').trim();

/** The video's words, ready to search. */
export const normWords = (words) => words.map((w) => norm(w.word));

/** The index of the first word of a phrase in W (normWords), searched from `from`. Throws when it is not there. */
export function findPhrase(W, phrase, from = 0) {
  const p = norm(phrase).split(' ');
  for (let i = from; i <= W.length - p.length; i++) if (p.every((x, k) => W[i + k] === x)) return i;
  throw new Error(`not found in the video's words: "${phrase}"`);
}

/**
 * The stretch of the long video a range of words plays, words i to j: a breath of lead in before the first word (the
 * clip's own first word is on screen at frame 0: no empty first frame), out just after the last, never into the next word.
 * `first` is true for the clip's first range. Returns { t0, t1 } unrounded and seg, the rounded pair the plan stores.
 */
export function rangeSeg(words, i, j, first, duration) {
  const next = words[j + 1];
  const t0 = Math.max(0, words[i].start - (first ? 0.04 : 0.1)), t1 = Math.min(words[j].end + 0.22, next ? next.start - 0.02 : duration);
  return { t0, t1, seg: [+t0.toFixed(3), +Math.max(t1, words[j].end + 0.04).toFixed(3)] };
}

/** How many words a viewer has to read on a visual. */
export const visualWordCount = (v) => [v.text, v.sub, v.label, v.kicker, v.value, v.title, ...(v.items || []), ...(v.bars || []).flatMap((b) => [b.label, b.show]), v.left?.label, v.left?.value, v.right?.label, v.right?.value].filter(Boolean).join(' ').split(/\s+/).length;

/**
 * Time to read a visual (viewers need the time to read each one): 2.6 s at least, and
 * 1 s plus 0.3 s a word for longer ones.
 */
export const readNeed = (wordCount) => Math.max(2.6, 1 + 0.3 * wordCount);

/** The most visuals a minute a clip may carry (one every 4.5 s or slower). */
export const BUSY_PER_MIN = 13;
export const HOLD_DEFAULT = 3;

/** How vert.mjs finds a visual's words: the first place the phrase is said at or after `from` that is inside the clip. */
export function clipFinder(words, segs) {
  const W = normWords(words);
  const inClip = (i) => segs.some(([a, b]) => words[i].start >= a - 0.001 && words[i].start < b);
  const findIn = (phrase, from) => { let i = findPhrase(W, phrase, from); while (!inClip(i)) i = findPhrase(W, phrase, i + 1); return i; };
  return { W, inClip, findIn };
}

/**
 * Place a clip's own visuals on its ranges. `list` is the file format: { at: "<words>", end?: "<words>" | hold?: seconds,
 * kind, ..., ats?: ["<words>"] }. `at` and `end` are found by their words inside the clip's ranges, in order; a list's or
 * bars' `ats` (one phrase per row) become seconds after the start. A visual ends where `end` starts, or after `hold`
 * seconds (3 by default), and never runs past its range.
 * Returns { visuals (t0, t1 in the long video's time), short (one plain line per visual that cannot be read in its
 * time), total (the clip's seconds), perMin }.
 */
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
