export function clock(t) {
  const s = Math.max(0, Math.floor(t)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}

export function chapterLines(chapters, duration) {
  const list = [...(chapters || [])].filter((c) => c && String(c.title || '').trim()).sort((a, b) => a.t - b.t);
  const out = [];
  for (const c of list) {
    const t = out.length ? c.t : 0;
    if (out.length && (t - out[out.length - 1].t < 10 || duration - t < 10)) continue;
    out.push({ t, title: String(c.title).trim() });
  }
  return out.length >= 3 ? out.map((c) => `${clock(c.t)} ${c.title}`) : [];
}
