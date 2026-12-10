import fs from 'node:fs';
import path from 'node:path';
import { MODULES, longFormSettings, houseRules, planCore, BRAND_STAGES, CUTOUT_LOOKS } from './core.mjs';

export const RULE = { GAPCUT: 0.30, LEAD: 0.08, TAIL: 0.12, TAILEND: 0.18, MINSEG: 0.5, FPS: 30 };
export const RULE_LONG = { GAPCUT: 0.75, LEAD: 0.18, TAIL: 0.28, TAILEND: 0.35, MINSEG: 1.2, FPS: 30, SAFE_FILLERS: true,
  MINFILLER: 0.4,
  KEEP_REPEATS: true,
  JOIN_KEEP: 0.6,
  JOIN_PAD: 0.15 };
const PAIRS = [['you', 'know'], ['i', 'mean']];
const FUNC = new Set(['that', 'the', 'a', 'i', 'we', 'if', 'to', 'and', 'you', 'it', 'in', 'of', 'is', 'was', 'so', 'they', 'he', 'she', 'be', 'for', 'on', 'at', 'my', 'your', 'this', 'there', 'then']);
export const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9%$']/g, '');

export function tightenWindow(s, e, words, fillers = [], rule = RULE) {
  const ws = words.filter((x) => x.start >= s - 0.03 && x.end <= e + 0.06).map((x) => ({ ...x, keep: true }));
  for (let i = 0; i < ws.length && !rule.KEEP_REPEATS; i++) {
    const n = norm(ws[i].word);
    for (const [a, b] of PAIRS) if (n === a && ws[i + 1] && norm(ws[i + 1].word) === b && ws[i].keep) { ws[i].keep = false; ws[i + 1].keep = false; }
    if (ws[i + 1] && n && n === norm(ws[i + 1].word) && FUNC.has(n) && ws[i].keep) ws[i].keep = false;
  }
  const regions = [];
  for (const f of fillers) {
    if (!(f.start >= s && f.end <= e)) continue;
    if (rule.MINFILLER && f.end - f.start < rule.MINFILLER) continue;
    if (rule.SAFE_FILLERS && words.some((x) => x.start < f.end - 0.04 && x.end > f.start + 0.04)) continue;
    regions.push({ a: f.start, b: f.end });
  }
  for (const w of ws) if (!w.keep) regions.push({ a: w.start - 0.03, b: w.end + 0.03 });
  regions.sort((x, y) => x.a - y.a);
  const kept = ws.filter((w) => w.keep);
  const segs = [];
  let seg = null;
  for (const w of kept) {
    if (!seg) { seg = { a: Math.max(s, w.start - rule.LEAD), words: [w], filler: false }; continue; }
    const prev = seg.words[seg.words.length - 1];
    const between = regions.filter((r) => r.a >= prev.end - 0.05 && r.b <= w.start + 0.05);
    const gap = w.start - prev.end;
    if (gap >= rule.GAPCUT || between.length) {
      seg.b = Math.min(prev.end + rule.TAIL, between.length ? between[0].a : Infinity);
      if (seg.b <= seg.a + 0.05) seg.b = Math.min(prev.end + 0.04, between.length ? between[0].a : prev.end + 0.04);
      seg.nextFiller = between.length > 0;
      segs.push(seg);
      seg = { a: Math.max(w.start - rule.LEAD, between.length ? between[between.length - 1].b : 0), words: [w], filler: between.length > 0 };
    } else seg.words.push(w);
  }
  if (seg) { seg.b = Math.min(e, seg.words[seg.words.length - 1].end + rule.TAILEND); segs.push(seg); }
  for (let i = 1; i < segs.length;) {
    const tiny = segs[i].b - segs[i].a < rule.MINSEG || segs[i - 1].b - segs[i - 1].a < rule.MINSEG;
    if (tiny && !segs[i].filler && !segs[i - 1].nextFiller) {
      segs[i - 1].b = segs[i].b; segs[i - 1].words.push(...segs[i].words); segs[i - 1].nextFiller = segs[i].nextFiller; segs.splice(i, 1);
    } else i++;
  }
  return segs.filter((g) => g.b - g.a > 0.02).map((g) => ({ a: +g.a.toFixed(3), b: +g.b.toFixed(3), words: g.words.map(({ keep, ...w }) => w), filler: g.filler }));
}

export function longWindows(keep, words, rule = RULE_LONG) {
  const merged = [];
  for (const r of keep) {
    const last = merged[merged.length - 1];
    if (last && r.from > last.to && words[r.from].file === words[last.to].file && words[r.from].start - words[last.to].end <= rule.JOIN_KEEP) last.to = r.to;
    else merged.push({ from: r.from, to: r.to });
  }
  return merged.map((r) => {
    const a = words[r.from], b = words[r.to], before = words[r.from - 1], after = words[r.to + 1];
    const pad = rule.JOIN_PAD || 0;
    const src0 = Math.max(a.start - pad, before && before.file === a.file && before.end <= a.start ? before.end + 0.02 : -Infinity, 0);
    const src1 = Math.min(b.end + pad, after && after.file === b.file && after.start >= b.end ? after.start - 0.02 : Infinity);
    return { file: a.file, src0: +src0.toFixed(3), src1: +src1.toFixed(3), from: r.from, to: r.to };
  });
}

export function snapFrames(segments, fps = RULE.FPS) {
  let outF = 0;
  return segments.map((g) => {
    const frames = Math.max(1, Math.round((g.src1 - g.src0) * fps));
    const s = { ...g, src1: +(g.src0 + frames / fps).toFixed(4), frames, out0: +(outF / fps).toFixed(4) };
    outF += frames;
    s.out1 = +(outF / fps).toFixed(4);
    return s;
  });
}

export function cutFromWindows(windows, wordsByFile, fillersByFile = {}, { fps = RULE.FPS, rule = RULE } = {}) {
  const pieces = [];
  for (const w of windows) {
    const words = wordsByFile[w.file] || [];
    for (const g of tightenWindow(w.src0, w.src1, words, fillersByFile[w.file] || [], rule)) pieces.push({ file: w.file, src0: g.a, src1: g.b, words: g.words });
  }
  const segs = snapFrames(pieces, fps);
  const out = [];
  segs.forEach((g, i) => {
    const prev = segs[i - 1];
    const jump = prev ? (prev.file !== g.file || Math.abs(g.src0 - prev.src1) > 1.0) : false;
    g.words.forEach((w, wi) => {
      const start = g.out0 + Math.max(0, w.start - g.src0), end = g.out0 + Math.min(g.src1 - g.src0, w.end - g.src0);
      out.push({ word: String(w.word).trim(), start: +start.toFixed(3), end: +Math.max(start + 0.01, end).toFixed(3), ...(jump && wi === 0 ? { br: true } : {}), file: g.file, src: +w.start.toFixed(3), ...(w.gi != null ? { gi: w.gi } : {}) });
    });
  });
  const duration = segs.length ? segs[segs.length - 1].out1 : 0;
  return { segments: segs.map(({ words, ...g }) => g), words: out, duration: +duration.toFixed(3) };
}

export function sourceToOut(segments, file, t) {
  let best = null;
  for (const g of segments) {
    if (g.file !== file) continue;
    if (t >= g.src0 && t <= g.src1) return +(g.out0 + (t - g.src0)).toFixed(3);
    if (g.src0 > t && (best === null || g.out0 < best)) best = g.out0;
  }
  return best;
}

export function rangeFromWords(words, from, to) {
  if (!(from >= 0 && to >= from && to < words.length)) throw new Error(`word range ${from} to ${to} is outside the transcript (0 to ${words.length - 1})`);
  return { src0: +words[from].start.toFixed(3), src1: +words[to].end.toFixed(3) };
}

export function assignCameras(segments, cams, { minShot = 4 } = {}) {
  if (cams.length < 2) return segments.map((g) => ({ ...g, cam: cams[0] }));
  let k = 0, shotStart = 0;
  return segments.map((g, i) => {
    const prev = segments[i - 1];
    const realCut = prev && (prev.file !== g.file || Math.abs(g.src0 - prev.src1) > 1.0);
    if (realCut && g.out0 - shotStart >= minShot) { k = (k + 1) % cams.length; shotStart = g.out0; }
    return { ...g, cam: cams[k] };
  });
}

export function chunkFrames(total, size) {
  const out = [];
  for (let f = 0; f < total; f += size) out.push([f, Math.min(total, f + size)]);
  if (out.length > 1 && out[out.length - 1][1] - out[out.length - 1][0] < size / 3) { const last = out.pop(); out[out.length - 1][1] = last[1]; }
  return out;
}

export function fillersInside(segments, file, fillers) {
  return fillers.filter((f) => segments.some((g) => g.file === file && (f.start + f.end) / 2 > g.src0 && (f.start + f.end) / 2 < g.src1));
}

export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (inverse ? 1 : -1);
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

export function xcorr(a, b) {
  let n = 1; while (n < a.length + b.length) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(a); br.set(b);
  fft(ar, ai); fft(br, bi);
  for (let i = 0; i < n; i++) { const r = ar[i] * br[i] + ai[i] * bi[i]; const im = ai[i] * br[i] - ar[i] * bi[i]; ar[i] = r; ai[i] = im; }
  fft(ar, ai, true);
  const zero = b.length - 1;
  const c = new Float64Array(a.length + b.length - 1);
  for (let k = -(b.length - 1); k < a.length; k++) c[k + zero] = ar[(k + n) % n];
  return { c, zero };
}

function zeroMean(x) {
  let m = 0; for (const v of x) m += v; m /= x.length || 1;
  const y = new Float64Array(x.length); for (let i = 0; i < x.length; i++) y[i] = x[i] - m;
  return y;
}

export function envelope(x, sr, rate = 100) {
  const step = Math.max(1, Math.round(sr / rate));
  const n = Math.floor(x.length / step);
  const e = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = i * step; j < (i + 1) * step; j++) s += Math.abs(x[j]); e[i] = s / step; }
  const d = new Float64Array(n);
  for (let i = 1; i < n; i++) d[i] = Math.max(0, e[i] - e[i - 1]);
  return d;
}

function peak(c, zero, lo, hi) {
  let best = -Infinity, at = 0;
  for (let k = Math.max(lo, -zero); k <= Math.min(hi, c.length - 1 - zero); k++) if (c[k + zero] > best) { best = c[k + zero]; at = k; }
  let s = 0, s2 = 0, n = 0;
  for (let k = Math.max(lo, -zero); k <= Math.min(hi, c.length - 1 - zero); k++) { if (Math.abs(k - at) < 5) continue; s += c[k + zero]; s2 += c[k + zero] ** 2; n++; }
  const mean = n ? s / n : 0, sd = n ? Math.sqrt(Math.max(1e-12, s2 / n - mean * mean)) : 1;
  return { at, value: best, z: (best - mean) / sd };
}

export function findOffset(a, b, sr, { maxLag = 600, envRate = 100 } = {}) {
  const ea = envelope(a, sr, envRate), eb = envelope(b, sr, envRate);
  const { c, zero } = xcorr(zeroMean(ea), zeroMean(eb));
  const L = Math.round(maxLag * envRate);
  const coarse = peak(c, zero, -L, L);
  const center = Math.round((coarse.at / envRate) * sr), win = Math.round(0.06 * sr);
  const za = zeroMean(a), zb = zeroMean(b);
  let best = -Infinity, at = center;
  const span = Math.min(za.length, zb.length, 20 * sr);
  for (let k = center - win; k <= center + win; k++) {
    let s = 0;
    const n0 = Math.max(0, -k), n1 = Math.min(zb.length, za.length - k, n0 + span);
    for (let n = n0; n < n1; n += 2) s += za[n + k] * zb[n];
    if (s > best) { best = s; at = k; }
  }
  return { offset: +(at / sr).toFixed(4), coarse: +(coarse.at / envRate).toFixed(3), confidence: +coarse.z.toFixed(2), synced: coarse.z >= 6 };
}

export function pcm16(buf) {
  const n = Math.floor(buf.length / 2), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = buf.readInt16LE(i * 2) / 32768;
  return x;
}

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

export const LOOK_STAGE = {
  studio: { preset: 'studio', style: 'set' }, loft: { preset: 'loft', style: 'set' }, gallery: { preset: 'gallery', style: 'set' },
  paper: { style: 'paper' }, ink: { style: 'ink' }, split: { style: 'split' },
};
export function readSecondsOf(n) { return Math.min(5, Math.max(2, +(0.5 + n / 4).toFixed(2))); }

const CARD_MAX = 3.6, TITLE_MAX = 5, PLAIN_MAX = 4, MIN_BEAT = 0.9;

function titleLayout(style) { return style === 'set' ? 'back' : style === 'split' ? 'split' : style === 'paper' || style === 'ink' ? 'out' : 'center'; }
const LONG_TITLE = { set: 'back', eighties: 'back', room: 'out', plain: 'out', split: 'split' };
const LONG_KIND_OF = { studio: 'set', loft: 'set', gallery: 'set', paper: 'room', ink: 'room', split: 'split', fullframe: 'plain', letterbox: 'plain' };

export function titleBreaks(from, to) {
  const n = to - from + 1;
  const lines = Math.ceil(n / 3);
  const per = Math.ceil(n / lines);
  const out = [];
  for (let k = from + per - 1; k < to; k += per) out.push(k);
  return out;
}
export const titleSize = (n) => (n <= 3 ? 140 : n <= 5 ? 120 : 104);

export function clipIndex(clipWords, gi, { before = false } = {}) {
  let best = -1, bestD = Infinity;
  clipWords.forEach((w, k) => { const d = before ? gi - w.gi : w.gi - gi; if (w.gi != null && d >= 0 && d < bestD) { bestD = d; best = k; } });
  return bestD <= 3 ? best : -1;
}

export function buildBeats(cards, clipWords, duration, { style = 'set', openTitle = true, long = false, kind = 'plain' } = {}) {
  const T = long ? LONG_TITLE[kind] || 'out' : titleLayout(style);
  const PLAIN = long ? Infinity : PLAIN_MAX, TMAX = long ? 6 : TITLE_MAX, CMAX = long ? 4 : CARD_MAX;
  const ev = [];
  for (const c of cards || []) {
    if (c.kind === 'title') {
      const a = clipIndex(clipWords, c.from); let b = clipIndex(clipWords, c.to, { before: true });
      if (a < 0 || b < a) continue;
      for (let k = a + 1; k <= b; k++) if (clipWords[k].br) { b = k - 1; break; }
      b = Math.min(b, a + 6);
      ev.push({ t: clipWords[a].start, kind: 'title', from: a, to: b, need: readSecondsOf(b - a + 1), ci: cards.indexOf(c) });
    } else {
      const k = clipIndex(clipWords, c.at);
      if (k < 0) continue;
      const need = c.kind === 'slide' ? slideHold({ kind: c.form, need: c.need, words: c.words }) : c.kind === 'type' ? readSecondsOf(String(c.text || '').split(/\s+/).length) : 1.4;
      ev.push({ t: Math.max(0, clipWords[k].start - 0.15), kind: c.kind, card: c, need, ci: cards.indexOf(c) });
    }
  }
  ev.sort((x, y) => x.t - y.t);
  if (long) spaceFullScreen(ev);
  if (openTitle && clipWords.length && !(ev[0] && ev[0].t < 0.6)) {
    let b = 0;
    while (b < clipWords.length - 1 && b < 6 && !clipWords[b + 1].br && !/[.?!,]$/.test(clipWords[b].word)) b++;
    if (b < 1 && clipWords.length > 1) b = 1;
    ev.unshift({ t: 0, kind: 'title', from: 0, to: b, need: readSecondsOf(b + 1) });
  }
  if (ev.length && ev[0].t < MIN_BEAT) ev[0].t = 0;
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
    const n = Math.max(1, Math.ceil((t1 - t0) / PLAIN));
    for (let i = 0; i < n; i++) push(i % 2 ? 'punch' : 'center', t0 + ((t1 - t0) * i) / n, t0 + ((t1 - t0) * (i + 1)) / n, []);
  };
  if (!kept.length || kept[0].t > 0) plain(0, kept.length ? kept[0].t : duration);
  kept.forEach((e, i) => {
    const next = kept[i + 1] ? kept[i + 1].t : duration;
    const max = e.kind === 'slide' ? e.need : Math.max(e.need, e.kind === 'title' ? TMAX : CMAX);
    let end = Math.min(next, e.t + max);
    if (next - end < MIN_BEAT) end = next;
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
  const merged = [];
  for (const b of beats) {
    const p = merged[merged.length - 1];
    if (p && p.layout === b.layout && !p.items.length && !b.items.length && b.t1 - p.t0 <= PLAIN) p.t1 = b.t1;
    else merged.push({ ...b });
  }
  if (merged.length) { merged[0].t0 = 0; merged[merged.length - 1].t1 = +duration.toFixed(3); }
  return { beats: merged, dropped: dropped.map((d) => d.kind) };
}

const core = (await planCore()) || {};
export const HAS_STUDIO = typeof core.validatePlan === 'function';
const HAS_LONG = true;
const CUT = CUTOUT_LOOKS;
if (typeof core.registerStages === 'function') core.registerStages(BRAND_STAGES);
for (const [name, s] of Object.entries(BRAND_STAGES)) { LOOK_STAGE[name] = s.style === 'set' ? { preset: name, style: 'set' } : { style: s.style }; LONG_KIND_OF[name] = s.style === 'set' ? 'set' : s.style === 'split' ? 'split' : 'room'; }

function checkPlanFor({ look, long, duration, words, beats, face }) {
  const ws = words.map(({ word, start, end, br }) => ({ word, start, end, ...(br ? { br: true } : {}) }));
  const bs = beats.map(({ card, ...b }) => b);
  if (long) {
    if (typeof core.validateLongPlan !== 'function') return [];
    const st = { plate: CUT.has(look) ? 'plate.png' : null, ...(face ? { faceX: face.x, faceY: face.y, ...(face.box ? { face: face.box } : {}) } : {}) };
    return core.validateLongPlan(core.normalizeLong({ format: 'long', slug: 'check', base: 'base.mp4', matte: CUT.has(look) ? 'speaker.webm' : null, look, duration, fps: 30, words: ws, stage: st, beats: bs, sounds: [] }));
  }
  if (!HAS_STUDIO) return [];
  const st = LOOK_STAGE[look] || { style: 'paper' };
  return core.validatePlan(core.normalizePlan({ slug: 'check', base: 'base.mp4', matte: 'speaker.webm', duration, fps: 30, look: 'stage', hook: { text: '' }, words: ws, stage: { ...st, plate: 'plate.png' }, beats: bs, sounds: [] }));
}

export function settleBeats({ cards, words, duration, look, long = false, face = null, openTitle = false }) {
  const st = LOOK_STAGE[look] || { style: 'paper' };
  let cs = [...(cards || [])];
  const dropped = [];
  for (let round = 0; round < 8; round++) {
    const { beats } = buildBeats(cs, words, duration, { style: st.style, openTitle, long: long && HAS_LONG, kind: LONG_KIND_OF[look] || 'plain' });
    const errs = checkPlanFor({ look, long, duration, words, beats, face });
    if (!errs.length) return { beats, errs: [], dropped };
    const bad = new Set();
    for (const e of errs) {
      const m = e.match(/^beat(\d+)|^b(\d+)i\d+/);
      if (m) { const b = beats[Number(m[1] || m[2]) - 1]; if (b && b.card != null) bad.add(b.card); }
    }
    if (!bad.size) { if (openTitle) { openTitle = false; continue; } return { beats, errs, dropped }; }
    for (const i of bad) dropped.push({ card: cs[i], why: errs.find((e) => true) });
    cs = cs.filter((_, i) => !bad.has(i));
  }
  return { beats: [], errs: ['the beats would not settle'], dropped };
}

const KIT_ICONS = ['store', 'cart', 'receipt', 'bank', 'tag', 'box', 'people', 'doc', 'clock', 'coins', 'truck', 'chart', 'handshake', 'key', 'check', 'mic', 'message', 'messages', 'mail', 'wrench', 'monitor', 'nodes', 'search', 'megaphone', 'scissors', 'browser', 'bars', 'funnel', 'pen', 'refresh', 'bot', 'layers', 'idcard'];
export function kitIcons(file = path.join(MODULES, 'studio', 'src', 'youtube', 'kit', 'icons.ts')) {
  if (!fs.existsSync(file)) return KIT_ICONS;
  const src = fs.readFileSync(file, 'utf8');
  const body = src.slice(src.indexOf('ICONS'));
  const found = [...body.matchAll(/^\s{2}([a-z][a-z0-9]*)\s*:\s*\[/gm)].map((m) => m[1]);
  return found.length ? found : KIT_ICONS;
}

export const SHORT_MIN = 18, SHORT_MAX = 32, SHORT_CEILING = 40;
export const GATE = { c: 4, u: 4, e: 4, conf: 75 };
const settingsOf = (project) => project?.settings || longFormSettings({});

export function hookProblems(hook, clipText, look, settings = longFormSettings({})) {
  const errs = [];
  const h = String(hook || '').trim();
  if (!h) return ['hook is empty'];
  if ((h.split('*').length - 1) % 2) errs.push('hook has an unclosed *star*');
  const words = h.replace(/\*/g, ' ').toLowerCase().replace(/[^a-z0-9$%' ]/g, ' ').split(/\s+/).filter(Boolean);
  if (look === 'letterbox' && words.length > 6) errs.push(`hook is ${words.length} words; the letterbox look allows 6`);
  if (words.length > 12) errs.push(`hook is ${words.length} words; keep it under 12`);
  const said = new Set(String(clipText).toLowerCase().replace(/[^a-z0-9$%' ]/g, ' ').split(/\s+/));
  const own = words.filter((w) => said.has(w) || /^\d/.test(w) || w.startsWith('$')).length;
  if (words.length && own / words.length < 0.6) errs.push(`hook "${h}" is not in the speaker's own words (use the words said in the clip)`);
  if (settings.dashRe.test(h)) errs.push('hook has a hyphen or dash (the brand rule: none in written copy)');
  return errs;
}

export function formatTranscript(words, { marks = {} } = {}) {
  const lines = [];
  let cur = null;
  const flush = () => { if (cur) lines.push(cur); cur = null; };
  words.forEach((w, i) => {
    const prev = words[i - 1];
    const gap = prev && prev.file === w.file ? w.start - prev.end : Infinity;
    const endsSentence = prev && /[.?!]$/.test(prev.word);
    if (!cur || prev.file !== w.file || gap > 0.7 || (endsSentence && cur.n >= 6) || cur.n >= 40) {
      flush();
      cur = { file: w.file, t: w.start, first: i, n: 0, text: '' };
    }
    cur.text += `${cur.n % 6 === 0 ? `[${i}] ` : ''}${w.word} `;
    cur.n++; cur.last = i; cur.end = w.end;
  });
  flush();
  const out = [];
  let file = null;
  for (const l of lines) {
    if (l.file !== file) { file = l.file; out.push(`\n## file: ${file}`); }
    const um = (marks[l.file]?.fillers || []).filter((f) => f.start >= l.t - 0.3 && f.end <= l.end + 0.3).length;
    out.push(`${l.t.toFixed(1)}-${l.end.toFixed(1)}s  ${l.text.trim()}${um ? `  (${um} um)` : ''}  [..${l.last}]`);
  }
  return out.join('\n').trim();
}

export function buildPrompt({ project, words, marks, icons, prevPlan, notes }) {
  const n = project.shorts;
  const st = settingsOf(project);
  const [smin, smax] = st.shortSeconds || [SHORT_MIN, SHORT_MAX];
  const lookNote = {
    letterbox: 'The shorts use the letterbox look: the hook sits in a black bar for the whole clip, so it must be 6 words or fewer, ALL the speaker\'s words.',
    fullframe: 'The shorts show the hook mid frame for 4 seconds on a soft band.',
  }[project.look] || 'The shorts use the stage look: the speaker cut out on a set, kit cards beside or over them, karaoke captions; the hook is their first spoken line and also shows as a title card.';
  const redo = notes && Object.keys(notes).length ? `\n# REDO\nThe owner watched the last cut and asked for changes. The notes (in their words):\n${Object.entries(notes).map(([k, v]) => `- ${k}: ${v}`).join('\n')}\nThe last plan was:\n${JSON.stringify(prevPlan)}\nChange what the notes ask for. Keep every video a note does not name exactly as it was (same keep ranges, hook, cards).\n` : '';
  const who = [st.speaker && st.speaker !== 'the speaker' ? st.speaker : 'the speaker', st.about ? `(${st.about})` : ''].filter(Boolean).join(' ');
  return `You are the editor for a YouTube video and ${n} vertical short${n === 1 ? '' : 's'} cut from raw footage of ${who} talking${st.audience ? `, for an audience of ${st.audience}` : ''}. Read the transcript, then answer with ONE JSON object and nothing else.

# The footage
Words are numbered. [N] marks the index of the word after it; every line ends with [..M], the index of its last word. Times are seconds in that file. "(k um)" means the um finder heard ums there; code removes ums, "you know", "I mean", stutters and pauses over 0.3 s by itself, so you only choose sentences.
${formatTranscript(words, { marks })}

# Rules for every video (never broken)
- Keep whole thoughts. Never start or end mid sentence. A keep range is {"from": first word index, "to": last word index}, inside one file.
- False starts and repeated takes: when a line is said twice, keep only the best take (usually the last complete one) and drop the others.
- Only load bearing sentences: drop wind ups, restated points, side examples, hedges and housekeeping ("can you hear me", "let me share my screen").
${houseRules(st).map((r) => `- ${r}`).join('\n')}

# The YouTube video ("long")
- The whole talk with the dead weight removed, in the original order (no reordering). No captions.
- chapters: [{"at": word index where the chapter starts, "title": "2 to 6 words"}]; the first chapter starts at the first kept word. Only when the kept video is over 2 minutes: at least 3 chapters, each over 10 seconds; otherwise one chapter.
- title: under 70 characters, says what happens; description: 2 to 4 short sentences in the speaker's plain voice, then nothing else (no hashtags, no links).
- cards: kit cards at the moments a picture helps (about one every 20 to 40 seconds, never two within 6 seconds).

# Spelling (captions and titles)
- spell: [{"from": i, "to": j, "text": "ExampleCo"}] where the transcript split or misspelled a name, brand or number ("example, co" is ExampleCo, "S B A" is SBA). Words i..j show as that one text. Only real fixes.

# The shorts (${n})
Each short is ONE sharp beat: hook inside two seconds, the one proof or turn, then a landing line. ${smin} to ${smax} seconds AFTER the tight cut (count roughly 2.6 words a second of kept speech), never padded.
- keep: ranges in PLAYBACK order. The strongest line goes first (a cold open: you may put a later sentence first when it stands alone), then the rest in order. The first kept word is the hook being spoken.
- hook: the on screen hook, the speaker's own words from the clip, the reveal wrapped in *stars* (e.g. "There's a *better way to price*"). ${lookNote}
- landing: the clip's closing sentence, quoted; it must read as an ending.
- beat: the one idea in 12 words or fewer.
- score: completeness c, understandability u (a cold viewer gets it from second 1: no dangling "that" or "it"), editing e (splices read as natural speech), each 1 to 5, and conf 0 to 100. Be honest; only shorts with c, u, e of ${st.gate.c} or more and conf ${st.gate.conf} or more ship, so pick moments that pass.
- Shorts may share material with each other when the footage is short, but each must be a different cut (a different first line or a different ending).
- cards: 3 to 6 kit cards per short, timed to the words they show.

# Kit cards (the only graphics there are; never invent others)
- {"kind": "title", "from": i, "to": j}: the speaker's own words i..j (2 to 7 words) set big as they are said. Use it for the hook line and the punch line.
- {"kind": "icon", "at": i, "icon": name, "label": "1 to 3 words", "gold": false}: a line icon that draws itself when word i is said. gold true only for the payoff.
- {"kind": "type", "at": i, "text": "short text"}: a typed line, for a site name, a number or a search ("example.com"). 18 characters at most: a number is the figure and one word ("20 to 40%", "$12M exit").
- {"kind": "grid", "at": i, "icons": [4 or 6 names], "lit": index of the one that lights up}: a grid of icons for "any of these" moments.
Icon names (ONLY these): ${icons.join(', ')}.
${redo}${project.note && !(notes && Object.keys(notes).length) ? `\n# The owner's note for this video\n${project.note}\n` : ''}
# Answer (JSON only, no markdown fence, no comments)
{"spell": [],
 "long": {"keep": [{"from": 0, "to": 0, "why": "few words"}], "chapters": [{"at": 0, "title": ""}], "title": "", "description": "", "cards": []},
 "shorts": [{"hook": "", "beat": "", "landing": "", "keep": [{"from": 0, "to": 0}], "score": {"c": 5, "u": 5, "e": 5, "conf": 90}, "cards": []}]}
The "shorts" array has exactly ${n} entr${n === 1 ? 'y' : 'ies'}.`;
}

export function parseAnswer(text) {
  const s = String(text);
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('the planner did not answer with JSON');
  return JSON.parse(s.slice(a, b + 1));
}

function rangeCheck(r, words, where, errs) {
  if (!r || !Number.isInteger(r.from) || !Number.isInteger(r.to)) { errs.push(`${where}: keep ranges need whole number from and to`); return false; }
  if (r.from < 0 || r.to >= words.length || r.to < r.from) { errs.push(`${where}: range ${r.from} to ${r.to} is outside the transcript (0 to ${words.length - 1})`); return false; }
  if (words[r.from].file !== words[r.to].file) { errs.push(`${where}: range ${r.from} to ${r.to} crosses from one file into another`); return false; }
  return true;
}
const windowsOf = (keep, words) => keep.map((r) => ({ file: words[r.from].file, src0: words[r.from].start, src1: words[r.to].end, from: r.from, to: r.to }));

function cardCheck(c, where, icons, inClip, errs, dashRe) {
  const ok = (i) => Number.isInteger(i) && inClip(i);
  if (!c || !['title', 'icon', 'type', 'grid'].includes(c.kind)) { errs.push(`${where}: card kind must be title, icon, type or grid`); return; }
  if (c.kind === 'title') {
    if (!ok(c.from) || !ok(c.to) || c.to < c.from) errs.push(`${where}: title needs from and to inside the kept words`);
    else if (c.to - c.from > 7) errs.push(`${where}: title ${c.from} to ${c.to} is ${c.to - c.from + 1} words; 7 at most`);
  } else if (!ok(c.at)) errs.push(`${where}: ${c.kind} card "at" ${c.at} is not a kept word`);
  if (c.kind === 'icon') {
    if (!icons.includes(c.icon)) errs.push(`${where}: icon "${c.icon}" is not in the kit`);
    if (c.label && (String(c.label).split(/\s+/).length > 3 || dashRe.test(c.label))) errs.push(`${where}: label "${c.label}" must be 1 to 3 words${dashRe.source === '(?!)' ? '' : ', no dashes'}`);
  }
  if (c.kind === 'type' && !String(c.text || '').trim()) errs.push(`${where}: type card needs text`);
  if (c.kind === 'type' && String(c.text || '').trim().length > 18) errs.push(`${where}: type text "${c.text}" is over 18 characters`);
  if (c.kind === 'grid') {
    const bad = (c.icons || []).filter((x) => !icons.includes(x));
    if (!Array.isArray(c.icons) || c.icons.length < 2 || c.icons.length > 9) errs.push(`${where}: grid needs 2 to 9 icons`);
    if (bad.length) errs.push(`${where}: grid icons not in the kit: ${bad.join(', ')}`);
  }
}

export function checkPlan(ans, { words, marks = {}, project, icons }) {
  const errors = [], soft = [];
  const st = settingsOf(project);
  const [smin, smax] = st.shortSeconds || [SHORT_MIN, SHORT_MAX];
  const ceiling = st.shortCeiling || SHORT_CEILING;
  const gate = st.gate || GATE;
  const banned = (t) => Boolean(st.avoidRe && st.avoidRe.test(t));
  const byFile = {}, fillers = {};
  words.forEach((w, i) => { (byFile[w.file] ||= []).push({ ...w, gi: i }); });
  for (const [f, m] of Object.entries(marks)) fillers[f] = m.fillers || [];
  const cut = (keep, long = false) => cutFromWindows(long ? longWindows(keep, words) : windowsOf(keep, words), byFile, fillers, long ? { rule: RULE_LONG } : {});
  const text = (keep) => keep.map((r) => words.slice(r.from, r.to + 1).map((w) => w.word).join(' ')).join(' ');
  if (!ans || typeof ans !== 'object') return { errors: ['the answer is not a JSON object'], soft, long: null, shorts: [] };

  let long = null;
  const L = ans.long || {};
  if (!Array.isArray(L.keep) || !L.keep.length) errors.push('long: keep is empty');
  else if (L.keep.every((r, k) => rangeCheck(r, words, `long keep ${k + 1}`, errors))) {
    for (let k = 1; k < L.keep.length; k++) {
      const a = L.keep[k - 1], b = L.keep[k];
      if (words[a.from].file === words[b.from].file && b.from <= a.to) errors.push(`long keep ${k + 1}: starts at ${b.from}, inside or before the range before it (no reordering in the long video)`);
    }
    if (banned(text(L.keep))) errors.push(`long: a kept range talks about a topic the brand never keeps (${st.avoidTopics.join(', ')}); drop that story`);
    const c = cut(L.keep, true);
    const inKeep = (i) => L.keep.some((r) => i >= r.from && i <= r.to);
    const chapters = [];
    (Array.isArray(L.chapters) ? L.chapters : []).forEach((ch, k) => {
      if (!Number.isInteger(ch.at) || ch.at < 0 || ch.at >= words.length) { errors.push(`long chapter ${k + 1}: "at" must be a word index`); return; }
      if (!String(ch.title || '').trim() || st.dashRe.test(ch.title)) errors.push(`long chapter ${k + 1}: needs a title${st.noDashes ? ' with no dashes' : ''}`);
      const t = sourceToOut(c.segments, words[ch.at].file, words[ch.at].start);
      if (t != null) chapters.push({ t: chapters.length ? +t.toFixed(1) : 0, title: String(ch.title || '').trim(), at: ch.at });
    });
    if (chapters.length) chapters[0].t = 0;
    if (c.duration > 120) {
      if (chapters.length < 3) soft.push(`long: a ${Math.round(c.duration)} s video needs at least 3 chapters`);
      for (let k = 1; k < chapters.length; k++) if (chapters[k].t - chapters[k - 1].t < 10) soft.push(`long: chapter "${chapters[k - 1].title}" is under 10 seconds`);
    }
    const title = String(L.title || '').trim(), desc = String(L.description || '').trim();
    if (!title) errors.push('long: title missing');
    if (title.length > 100) errors.push('long: title over 100 characters');
    if (st.dashRe.test(title) || st.dashRe.test(desc)) errors.push('long: title and description must have no hyphens or dashes');
    if (!desc) soft.push('long: description missing');
    (L.cards || []).forEach((cd, k) => cardCheck(cd, `long card ${k + 1}`, icons, inKeep, errors, st.dashRe));
    long = { keep: L.keep, windows: windowsOf(L.keep, words), cut: c, chapters, title, description: desc, cards: L.cards || [] };
  }

  const shorts = [];
  const S = Array.isArray(ans.shorts) ? ans.shorts : [];
  if (S.length !== project.shorts) errors.push(`shorts: asked for ${project.shorts}, got ${S.length}`);
  S.forEach((s, k) => {
    const where = `short ${k + 1}`;
    if (!Array.isArray(s.keep) || !s.keep.length) { errors.push(`${where}: keep is empty`); return; }
    if (!s.keep.every((r, j) => rangeCheck(r, words, `${where} keep ${j + 1}`, errors))) return;
    const c = cut(s.keep);
    const t = text(s.keep);
    if (c.duration < smin || c.duration > smax) (c.duration < smin - 3 || c.duration > ceiling ? errors : soft).push(`${where}: ${c.duration.toFixed(1)} s after the tight cut; it must be ${smin} to ${smax} s (add or drop a sentence)`);
    if (banned(t)) errors.push(`${where}: talks about a topic the brand never keeps; pick another moment`);
    const sc = s.score || {};
    for (const key of ['c', 'u', 'e']) if (!(Number(sc[key]) >= gate[key])) errors.push(`${where}: score ${key} is ${sc[key]}; a short ships only at ${gate[key]} or more (pick or recut a moment that passes)`);
    if (!(Number(sc.conf) >= gate.conf)) errors.push(`${where}: confidence ${sc.conf}; a short ships only at ${gate.conf} or more`);
    for (const p of hookProblems(s.hook, t, project.look, st)) errors.push(`${where}: ${p}`);
    if (!String(s.landing || '').trim()) soft.push(`${where}: landing line missing`);
    const inKeep = (i) => s.keep.some((r) => i >= r.from && i <= r.to);
    (s.cards || []).forEach((cd, j) => cardCheck(cd, `${where} card ${j + 1}`, icons, inKeep, errors, st.dashRe));
    if ((s.cards || []).length < 2) soft.push(`${where}: give it 3 to 6 cards`);
    shorts.push({ hook: String(s.hook || '').trim(), beat: s.beat || '', landing: s.landing || '', keep: s.keep, windows: windowsOf(s.keep, words), cut: c, score: { c: +sc.c, u: +sc.u, e: +sc.e, conf: +sc.conf }, cards: s.cards || [] });
  });
  for (let a = 0; a < shorts.length; a++) for (let b = a + 1; b < shorts.length; b++) {
    if (JSON.stringify(shorts[a].keep) === JSON.stringify(shorts[b].keep)) errors.push(`short ${b + 1} is the same cut as short ${a + 1}`);
  }
  const spell = [];
  (Array.isArray(ans.spell) ? ans.spell : []).forEach((f, k) => {
    if (!Number.isInteger(f.from) || !Number.isInteger(f.to) || f.to < f.from || f.to - f.from > 5 || f.to >= words.length || !String(f.text || '').trim()) soft.push(`spell ${k + 1}: needs from, to (6 words at most) and text`);
    else spell.push({ from: f.from, to: f.to, text: String(f.text).trim() });
  });
  return { errors, soft, long, shorts, spell };
}

export function applySpell(clipWords, spell = []) {
  const out = [];
  for (let k = 0; k < clipWords.length; k++) {
    const w = clipWords[k];
    const f = spell.find((s) => w.gi === s.from);
    if (!f) { out.push(w); continue; }
    let end = w.end, j = k;
    while (clipWords[j + 1] && clipWords[j + 1].gi > w.gi && clipWords[j + 1].gi <= f.to && !clipWords[j + 1].br) { j++; end = clipWords[j].end; }
    const trail = /[.,?!]$/.test(clipWords[j].word) ? clipWords[j].word.slice(-1) : '';
    out.push({ ...w, word: f.text + trail, end });
    k = j;
  }
  return out;
}

export const LIMITS = {
  term: 18, define: 110, line: 56, heading: 28, title: 28, count: 16, app: 12, note: 46, label: 8, row: 26,
  phoneItems: [3, 6], mapRows: [2, 5], hookSec: [2, 30],
};
export const ICONS = ['chat', 'phone', 'doc', 'mail', 'team'];
export const GAP = { between: 6, slide: 4 };

export function buildOverlayPrompt({ words, slides, title, settings = {} }) {
  const who = settings.speaker || 'the speaker';
  const lane = [settings.about, settings.audience && `for ${settings.audience}`].filter(Boolean).join(', ');
  const lines = [];
  let cur = [];
  for (const w of words) {
    cur.push(`${w.gi}:${w.word}`);
    if (cur.length >= 14 || /[.?!]$/.test(w.word)) { lines.push(`[${w.start.toFixed(1)}s] ${cur.join(' ')}`); cur = []; }
  }
  if (cur.length) lines.push(cur.join(' '));
  return `You are the editor of ${who}'s YouTube videos${lane ? ` (${lane})` : ''}. You are placing the second layer of graphics on one long video. The video already has jump cuts, punch ins and the speaker's own slides; your graphics add variety, drawn in the brand's slide look.

Video title: ${title || '(none)'}
The speaker's slides (they already show these words full screen at these word numbers; leave ${GAP.slide} s clear around each, and NEVER repeat what a slide already shows: no map of a list that is on a slide, no line or definition that a slide states):
${slides.map((s) => `- word ${s.gi}: ${s.text || '(picture)'}`).join('\n') || 'none'}

The kinds, each copied from a real moment in a top video in this lane:
- hook: the cold open said before the first section, typed out behind the speaker's head. Exactly one, first in the list: at = 0, until = the word number where the opening line ends, its first full sentence or thought (the typing stops there, not at the end of the whole cold open), ${LIMITS.hookSec[0]} to ${LIMITS.hookSec[1]} seconds in.
- define: a jargon word the audience might not know, on its FIRST use. term up to ${LIMITS.term} characters, text up to ${LIMITS.define}, plain words, the speaker's meaning. 3 to 7 a video.
- line: the quotable line of a section, the one a viewer would clip. text up to ${LIMITS.line} characters, as it is said (you may trim filler), mark = the last 1 to 3 words to underline, copied exactly from text. 3 to 5 a video.
- phone: only where the speaker walks an everyday example that is a list of interruptions or requests (calls, texts, approvals). A phone screen where each one arrives as a notification with a counter. at = where the example starts, until = where it ends; heading (UPPERCASE, up to ${LIMITS.heading}), title (up to ${LIMITS.title}), count (what is counted, up to ${LIMITS.count}), ${LIMITS.phoneItems[0]} to ${LIMITS.phoneItems[1]} items each on the word that names it: app (up to ${LIMITS.app}), icon (one of ${ICONS.join(', ')}), text (up to ${LIMITS.note}, the speaker's words). At most one a video.
- map: where the speaker announces the parts about to be walked ("two simple tests", "three steps"). heading up to ${LIMITS.heading}, ${LIMITS.mapRows[0]} to ${LIMITS.mapRows[1]} rows of label (up to ${LIMITS.label} characters, one short word and a number: "TEST 1", "STEP 2", "Q1", "ROAD 4") and title (up to ${LIMITS.row}, the speaker's own words, nothing added). Only when none of the speaker's slides shows that list. At most two a video.

Rules: at least ${GAP.between} s from one graphic's end to the next one's start (a define or line stays up about 3.5 s; the phone and the hook for their whole span); nothing in the last 20 s (the call to action); every at is a word number from the transcript below. Fewer, better graphics beat filling every gap.${settings.noDashes ? ' Written words use no hyphens and no dashes.' : ''}

Answer with JSON only, no prose: {"items": [...]}.

Transcript (word number:word, the time is where the line starts):
${lines.join('\n')}`;
}

export function checkOverlays(ans, { words, slides, settings = {} }) {
  const dashRe = settings.dashRe || /(?!)/;
  const errors = [];
  const byGi = new Map(words.map((w) => [w.gi, w]));
  const tOf = (gi) => byGi.get(gi)?.start;
  const end = words.length ? words[words.length - 1].end : 0;
  const slideT = slides.map((s) => tOf(s.gi)).filter((x) => x != null);
  const len = (s, n, what) => (typeof s === 'string' && s.trim() && s.length <= n ? (dashRe.test(s) ? (errors.push(`${what} has a dash: ${JSON.stringify(s)}`), false) : true) : (errors.push(`${what} must be 1 to ${n} characters: ${JSON.stringify(s)}`), false));
  const items = [];
  for (const o of (ans && ans.items) || []) {
    const at = tOf(o.at);
    if (at == null) { errors.push(`${o.kind}: word ${o.at} is not in the transcript`); continue; }
    let ok = true;
    if (o.kind === 'hook') {
      const u = tOf(o.until);
      if (o.at !== words[0].gi || u == null || u < LIMITS.hookSec[0] || u > LIMITS.hookSec[1]) { errors.push(`hook must start at word ${words[0].gi} and end ${LIMITS.hookSec[0]} to ${LIMITS.hookSec[1]} s in`); ok = false; }
    } else if (o.kind === 'define') ok = len(o.term, LIMITS.term, 'define term') & len(o.text, LIMITS.define, 'define text');
    else if (o.kind === 'line') {
      ok = len(o.text, LIMITS.line, 'line text') && typeof o.mark === 'string' && o.mark.length > 0 && o.text.includes(o.mark);
      if (!ok) errors.push(`line mark must be copied from its text: ${JSON.stringify(o.mark)}`);
    } else if (o.kind === 'phone') {
      const n = (o.items || []).length;
      ok = len(o.heading, LIMITS.heading, 'phone heading') & len(o.title, LIMITS.title, 'phone title') & len(o.count, LIMITS.count, 'phone count') && tOf(o.until) != null && n >= LIMITS.phoneItems[0] && n <= LIMITS.phoneItems[1];
      for (const it of o.items || []) if (tOf(it.at) == null || !ICONS.includes(it.icon) || !len(it.app, LIMITS.app, 'phone app') || !len(it.text, LIMITS.note, 'phone item')) ok = false;
      if (!ok) errors.push('phone: needs heading, title, count, until and 3 to 6 items on real words with a known icon');
    } else if (o.kind === 'map') {
      const n = (o.rows || []).length;
      ok = len(o.heading, LIMITS.heading, 'map heading') && n >= LIMITS.mapRows[0] && n <= LIMITS.mapRows[1] && o.rows.every((r) => len(r.label, LIMITS.label, 'map label') && len(r.title, LIMITS.row, 'map row'));
      if (ok && repeatsSlide(o.rows.map((r) => r.title).join(' '), at, slides, tOf)) { errors.push(`map "${o.heading}" repeats one of the speaker's slides`); ok = false; }
    } else if (o.kind === 'circle') ok = Array.isArray(o.box) && o.box.length === 4;
    else { errors.push(`unknown kind ${o.kind}`); ok = false; }
    if (!ok) continue;
    const t1 = o.until != null ? tOf(o.until) : at + (o.hold || 3.5);
    if (o.kind !== 'hook' && o.kind !== 'circle' && slideT.some((s) => Math.abs(s - at) < GAP.slide)) { errors.push(`${o.kind} at ${at.toFixed(1)} s sits on one of the speaker's slides`); continue; }
    if (o.kind !== 'hook' && at > end - 20) { errors.push(`${o.kind} at ${at.toFixed(1)} s is in the last 20 s`); continue; }
    items.push({ o, t0: at, t1 });
  }
  items.sort((a, b) => a.t0 - b.t0);
  const kept = [];
  for (const x of items) {
    const prev = kept[kept.length - 1];
    if (prev && x.o.kind !== 'circle' && prev.o.kind !== 'circle' && x.t0 - prev.t1 < GAP.between) { errors.push(`${x.o.kind} at ${x.t0.toFixed(1)} s is too close to the ${prev.o.kind} before it`); continue; }
    kept.push(x);
  }
  if (!kept.some((x) => x.o.kind === 'hook')) errors.push('the hook is missing');
  return { items: kept.map((x) => x.o), errors };
}

function repeatsSlide(text, at, slides, tOf) {
  const words = (x) => new Set(String(x || '').toLowerCase().match(/[a-z0-9$%]{3,}/g) || []);
  const mine = words(text);
  if (!mine.size) return false;
  return slides.some((s) => {
    const t = tOf(s.gi);
    if (t == null || Math.abs(t - at) > 30 || !s.text) return false;
    const theirs = words(s.text);
    let hit = 0;
    for (const w of mine) if (theirs.has(w)) hit++;
    return hit / mine.size >= 0.5;
  });
}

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
