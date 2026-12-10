export const FORMULA = {
  eventsPerMin: 10.5,
  hookEventsPerMin: 13.6,
  faceOnly: [0.45, 0.85],
  fullMean: 2.8,
  besideMean: 4,
  faceGap: 4,
  maxStill: 6.5,
};

export const SLIDE_HOLD = { line: [2.5, 5], number: [3, 4], card: [3, 3.5], list: [3.5, 7], compare: [4, 6], math: [4, 8], cta: [3.5, 5] };
const readSeconds = (n) => Math.min(5, Math.max(2, 0.5 + n / 4));
export function slideHold(s) {
  const [lo, hi0] = SLIDE_HOLD[s.kind] || [2.5, 5];
  const hi = s.kind === 'line' && s.words ? Math.max(lo, readSeconds(s.words)) : hi0;
  return +Math.min(hi, Math.max(lo, Number(s.need) || hi)).toFixed(2);
}

export function jumpCuts(words) {
  const out = [];
  for (let k = 1; k < words.length; k++) {
    const a = words[k - 1], b = words[k];
    if (a.src == null || b.src == null) { if (b.br) out.push(b.start); continue; }
    if (Math.abs((b.src - a.src) - (b.start - a.start)) > 0.08 || a.file !== b.file) out.push(b.start);
  }
  return out;
}

const fullScreen = (b) => b.layout === 'out' || b.layout === 'back';
const onFace = (b) => !b.items.length && ['center', 'punch'].includes(b.layout);

export function planFraming({ words, beats, duration, introEnd = 2.4, hookEnd = 60, every = 4.5, hookEvery = 3, min = 2.2, max = 6.5 }) {
  const jumps = new Set(jumpCuts(words).map((t) => +t.toFixed(3)));
  const cands = [];
  for (let k = 1; k < words.length; k++) {
    const t = +words[k].start.toFixed(3);
    const gap = words[k].start - words[k - 1].end;
    const sentence = /[.?!]$/.test(words[k - 1].word);
    const comma = /[,;:]$/.test(words[k - 1].word);
    cands.push({ t, score: jumps.has(t) ? 1 : sentence ? 0.7 : gap >= 0.2 ? 0.4 : comma ? 0.3 : -0.6 });
  }
  const spans = [];
  for (const b of beats) {
    if (!onFace(b)) continue;
    const a = Math.max(b.t0, introEnd), e = Math.min(b.t1, duration - 0.3);
    if (e - a < 0.5) continue;
    const last = spans[spans.length - 1];
    if (last && Math.abs(last[1] - a) < 0.01) last[1] = e; else spans.push([a, e]);
  }
  const pieces = [];
  for (const [a, b] of spans) {
    let cur = a;
    while (b - cur > max || (b - cur > 2 * min && b - cur > (cur < hookEnd ? hookEvery : every) * 1.5)) {
      const want = cur + (cur < hookEnd ? hookEvery : every);
      let best = null, bestS = Infinity;
      for (const c of cands) {
        if (c.t < cur + min || c.t > Math.min(cur + max, b - min)) continue;
        const s = Math.abs(c.t - want) - c.score;
        if (s < bestS) { bestS = s; best = c.t; }
      }
      if (best == null) break;
      pieces.push([cur, best]); cur = best;
    }
    pieces.push([cur, b]);
  }
  const TIGHT = [{ z: 1.3 }, { z: 1.45 }, { z: 1.2, push: true }];
  const punches = [];
  let n = 0, k = 0;
  for (const [t0, t1] of pieces) {
    if (n++ % 2 === 1) { const f = TIGHT[k++ % TIGHT.length]; punches.push({ t0: +t0.toFixed(3), t1: +t1.toFixed(3), z: f.z, ...(f.push ? { push: true } : {}) }); }
  }
  return { punches, pieces: pieces.length };
}

export function spaceFullScreen(events) {
  const full = events.filter((e) => e.kind === 'slide').sort((a, b) => a.t - b.t);
  let tight = 0;
  for (let i = 0; i < full.length - 1; i++) {
    const e = full[i], nx = full[i + 1];
    if (nx.t - (e.t + e.need) >= FORMULA.faceGap) continue;
    e.need = +Math.max(2, Math.min(e.need, nx.t - FORMULA.faceGap - e.t)).toFixed(2);
    if (nx.t - (e.t + e.need) < FORMULA.faceGap) tight++;
  }
  return tight;
}

const SPOKEN_NUMBER = /^\$?\d[\d,.]*(%|[km]|x)?$|^(million|billion|percent|thousand|hundred)$/i;

export function paceReport({ beats, punches = [], words = [], duration, intro = false }) {
  const changes = new Set();
  const add = (t) => { if (t > 0.05 && t < duration - 0.05) changes.add(+t.toFixed(1)); };
  let prev = null;
  for (const b of beats) {
    const sig = `${b.layout}|${b.items.map((i) => `${i.kind}${i.src || i.icon || i.text || i.from || ''}`).join(',')}`;
    if (prev !== null && sig !== prev) add(b.t0);
    prev = sig;
  }
  for (const p of punches) { add(p.t0); add(p.t1); }
  if (intro) add(1.5);
  const times = [...changes].sort((a, b) => a - b);
  const hook = times.filter((t) => t < 60).length;
  let still = 0, at = 0;
  for (const t of [...times, duration]) { if (t - at > still) { still = t - at; } at = t; }
  let full = 0, faceOnly = 0, beside = 0, fullN = 0, besideN = 0;
  for (const b of beats) {
    const d = b.t1 - b.t0;
    if (fullScreen(b)) { full += d; fullN++; } else if (b.items.length) { beside += d; besideN++; } else faceOnly += d;
  }
  const shows = beats.filter((b) => b.items.length).map((b) => b.t0);
  const figures = words.filter((w) => SPOKEN_NUMBER.test(String(w.word).replace(/[.,!?;:]+$/, '')) && !/^(million|billion|thousand|hundred|percent)$/i.test(w.word));
  const shown = figures.filter((w) => shows.some((t) => t >= w.start - 2 && t <= w.start + 2)).length;
  const min = duration / 60;
  const r = {
    minutes: +min.toFixed(2),
    eventsPerMin: +(times.length / min).toFixed(1),
    hookEventsPerMin: +((hook / Math.min(1, min)) || 0).toFixed(1),
    secondsPerChange: +(duration / Math.max(1, times.length)).toFixed(1),
    longestStill: +still.toFixed(1),
    faceOnly: +(faceOnly / duration).toFixed(2),
    fullScreen: +(full / duration).toFixed(2),
    beside: +(beside / duration).toFixed(2),
    fullMean: +(full / Math.max(1, fullN)).toFixed(1),
    besideMean: +(beside / Math.max(1, besideN)).toFixed(1),
    punchesPerMin: +(punches.length / min).toFixed(1),
    figuresShown: figures.length ? +(shown / figures.length).toFixed(2) : null,
  };
  const misses = [];
  if (r.eventsPerMin < FORMULA.eventsPerMin * 0.8) misses.push(`${r.eventsPerMin} changes a minute (formula ${FORMULA.eventsPerMin})`);
  if (r.hookEventsPerMin < FORMULA.hookEventsPerMin * 0.8) misses.push(`hook ${r.hookEventsPerMin} a minute (formula ${FORMULA.hookEventsPerMin})`);
  if (r.longestStill > FORMULA.maxStill + 1) misses.push(`${r.longestStill} s with nothing changing (at most ${FORMULA.maxStill})`);
  if (r.faceOnly < FORMULA.faceOnly[0] || r.faceOnly > FORMULA.faceOnly[1]) misses.push(`face alone ${Math.round(r.faceOnly * 100)}% (formula ${FORMULA.faceOnly.map((x) => x * 100).join(' to ')}%)`);
  return { ...r, misses };
}
