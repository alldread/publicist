// Word numbers to seconds for the long video's second layer (its own file so splice-head.mjs can rebuild the overlays
// without a full render).
/**
 * The long video's second layer (the studio's LongOverlays.tsx): overlays.json items carry word numbers (gi, the transcript
 * index, so they survive a recut); this turns them into seconds on the cut. at = the word it lands on; until = the word it
 * leaves on (or hold = seconds); a phone's items land on their own words; a hook carries its words (HookType.tsx).
 */
export function overlaysFor(items, words, duration) {
  const tOf = (gi) => { const w = words.find((x) => x.gi === gi) || words.find((x) => x.gi > gi); return w ? w.start : null; };
  const out = [];
  for (const o of items) {
    const t0 = tOf(o.at);
    if (t0 == null) continue;
    const t1 = o.until != null ? (tOf(o.until) ?? t0 + 3) : t0 + (o.hold || 3);
    const { at, until, hold, ...rest } = o;
    out.push({ ...rest, t0: +(t0 + (o.delay || 0)).toFixed(3), t1: +Math.min(duration, t1 + (o.delay || 0)).toFixed(3),
      ...(o.items ? { items: o.items.map(({ at: a, ...it }) => ({ ...it, t: +(tOf(a) ?? t0).toFixed(3) })) } : {}),
      // the hook typed out behind the speaker (HookType.tsx): the words said from at to until, as cut, with their stops
      ...(o.kind === 'hook' ? { words: words.filter((x) => x.gi >= o.at && x.gi <= o.until).map((x) => ({ w: String(x.word), s: x.start, e: x.end })) } : {}) });
  }
  return out;
}
