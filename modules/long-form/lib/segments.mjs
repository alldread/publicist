// segments.mjs: the cut math (pure functions, tested in test/segments.test.mjs).
// The planner picks what to keep as word ranges; this turns them into the tight cut the house uses
// (rules/tight-cut.md, and scripts/tight-edl.mjs, whose numbers these are):
//   - every um and false start the aligner found is cut (pads 0.06 in, 0.10 out are already in its spans)
//   - "you know", "I mean" and a doubled small word ("the the") are cut as text
//   - every pause of 0.30 s or more is cut down to 0.08 s lead plus 0.12 s tail (0.18 s after the last word)
//   - a piece under 0.5 s made by a pause cut merges back into its neighbour; a piece made by a filler cut never does
// Then every segment is snapped to whole frames (30 fps), so the output clock is exact and words land on time.

export const RULE = { GAPCUT: 0.30, LEAD: 0.08, TAIL: 0.12, TAILEND: 0.18, MINSEG: 0.5, FPS: 30 };
// the YouTube video's cut (the first long edit came out "all cut up in sections while they're talking mid word"): the clip rule cut 249 breaths in 11 minutes, a piece every 1.8 s, and its 0.08/0.12 s pads clipped words where
// the aligner was a little off. Long form keeps their breaths: only dead air over 0.75 s goes, trimmed to a natural pause,
// pieces under 1.2 s join their neighbour, and an um that overlaps a word is left alone (cutting it took the word too).
export const RULE_LONG = { GAPCUT: 0.75, LEAD: 0.18, TAIL: 0.28, TAILEND: 0.35, MINSEG: 1.2, FPS: 30, SAFE_FILLERS: true,
  // the second version still had 26 cuts inside running speech that mangled words ("by the the time" cut to "by the
  // time" with a 0.13 s slice). A short stutter or um kept sounds natural:
  MINFILLER: 0.4,      // an um under 0.4 s stays
  KEEP_REPEATS: true,  // "the the", "you know", "I mean" stay
  JOIN_KEEP: 0.6,      // two keep ranges less than 0.6 s of speech apart are joined (the dropped words stay)
  JOIN_PAD: 0.15 };    // at a real join the window reaches 0.15 s into the dropped part, never into a dropped word
const PAIRS = [['you', 'know'], ['i', 'mean']];
const FUNC = new Set(['that', 'the', 'a', 'i', 'we', 'if', 'to', 'and', 'you', 'it', 'in', 'of', 'is', 'was', 'so', 'they', 'he', 'she', 'be', 'for', 'on', 'at', 'my', 'your', 'this', 'there', 'then']);
export const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9%$']/g, '');

/**
 * One keep window (source seconds s..e of one file) -> tight pieces [{a, b, words, filler}].
 * words: that file's aligned words [{word, start, end}] (source time); fillers: [{start, end}] spans to cut.
 */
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

/**
 * The long video's keep windows (plan word ranges [{from, to}] over all words) with joins that do not clip words:
 * ranges less than rule.JOIN_KEEP of speech apart (same file, in order) become one; the rest reach rule.JOIN_PAD into
 * the dropped part on each side, stopping short of the next dropped word.
 */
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

/** Snap a segment list to whole frames: each piece keeps its start, its length becomes round(len * fps) frames. */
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

/**
 * Keep windows in playback order [{file, src0, src1}] -> the tight cut.
 * wordsByFile[file] = aligned words (source time), fillersByFile[file] = filler spans to cut.
 * Returns {segments:[{file, src0, src1, frames, out0, out1}], words:[{word, start, end, br?, file, src}], duration}.
 */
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

/** Output time of a source moment (file, t), or the start of the next kept piece of that file; null when none follows. */
export function sourceToOut(segments, file, t) {
  let best = null;
  for (const g of segments) {
    if (g.file !== file) continue;
    if (t >= g.src0 && t <= g.src1) return +(g.out0 + (t - g.src0)).toFixed(3);
    if (g.src0 > t && (best === null || g.out0 < best)) best = g.out0;
  }
  return best;
}

/** A word range (global indexes into the file's word list) -> source seconds {src0, src1}. */
export function rangeFromWords(words, from, to) {
  if (!(from >= 0 && to >= from && to < words.length)) throw new Error(`word range ${from} to ${to} is outside the transcript (0 to ${words.length - 1})`);
  return { src0: +words[from].start.toFixed(3), src1: +words[to].end.toFixed(3) };
}

/**
 * Two synced cameras: switch angle at a real cut (a source jump over 1 s) so the jump never shows on one angle,
 * holding each angle at least minShot seconds. cams: ['A', 'B', ...] (A is the reference camera). Pure.
 */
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

/** Cut a frame count into chunks (for SAM and CorridorKey, which hold a whole chunk in memory). [[f0, f1)] */
export function chunkFrames(total, size) {
  const out = [];
  for (let f = 0; f < total; f += size) out.push([f, Math.min(total, f + size)]);
  // a last sliver under a third of a chunk joins the one before (SAM wants enough frames to lock on)
  if (out.length > 1 && out[out.length - 1][1] - out[out.length - 1][0] < size / 3) { const last = out.pop(); out[out.length - 1][1] = last[1]; }
  return out;
}

/** Fillers left inside a cut (what the after check counts): filler spans whose middle falls inside a kept piece. */
export function fillersInside(segments, file, fillers) {
  return fillers.filter((f) => segments.some((g) => g.file === file && (f.start + f.end) / 2 > g.src0 && (f.start + f.end) / 2 < g.src1));
}
