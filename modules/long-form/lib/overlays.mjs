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
      ...(o.kind === 'hook' ? { words: words.filter((x) => x.gi >= o.at && x.gi <= o.until).map((x) => ({ w: String(x.word), s: x.start, e: x.end })) } : {}) });
  }
  return out;
}
