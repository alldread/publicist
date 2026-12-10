// beats.mjs: the planner's kit cards -> a stage beat plan (pure; test/beats.test.mjs).
// The shape is the studio's stage look (modules/studio/src/plan-core.js): beats that touch from 0 to the end, each with
// a layout and its kit items. The rules come from validatePlan and the first trial:
//   - a title stays up at least readSeconds of its words (one that left too soon "isn't on the screen for long enough to read")
//   - nothing sits still more than 6 s (the fast edit changes every 2 to 4 s); plain stretches alternate center/punch
//   - a set look keeps them in frame (title = back: the set drops back behind them); paper and ink cut out for a title
//   - a nudge (left/right) opens room beside them for an icon or a grid; a typed line sits over them on center

import { slideHold, spaceFullScreen } from './pace.mjs';

export const LOOK_STAGE = {
  studio: { preset: 'studio', style: 'set' }, loft: { preset: 'loft', style: 'set' }, gallery: { preset: 'gallery', style: 'set' },
  paper: { style: 'paper' }, ink: { style: 'ink' }, split: { style: 'split' },
};
export function readSecondsOf(n) { return Math.min(5, Math.max(2, +(0.5 + n / 4).toFixed(2))); }   // plan-core readSeconds by word count

const CARD_MAX = 3.6, TITLE_MAX = 5, PLAIN_MAX = 4, MIN_BEAT = 0.9;

function titleLayout(style) { return style === 'set' ? 'back' : style === 'split' ? 'split' : style === 'paper' || style === 'ink' ? 'out' : 'center'; }
// the YouTube video (Part C's Long composition, validateLongPlan): the look's kind decides what a title and a side card do
// (set and eighties: the set drops back; room and plain: a full screen panel; split: the left panel), plain stretches are
// one center beat (the punch ins come on their own, planPunches), and a typed line goes beside them, never over their face
const LONG_TITLE = { set: 'back', eighties: 'back', room: 'out', plain: 'out', split: 'split' };
export const LONG_KIND_OF = { studio: 'set', loft: 'set', gallery: 'set', paper: 'room', ink: 'room', split: 'split', fullframe: 'plain', letterbox: 'plain' };

/** Line breaks for a title: at most 3 words a line, lines as even as possible. breaks = clip word index ending a line. */
export function titleBreaks(from, to) {
  const n = to - from + 1;
  const lines = Math.ceil(n / 3);
  const per = Math.ceil(n / lines);
  const out = [];
  for (let k = from + per - 1; k < to; k += per) out.push(k);
  return out;
}
export const titleSize = (n) => (n <= 3 ? 140 : n <= 5 ? 120 : 104);

/** The clip word for a transcript word index: that word, or the next kept one after it (it was cut as an um).
 * Shorts can be reordered (a cold open), so this looks for the nearest index at or after, not the first in time. */
export function clipIndex(clipWords, gi, { before = false } = {}) {
  let best = -1, bestD = Infinity;
  clipWords.forEach((w, k) => { const d = before ? gi - w.gi : w.gi - gi; if (w.gi != null && d >= 0 && d < bestD) { bestD = d; best = k; } });
  return bestD <= 3 ? best : -1;
}

/**
 * cards: the planner's cards (transcript word indexes); clipWords: the short's words in clip time with gi.
 * Returns {beats, dropped} for a look's stage style.
 */
export function buildBeats(cards, clipWords, duration, { style = 'set', openTitle = true, long = false, kind = 'plain' } = {}) {
  const T = long ? LONG_TITLE[kind] || 'out' : titleLayout(style);
  const PLAIN = long ? Infinity : PLAIN_MAX, TMAX = long ? 6 : TITLE_MAX, CMAX = long ? 4 : CARD_MAX;
  const ev = [];
  for (const c of cards || []) {
    if (c.kind === 'title') {
      const a = clipIndex(clipWords, c.from); let b = clipIndex(clipWords, c.to, { before: true });
      if (a < 0 || b < a) continue;
      // a title reads in one go: it never runs across a jump cut, and is 7 words at most
      for (let k = a + 1; k <= b; k++) if (clipWords[k].br) { b = k - 1; break; }
      b = Math.min(b, a + 6);
      ev.push({ t: clipWords[a].start, kind: 'title', from: a, to: b, need: readSecondsOf(b - a + 1), ci: cards.indexOf(c) });
    } else {
      const k = clipIndex(clipWords, c.at);
      if (k < 0) continue;
      // a slide (the speaker's own deck) stays up as long as the YouTube formula gives its kind (pace.mjs slideHold)
      const need = c.kind === 'slide' ? slideHold({ kind: c.form, need: c.need, words: c.words }) : c.kind === 'type' ? readSecondsOf(String(c.text || '').split(/\s+/).length) : 1.4;
      ev.push({ t: Math.max(0, clipWords[k].start - 0.15), kind: c.kind, card: c, need, ci: cards.indexOf(c) });
    }
  }
  ev.sort((x, y) => x.t - y.t);
  // the formula: at least 4 s of their face between two full screen slides (the first one is shortened)
  if (long) spaceFullScreen(ev);
  // the opening: their first line as a title (the trial's first beat) unless a card already starts the clip
  if (openTitle && clipWords.length && !(ev[0] && ev[0].t < 0.6)) {
    let b = 0;
    while (b < clipWords.length - 1 && b < 6 && !clipWords[b + 1].br && !/[.?!,]$/.test(clipWords[b].word)) b++;
    if (b < 1 && clipWords.length > 1) b = 1;
    ev.unshift({ t: 0, kind: 'title', from: 0, to: b, need: readSecondsOf(b + 1) });
  }
  if (ev.length && ev[0].t < MIN_BEAT) ev[0].t = 0;
  // space them: each card gets its reading time; a card that cannot fit by the next word is dropped
  const kept = [], dropped = [];
  let free = 0;
  for (const e of ev) {
    const t = Math.max(e.t, free);
    if (t - e.t > 1.2 || t + Math.max(e.need, MIN_BEAT) > duration - 0.05) { dropped.push(e); continue; }
    kept.push({ ...e, t });
    free = t + e.need;
  }
  const beats = [];
  let side = 0;
  const push = (layout, t0, t1, items, ci) => { if (t1 - t0 > 0.01) beats.push({ layout, t0: +t0.toFixed(3), t1: +t1.toFixed(3), items, ...(ci != null && ci >= 0 ? { card: ci } : {}) }); };
  const plain = (t0, t1) => {
    // fill with center / punch pieces of at most PLAIN_MAX seconds (never shorter than MIN_BEAT)
    const n = Math.max(1, Math.ceil((t1 - t0) / PLAIN));
    for (let i = 0; i < n; i++) push(i % 2 ? 'punch' : 'center', t0 + ((t1 - t0) * i) / n, t0 + ((t1 - t0) * (i + 1)) / n, []);
  };
  if (!kept.length || kept[0].t > 0) plain(0, kept.length ? kept[0].t : duration);
  kept.forEach((e, i) => {
    const next = kept[i + 1] ? kept[i + 1].t : duration;
    const max = e.kind === 'slide' ? e.need : Math.max(e.need, e.kind === 'title' ? TMAX : CMAX);
    let end = Math.min(next, e.t + max);
    if (next - end < MIN_BEAT) end = next;   // a sliver after the card joins it
    if (end - e.t > (long ? 12 : 6)) end = e.t + (long ? 12 : 6);
    let layout, item;
    const sideLayout = () => ((long ? kind : style) === 'split' ? 'split' : side++ % 2 ? 'right' : 'left');
    if (e.kind === 'slide') { layout = 'out'; item = { kind: 'slide', src: e.card.src, at: 0 }; }
    else if (e.kind === 'title') { layout = T; item = { kind: 'title', from: e.from, to: e.to, breaks: titleBreaks(e.from, e.to), ...(long ? {} : { size: titleSize(e.to - e.from + 1) }), at: 0 }; }
    else if (e.kind === 'type') { layout = long ? sideLayout() : 'center'; item = { kind: 'type', text: String(e.card.text).slice(0, 40), at: 0.05 }; }
    else {
      layout = sideLayout();
      item = e.kind === 'icon'
        ? { kind: 'icon', icon: e.card.icon, label: String(e.card.label || '').slice(0, 24), gold: Boolean(e.card.gold), at: 0.05 }
        : { kind: 'grid', icons: e.card.icons.slice(0, 9), cols: e.card.icons.length > 4 ? 3 : 2, lit: Math.max(0, Math.min(e.card.icons.length - 1, Number(e.card.lit) || 0)), litAt: 0.5, at: 0 };
    }
    push(layout, e.t, end, [item], e.ci);
    if (next > end + 0.01) plain(end, next);
  });
  // a layout repeated back to back reads as nothing changing: merge plain repeats, leave card repeats (new card = change)
  const merged = [];
  for (const b of beats) {
    const p = merged[merged.length - 1];
    if (p && p.layout === b.layout && !p.items.length && !b.items.length && b.t1 - p.t0 <= PLAIN) p.t1 = b.t1;
    else merged.push({ ...b });
  }
  if (merged.length) { merged[0].t0 = 0; merged[merged.length - 1].t1 = +duration.toFixed(3); }
  return { beats: merged, dropped: dropped.map((d) => d.kind) };   // beats[].card = the planner card it shows (plan.mjs strips it)
}
