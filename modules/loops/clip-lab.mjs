#!/usr/bin/env node
/**
 * clip-lab.mjs: what each short clip taught us, measured, and what to try next.
 *
 * Joins three things: the clip the weekly run made (its edit list, hook and word timings), the
 * brand's own TikTok numbers (tiktok-metrics.mjs: saves and the second by second retention curve)
 * and, when something collects them, the Instagram numbers. Out comes EVIDENCE, never a made up
 * score: every number is shown with its counts, and a clip with too few views or too little age
 * is marked thin instead of judged.
 *
 *   clip-lab.mjs register --gate <gate 2 folder> --client <slug>
 *                                    every APPROVED clip of a submitted review gate -> clip_registry, plus what
 *                                    week-push booked for it (so TikTok videos can be matched to clips)
 *   clip-lab.mjs register <batch> --client <slug> [--no-transcribe]
 *                                    every <id>.meta.json in <cache>/<brand>/clips/<batch>/ -> clip_registry
 *   clip-lab.mjs meta <batch> <id> --client <slug> [--scorecard <file>] [--json '<fields>']
 *                                    the one writer of <id>.meta.json (a loop round registers through it)
 *   clip-lab.mjs recipe <id> --client <slug>    the exact commands that rebuild a stored clip (change ONE thing)
 *   clip-lab.mjs trim --input <mp4> --keep "0-12.4,15-38" --out <mp4>   keep only those seconds of a finished clip
 *   clip-lab.mjs raw <id> --client <slug> --out <mp4> [--pad 2]         the uncut source moment with sound
 *   clip-lab.mjs analyze | lessons | candidates | pairs [--json] --client <slug>
 *   clip-lab.mjs outliers [--x 5] [--json] --client <slug>    the brand's own clips at 5x their median views
 *   clip-lab.mjs buffer-check --since YYYY-MM-DD --client <slug>   do posts sent through Buffer look held back?
 *   clip-lab.mjs report [--out <file>] --client <slug>             the summary as JSON (for a dashboard)
 *
 * --dry-run: reads happen, nothing is written. Exit codes: 0 ok, 1 error, 2 config missing.
 * The method: modules/loops/rules/clip-loop.md. Tables: modules/loops/schema.sql (or JSON files).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { PLUGIN_ROOT, cacheDir, clientSlug, loadProject, projectGet, tool, wantsHelp } from '../../lib/env.mjs';
import { durationProblem, scorecardProblem } from '../../scripts/clip-rules.mjs';
import { loopStore } from './loop-store.mjs';

// --- constants (the method; the brand can move the first two under loops.clip_loop) ---------------------------

export const MIN_VIEWS = 150;          // under this a clip is "thin": shown, never judged
export const MIN_AGE_H = 48;           // the first review point
const HOLD_AT = 3;                     // seconds; "held at 3 seconds" is the opening test
const OPENING_END = 6;                 // the opening swipe away is still settling until here
const DROP_WINDOW = 3;                 // a drop is measured across this many seconds
const DROP_MIN = 0.04;                 // and must lose at least this much (4 points) to be named
const GROUP_MIN = 3;                   // clips per group before a lesson may be stated
const TWIN_MAX_SPAN = 150;             // seconds of source a twin may start from
const BUFFER_BEFORE_DAYS = 90;
const SLICE_MAX_CLIPS = 30;
const CURVE_POINTS = 40;

/** The thresholds a brand may move (loops.clip_loop.min_views, min_age_hours). */
export function labConfig(project) {
  const c = projectGet(project, 'loops.clip_loop', {}) || {};
  return { minViews: Number(c.min_views ?? MIN_VIEWS), minAgeH: Number(c.min_age_hours ?? MIN_AGE_H) };
}

// --- pure helpers (exported for the tests) ----------------------------------------------------------------------

export const median = (arr) => {
  const a = arr.filter((x) => x !== null && x !== undefined && Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
export const pct = (x, digits = 0) => (x === null || x === undefined ? '?' : `${(x * 100).toFixed(digits)}%`);
export const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** The share of viewers still watching at `sec` (linear between the curve's points). */
export function retainedAt(curve, sec) {
  if (!Array.isArray(curve) || !curve.length) return null;
  const pts = [...curve].sort((a, b) => a.second - b.second);
  if (sec <= pts[0].second) return pts[0].retained_fraction;
  if (sec > pts[pts.length - 1].second) return null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (sec <= b.second) {
      if (b.second === a.second) return b.retained_fraction;
      const t = (sec - a.second) / (b.second - a.second);
      return a.retained_fraction + t * (b.retained_fraction - a.retained_fraction);
    }
  }
  return null;
}

/** At most `n` evenly spaced points, as [second, percent] pairs. */
export function downsample(curve, n = CURVE_POINTS) {
  if (!Array.isArray(curve) || !curve.length) return [];
  const pts = [...curve].sort((a, b) => a.second - b.second);
  const step = Math.max(1, Math.ceil(pts.length / n));
  const out = [];
  for (let i = 0; i < pts.length; i += step) out.push(pts[i]);
  if (out[out.length - 1] !== pts[pts.length - 1]) out.push(pts[pts.length - 1]);
  return out.map((p) => [p.second, Math.round(p.retained_fraction * 1000) / 10]);
}

/** The words spoken between two clip times, as one short line. */
export function wordsBetween(words, from, to, maxWords = 14) {
  if (!Array.isArray(words)) return '';
  const hit = words.filter((w) => w.end > from && w.start < to).map((w) => String(w.word || '').trim()).filter(Boolean);
  return hit.slice(0, maxWords).join(' ');
}

/**
 * Where viewers left, beyond the normal slow fade. Looks at every 3 second window after the opening has
 * settled (second 6) and before the last 3 seconds, and names the ones that lose at least 4 points AND
 * clearly more than the clip's typical window. Retention locates the drop, never its cause.
 */
export function findDrops(curve, duration, words, max = 2) {
  if (!Array.isArray(curve) || curve.length < 4 || !duration) return [];
  const last = Math.floor(duration) - DROP_WINDOW;
  const windows = [];
  for (let t = OPENING_END; t + DROP_WINDOW <= last; t++) {
    const a = retainedAt(curve, t), b = retainedAt(curve, t + DROP_WINDOW);
    if (a === null || b === null) continue;
    windows.push({ at: t, to: t + DROP_WINDOW, loss: a - b });
  }
  if (!windows.length) return [];
  const typical = median(windows.map((w) => w.loss)) || 0;
  const big = windows.filter((w) => w.loss >= DROP_MIN && w.loss >= typical * 1.8).sort((x, y) => y.loss - x.loss);
  const picked = [];
  for (const w of big) {
    if (picked.some((p) => Math.abs(p.at - w.at) < DROP_WINDOW)) continue;   // one name per place
    picked.push({ ...w, loss: Math.round(w.loss * 1000) / 1000, line: wordsBetween(words, w.at - 0.5, w.to) });
    if (picked.length >= max) break;
  }
  return picked;
}

/** Saves per view, only from counts taken in the SAME list scan. */
export function saveRate(views, saves) {
  if (views === null || views === undefined || saves === null || saves === undefined) return null;
  if (!(views > 0)) return null;
  return saves / views;
}

/** How much of the traffic came from the For You feed (null when TikTok's names are not recognisable). */
export function forYouShare(traffic) {
  if (!Array.isArray(traffic) || !traffic.length) return null;
  const hit = traffic.find((t) => /for.?you|fyp|recommend/i.test(String(t.source)));
  return hit && Number.isFinite(hit.fraction) ? hit.fraction : null;
}

/**
 * Everything measured about one clip. `clip` = a clip_registry row, `tt` = its tiktok_metrics row (or a
 * snapshot shaped like one), `ig` = its newest post_metrics_daily row, `now` = ms.
 */
export function evidenceFor({ clip, tt = null, ig = null, now = Date.now(), minViews = MIN_VIEWS, minAgeH = MIN_AGE_H }) {
  const duration = tt?.duration_ms ? tt.duration_ms / 1000 : (clip.duration ? Number(clip.duration) : null);
  const firstWord = clip.first_speaker_word_at;
  const ev = {
    id: clip.creative_id, batch: clip.batch, kind: clip.kind, editor: clip.editor || 'house', role: clip.role || 'original',
    parentId: clip.parent_id || null, variable: clip.variable || null, hypothesis: clip.hypothesis || null,
    hook: clip.hook || clip.topic || null, duration, lane: clip.lane || null,
    setupMode: clip.setup_mode || null,
    firstSpeakerWordAt: firstWord === null || firstWord === undefined ? null : Number(firstWord),
    postedFirst: clip.posted_first ?? null,
    tiktok: null, drops: [], ig: null, thin: null,
  };
  if (tt) {
    const curve = Array.isArray(tt.retention_curve) ? tt.retention_curve : [];
    const asOf = tt.as_of ? Date.parse(tt.as_of) : now;
    const ageHours = tt.create_time ? (asOf - Date.parse(tt.create_time)) / 3600000 : null;
    const avgWatch = tt.avg_watch_time === null || tt.avg_watch_time === undefined ? null : Number(tt.avg_watch_time);
    ev.tiktok = {
      id: tt.tiktok_id, permalink: tt.permalink || null, postedAt: tt.create_time || null,
      ageHours: ageHours === null ? null : Math.round(ageHours),
      views: tt.views ?? null, likes: tt.likes ?? null, comments: tt.comments ?? null, shares: tt.shares ?? null, saves: tt.saves ?? null,
      saveRate: saveRate(tt.views, tt.saves), catalogAt: tt.catalog_at || null,
      hold3: retainedAt(curve, HOLD_AT),
      finishRate: tt.finish_rate === null || tt.finish_rate === undefined ? null : Number(tt.finish_rate),
      avgWatch, pctWatched: avgWatch !== null && duration ? Math.min(1, avgWatch / duration) : null,
      forYou: forYouShare(tt.traffic_source), traffic: tt.traffic_source || null,
      curve, fetchedAt: tt.fetched_at || tt.as_of || null, isAfter7d: tt.is_after_7d ?? null,
    };
    ev.drops = findDrops(curve, duration, clip.words);
    if (!curve.length) ev.thin = 'no curve read yet';
    else if ((tt.views ?? 0) < minViews) ev.thin = `only ${tt.views ?? 0} views`;
    else if (ageHours !== null && ageHours < minAgeH) ev.thin = `only ${Math.round(ageHours)} hours old`;
  } else {
    ev.thin = 'not matched to a TikTok post yet';
  }
  if (ig) {
    const w = ig.avg_watch_time_ms === null || ig.avg_watch_time_ms === undefined ? null : ig.avg_watch_time_ms / 1000;
    ev.ig = {
      views: ig.views ?? null, reach: ig.reach ?? null, saved: ig.saved ?? null, avgWatch: w,
      pctWatched: w !== null && clip.duration ? Math.min(1, w / Number(clip.duration)) : null, pulledOn: ig.pulled_on || null,
    };
  }
  return ev;
}

/** The three rates a pair is compared on. Raw views are never compared. */
const MEASURES = [
  { key: 'hold3', label: 'Held at 3 seconds' },
  { key: 'pctWatched', label: 'Share of the clip watched' },
  { key: 'saveRate', label: 'Saves per view' },
];
const MIN_SAVES = 8;                   // both clips together, before saves per view may decide anything

/**
 * Is the gap between two rates more than small sample noise? Each rate is a share of that clip's views. The
 * gap must be at least 2 points (10% of the larger for saves) AND 1.64 standard errors, so two clips with 250
 * views each need about 7 points between them.
 */
export function clearGap(x, nx, y, ny, key) {
  if (x === null || y === null || !(nx > 0) || !(ny > 0)) return false;
  const gap = Math.abs(x - y);
  const floor = key === 'saveRate' ? 0.1 * Math.max(x, y) : 0.02;
  const se = Math.sqrt((x * (1 - x)) / nx + (y * (1 - y)) / ny);
  return gap > 0 && gap >= floor && gap >= 1.64 * se;
}

/** A against B. Ahead = better on at least two of the three rates and behind on fewer. Either side thin: too early. */
export function compare(a, b) {
  const rows = MEASURES.map((m) => {
    const x = a.tiktok?.[m.key] ?? null, y = b.tiktok?.[m.key] ?? null;
    let lead = null;
    const enoughSaves = m.key !== 'saveRate' || (a.tiktok?.saves ?? 0) + (b.tiktok?.saves ?? 0) >= MIN_SAVES;
    if (enoughSaves && clearGap(x, a.tiktok?.views, y, b.tiktok?.views, m.key)) lead = y > x ? 'b' : 'a';
    return { measure: m.label, key: m.key, a: x, b: y, lead };
  });
  const counts = (ev) => ({ views: ev.tiktok?.views ?? null, saves: ev.tiktok?.saves ?? null, ageHours: ev.tiktok?.ageHours ?? null });
  let verdict;
  if (a.thin || b.thin) verdict = 'too early';
  else {
    const bWins = rows.filter((r) => r.lead === 'b').length, aWins = rows.filter((r) => r.lead === 'a').length;
    verdict = bWins >= 2 && bWins > aWins ? 'b ahead' : aWins >= 2 && aWins > bWins ? 'a ahead' : 'mixed';
  }
  return { aId: a.id, bId: b.id, rows, verdict, why: a.thin || b.thin ? [a.thin && `${a.id}: ${a.thin}`, b.thin && `${b.id}: ${b.thin}`].filter(Boolean).join('; ') : null, a: counts(a), b: counts(b) };
}

const lengthBand = (d) => (d === null ? null : d <= 35 ? '35 seconds or under' : d <= 45 ? '36 to 45 seconds' : d <= 60 ? '46 to 60 seconds' : 'over 60 seconds');
const openingKind = (ev) => {
  if (ev.setupMode === 'QUESTION_FIRST' || ev.setupMode === 'MEMBER_QUESTION' || (ev.firstSpeakerWordAt !== null && ev.firstSpeakerWordAt > 0.5)) return 'open on a question';
  if (ev.setupMode === 'HOOK_CARRIES') return 'let the hook carry the setup';
  if (ev.setupMode === 'SELF_CONTAINED' || ev.firstSpeakerWordAt === 0) return 'open on the speaker';
  return null;
};
const sourceName = (k) => (k === 'call' ? 'Call' : k === 'podcast' ? 'Podcast' : k === 'file' ? 'Footage' : null);
// gap = how far apart the best and worst group must be before it is called a difference;
// min = clips per group before the dimension may speak at all (saves are rare, so they need more).
const DIMENSIONS = [
  { key: 'opening', by: openingKind, on: 'hold3', gap: 0.05, min: GROUP_MIN, same: 'held about the same share of viewers at 3 seconds', says: (g) => `Clips that ${g.name} held ${pct(g.hold3)} of viewers at 3 seconds`, label: (g) => `clips that ${g.name}` },
  { key: 'length', by: (ev) => lengthBand(ev.duration), on: 'pctWatched', gap: 0.05, min: GROUP_MIN, same: 'were watched about as far through', says: (g) => `Clips of ${g.name} were watched ${pct(g.pctWatched)} of the way through on average`, label: (g) => `clips of ${g.name}` },
  { key: 'source', by: (ev) => sourceName(ev.kind), on: 'hold3', gap: 0.05, min: GROUP_MIN, same: 'held about the same share of viewers at 3 seconds', says: (g) => `${g.name} clips held ${pct(g.hold3)} at 3 seconds`, label: (g) => `${g.name.toLowerCase()} clips` },
  { key: 'lane', by: (ev) => ev.lane, on: 'saveRate', gap: 0.002, min: 5, same: 'were saved about as often', says: (g) => `${g.name === 'reach' ? 'Reach' : 'Core'} clips were saved by ${pct(g.saveRate, 2)} of viewers`, label: (g) => `${g.name} clips` },
];

/** The brand's own outliers: clips whose views on a platform are at least `x` times the brand's median there. */
export function ownOutliers(evidence, x = 5) {
  const out = [];
  for (const platform of ['tiktok', 'ig']) {
    const rows = evidence.map((e) => ({ e, v: Number(e[platform]?.views) })).filter((r) => Number.isFinite(r.v) && r.v > 0);
    if (rows.length < 5) continue;                                     // too few posts for a median that means anything
    const med = median(rows.map((r) => r.v));
    for (const r of rows) if (r.v >= x * med) out.push({ id: r.e.id, platform, views: r.v, median: med, multiple: +(r.v / med).toFixed(1), hook: r.e.hook || null });
  }
  return out.sort((a, b) => b.multiple - a.multiple);
}

/**
 * Patterns across the measured clips. Only originals by the house cutter count (recuts and twins are compared
 * as pairs). A lesson is stated only when at least two groups each have GROUP_MIN clips; every sentence carries
 * its counts.
 */
export function lessonsFrom(evidence) {
  const usable = evidence.filter((e) => !e.thin && e.tiktok && e.role === 'original' && e.editor === 'house');
  const groups = {};
  const sentences = [];
  for (const dim of DIMENSIONS) {
    const buckets = new Map();
    for (const ev of usable) {
      const name = dim.by(ev);
      if (!name) continue;
      if (!buckets.has(name)) buckets.set(name, []);
      buckets.get(name).push(ev);
    }
    const rows = [...buckets.entries()].map(([name, list]) => ({
      name, n: list.length,
      hold3: median(list.map((e) => e.tiktok.hold3)),
      pctWatched: median(list.map((e) => e.tiktok.pctWatched)),
      finishRate: median(list.map((e) => e.tiktok.finishRate)),
      saveRate: median(list.map((e) => e.tiktok.saveRate)),
    })).sort((x, y) => (y[dim.on] ?? -1) - (x[dim.on] ?? -1));
    groups[dim.key] = rows;
    const solid = rows.filter((r) => r.n >= dim.min && r[dim.on] !== null);
    if (solid.length >= 2) {
      const best = solid[0], worst = solid[solid.length - 1];
      const digits = dim.on === 'saveRate' ? 2 : 0;
      const clear = best[dim.on] - worst[dim.on] >= dim.gap;
      sentences.push({
        dimension: dim.key, clear,
        text: clear
          ? `${dim.says(best)} (${best.n} clips). ${dim.says(worst)} (${worst.n} clips).`
          : `No clear difference yet: ${dim.label(best)} and ${dim.label(worst)} ${dim.same} (${pct(best[dim.on], digits)} and ${pct(worst[dim.on], digits)}, ${best.n} and ${worst.n} clips).`,
        n: best.n + worst.n, thin: best.n < 5 || worst.n < 5,
      });
    }
  }
  const drops = evidence.filter((e) => !e.thin && e.drops.length)
    .flatMap((e) => e.drops.map((d) => ({ id: e.id, ...d })))
    .sort((x, y) => y.loss - x.loss).slice(0, 5);
  return { measured: usable.length, groups, sentences, drops };
}

/** Originals worth a recut, each with ONE suggested change and the measured reason. */
export function candidatesFrom(evidence) {
  const originals = evidence.filter((e) => e.role === 'original' && e.editor === 'house' && !e.thin && e.tiktok);
  const hasRecut = new Set(evidence.filter((e) => (e.role === 'recut' || e.role === 'round') && e.parentId).map((e) => e.parentId));
  const typicalHold = median(originals.map((e) => e.tiktok.hold3));
  const out = [];
  for (const ev of originals) {
    if (hasRecut.has(ev.id)) continue;
    const t = ev.tiktok;
    const slowSetup = ev.firstSpeakerWordAt !== null && ev.firstSpeakerWordAt > 3;
    // weak = 8 points under the typical clip AND beyond what this clip's own view count could wobble
    const noise = t.hold3 !== null && t.views > 0 ? 1.64 * Math.sqrt((t.hold3 * (1 - t.hold3)) / t.views) : 1;
    const weakOpen = t.hold3 !== null && typicalHold !== null && typicalHold - t.hold3 >= Math.max(0.08, noise);
    const drop = ev.drops.find((d) => d.loss >= 0.06);
    if (weakOpen && slowSetup) {
      out.push({ id: ev.id, kind: ev.kind, variable: 'tighter setup', severity: typicalHold - t.hold3, views: t.views,
        why: `Held ${pct(t.hold3)} at 3 seconds against a typical ${pct(typicalHold)}, and the speaker does not talk until ${mmss(ev.firstSpeakerWordAt)} (${t.views} views).` });
    } else if (weakOpen) {
      out.push({ id: ev.id, kind: ev.kind, variable: 'new opening', severity: typicalHold - t.hold3, views: t.views,
        why: `Held ${pct(t.hold3)} at 3 seconds against a typical ${pct(typicalHold)} (${t.views} views).` });
    } else if (drop) {
      out.push({ id: ev.id, kind: ev.kind, variable: 'cut the middle', severity: drop.loss, views: t.views,
        why: `Lost ${Math.round(drop.loss * 100)} points between ${mmss(drop.at)} and ${mmss(drop.to)}${drop.line ? `, during "${drop.line}"` : ''} (${t.views} views).` });
    }
  }
  return out.sort((x, y) => y.severity - x.severity).slice(0, 6);
}

/**
 * Do posts sent through Buffer look held back? Compares every video posted since `since` (the day posting moved
 * to Buffer) with the ones from the 90 days just before it. A rough check by design: different clips. It says
 * "cannot tell yet" until both sides have 8 videos.
 */
export function bufferCheck(videos, since, beforeDays = BUFFER_BEFORE_DAYS) {
  const side = (list) => ({
    n: list.length,
    medianViews: median(list.map((v) => v.views)),
    medianForYou: median(list.map((v) => forYouShare(v.traffic_source))),
    nForYou: list.filter((v) => forYouShare(v.traffic_source) !== null).length,
  });
  const dated = videos.filter((v) => v.create_time && v.views !== null && v.views !== undefined);
  const from = new Date(Date.parse(`${since}T00:00:00Z`) - beforeDays * 86400000).toISOString();
  const before = side(dated.filter((v) => v.create_time < since && v.create_time >= from));
  const after = side(dated.filter((v) => v.create_time >= since));
  let verdict = 'cannot tell yet';
  if (before.n >= 8 && after.n >= 8 && before.medianViews > 0) {
    const ratio = after.medianViews / before.medianViews;
    const fyDrop = before.nForYou >= 5 && after.nForYou >= 5 ? before.medianForYou - after.medianForYou : null;
    if (ratio < 0.5 && (fyDrop === null || fyDrop >= 0.15)) verdict = 'looks held back';
    else if (ratio >= 0.8) verdict = 'no sign of it';
    else verdict = 'lower, but not clearly held back';
  }
  const fy = (s) => (s.medianForYou === null ? '' : `, ${pct(s.medianForYou)} from the For You feed`);
  const text = verdict === 'cannot tell yet'
    ? `Cannot tell yet: ${after.n} posts since ${since} and ${before.n} from the three months before are measured, and it takes 8 on each side.`
    : `Posts since ${since}: typical ${Math.round(after.medianViews)} views${fy(after)} (${after.n} posts). The three months before: typical ${Math.round(before.medianViews)} views${fy(before)} (${before.n} posts). Verdict: ${verdict}. Different clips, so treat it as a rough check.`;
  return { verdict, before, since: after, text };
}

const ROLES = ['original', 'recut', 'twin', 'variant', 'round'];

/** The meta.json a clip carries, built from a scorecard plus extras. Throws on a round without its lineage fields. */
export function buildMeta({ batch, id, scorecard = {}, extra = {} }) {
  const sc = scorecard;
  const windows = extra.windows || (Array.isArray(sc.edl) ? sc.edl.map((w) => ({ start: Number(w.start), end: Number(w.end), why: w.why || '' })) : []);
  const meta = {
    id, kind: 'clip',
    source: extra.source || { label: '' },
    topic: extra.topic || sc.title || '',
    hook: extra.hook || sc.hook || '',
    bestLine: extra.bestLine || '',
    landingLine: extra.landingLine || sc.landing_line || '',
    duration: extra.duration ?? sc.duration ?? null,
    scorecard: extra.scorecard || (sc.scores ? { c: sc.scores.completeness, u: sc.scores.understandability, e: sc.scores.editing, conf: sc.confidence } : null),
    long: Boolean(extra.long ?? sc.long), long_why: extra.long_why || sc.long_why || '',
    ytTitle: extra.ytTitle || sc.title || '',
    lane: extra.lane || null,
    asset: extra.asset || `${id}.mp4`,
    batch, editor: extra.editor || 'house', role: extra.role || 'original',
    parentId: extra.parentId || null, variable: extra.variable || null, hypothesis: extra.hypothesis || null,
    lessonApplied: extra.lessonApplied || null,
    sourceKind: extra.sourceKind || null, sourceId: extra.sourceId || null, timeline: extra.timeline || null, timelineOffset: extra.timelineOffset ?? null,
    windows, frame: extra.frame || null,
    setupMode: extra.setupMode || sc.setup_mode || null,
    firstSpeakerWordAt: extra.firstSpeakerWordAt ?? sc.first_speaker_word_at ?? null,
    beat: extra.beat || sc.beat || '',
    postedFirst: extra.postedFirst ?? null,
  };
  for (const k of ['magnet', 'captions', 'lineageId', 'roundN', 'change', 'edit', 'base', 'look', 'hookAlt', 'gate', 'descript']) if (extra[k] !== undefined) meta[k] = extra[k];
  if (!['house', 'descript'].includes(meta.editor)) throw new Error(`editor must be house or descript, not "${meta.editor}"`);
  if (!ROLES.includes(meta.role)) throw new Error(`role must be one of ${ROLES.join(', ')}, not "${meta.role}"`);
  if (meta.role !== 'original' && !meta.parentId) throw new Error(`a ${meta.role} needs parentId (the clip it is compared with)`);
  if (['recut', 'variant', 'round'].includes(meta.role) && !meta.variable) throw new Error(`a ${meta.role} needs variable: the ONE thing it changed`);
  if (meta.role === 'round' && (!meta.lineageId || !(Number(meta.roundN) >= 1) || !meta.change)) throw new Error('a round needs lineageId, roundN (1 or more) and change');
  return meta;
}

/** A clip_registry row from a meta.json. `dir` is the folder the asset sits in. */
export function registryRow({ batch, meta, words = null, dir = null }) {
  const abs = (f) => (!f ? null : path.isAbsolute(f) || !dir ? f : path.join(dir, f));
  return {
    creative_id: meta.id, batch, kind: meta.sourceKind || null,
    editor: meta.editor || 'house', role: meta.role || 'original',
    parent_id: meta.parentId || null, variable: meta.variable || null, hypothesis: meta.hypothesis || null,
    lesson_applied: meta.lessonApplied || null,
    source_id: meta.sourceId || null, timeline: meta.timeline || null, timeline_offset: meta.timelineOffset ?? null,
    windows: Array.isArray(meta.windows) && meta.windows.length ? meta.windows : null,
    render: {
      tool: (meta.editor || 'house') === 'descript' ? 'descript' : meta.edit ? 'plan' : 'coaching-clip',
      asset: abs(meta.asset), edit: abs(meta.edit) || null, base: abs(meta.base) || null, frame: meta.frame || null, look: meta.look || null,
    },
    hook: meta.hook || null, topic: meta.topic || null,
    setup_mode: meta.setupMode || null,
    first_speaker_word_at: meta.firstSpeakerWordAt ?? null,
    beat: meta.beat || null, landing_line: meta.landingLine || null,
    duration: meta.duration ?? null, lane: meta.lane || null, long: Boolean(meta.long),
    scorecard: meta.scorecard || null, words, posted_first: meta.postedFirst ?? null,
    lineage_id: meta.lineageId || null, round_n: meta.roundN ?? null, change: meta.change || null, captions: meta.captions || null,
    gate: meta.gate || null,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Registry rows and booking rows from an approved review gate (Gate 2 of a week): one row per APPROVED clip,
 * plus one post_metrics row per channel week-push booked it on (so the matcher can pin the TikTok video).
 *   data = data.json, sel = selections.json, plan = push-plan.json (or null), results = push-results-real.json (or [])
 */
export function rowsFromGate({ gateDir, batch, data, sel, plan = null, results = [], readWords = () => null }) {
  const approved = new Set((sel?.approved || []).map((a) => a.id));
  const captionOf = new Map((sel?.approved || []).map((a) => [a.id, typeof a.caption === 'string' && a.caption.trim() ? a.caption : null]));
  const textsOf = new Map(((plan && plan.calendar) || []).map((c) => [c.id, c.texts || {}]));
  const clips = [], posts = [];
  for (const c of data?.creatives || []) {
    if (c.kind !== 'clip' || !approved.has(c.id)) continue;
    const asset = c.fullFile || (c.assets || [])[0];
    const abs = asset && !/^https?:/.test(asset) ? (path.isAbsolute(asset) ? asset : path.join(gateDir, String(asset).split('#')[0])) : null;
    const t = textsOf.get(c.id) || {};
    const caption = captionOf.get(c.id) || c.caption || '';
    clips.push({
      creative_id: c.id, batch, kind: c.sourceKind || (c.source && c.source.kind) || null, editor: 'house', role: 'original',
      parent_id: null, variable: null, hypothesis: null, lesson_applied: null,
      source_id: c.sourceId || null, timeline: c.timeline || null, timeline_offset: null,
      windows: Array.isArray(c.windows) && c.windows.length ? c.windows : null,
      render: { tool: c.edit ? 'plan' : 'coaching-clip', asset: abs, edit: c.edit || null, base: c.base || null, frame: c.frame || null, look: c.look || null },
      hook: c.hook || c.label || null, topic: c.topic || null, setup_mode: c.setupMode || null,
      first_speaker_word_at: c.firstSpeakerWordAt ?? null, beat: c.beat || null, landing_line: c.landingLine || null,
      duration: c.duration ?? null, lane: c.lane || null, long: Boolean(c.long), scorecard: c.scorecard || null,
      words: readWords(c, abs), posted_first: null, lineage_id: null, round_n: null, change: null,
      captions: { tiktok: t.tiktok || caption, instagram: t.instagram || caption, facebook: t.facebook || caption, youtube: t.youtube || caption, youtubeTitle: t.youtubeTitle || c.ytTitle || '' },
      gate: { dir: gateDir, id: c.id },
      updated_at: new Date().toISOString(),
    });
  }
  const byKey = new Map(((plan && plan.plan) || []).map((p) => [`${p.id}|${p.channel}`, p]));
  for (const r of results || []) {
    if (!r || !r.ok || !approved.has(r.id) || !r.post_id) continue;
    const p = byKey.get(`${r.id}|${r.channel}`) || {};
    posts.push({ creative_id: r.id, channel: r.channel, buffer_post_id: r.post_id, scheduled_at: r.when || p.when || null, caption: p.text || null, updated_at: new Date().toISOString() });
  }
  return { clips, posts };
}

/** "0-12.4,15-38" -> [[0,12.4],[15,38]] */
export function parseKeep(s) {
  const out = String(s || '').split(',').map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(p);
    if (!m) throw new Error(`bad --keep part "${p}" (want start-end in seconds, e.g. 0-12.4)`);
    const a = Number(m[1]), b = Number(m[2]);
    if (!(b > a)) throw new Error(`--keep part "${p}" ends before it starts`);
    return [a, b];
  });
  if (!out.length) throw new Error('--keep needs at least one start-end part');
  return out;
}

/**
 * Map a keep list in CLIP seconds back to source windows: the clip is its windows played one after another, so
 * clip second t sits in the window whose running total covers it. Returns [{start, end}] in source seconds.
 * Used to re render a cut change from the original recording instead of trimming a finished clip.
 */
export function keepToSource(windows, keep) {
  const segs = (windows || []).map((w) => ({ start: Number(w.start), end: Number(w.end) })).filter((w) => w.end > w.start);
  if (!segs.length) return null;
  const out = [];
  for (const [a, b] of keep) {
    let acc = 0;
    for (const w of segs) {
      const len = w.end - w.start, from = Math.max(a, acc), to = Math.min(b, acc + len);
      if (to - from > 0.01) out.push({ start: +(w.start + (from - acc)).toFixed(3), end: +(w.start + (to - acc)).toFixed(3) });
      acc += len;
    }
  }
  return out;
}

/** A clip's display title: stars off, an internal "(... topic: X)" note unwrapped. */
export function cleanTitle(s) {
  const t = String(s || '').replace(/\*/g, '').trim();
  const m = /^\((?:[^()]*?)topic:\s*(.+)\)$/i.exec(t);
  return (m ? m[1] : t).trim();
}

/** The summary as JSON: nothing private (no word lists, no source ids). */
export function buildSlice({ evidence, pairs, lessons, candidates, runStatus }) {
  const short = (s, n = 90) => (s && s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s || '');
  const card = (ev) => {
    const t = ev.tiktok, top = ev.drops[0] || null;
    return {
      id: ev.id, title: short(cleanTitle(ev.hook || ev.id)), source: sourceName(ev.kind), editor: ev.editor, role: ev.role, parentId: ev.parentId, variable: ev.variable,
      duration: ev.duration ? Math.round(ev.duration) : null, postedAt: t?.postedAt || null, url: t?.permalink || null,
      views: t?.views ?? null, saves: t?.saves ?? null, saveRate: t?.saveRate ?? null, hold3: t?.hold3 ?? null, finishRate: t?.finishRate ?? null,
      avgWatch: t?.avgWatch ?? null, pctWatched: t?.pctWatched ?? null, curve: t ? downsample(t.curve) : [],
      drop: top ? { at: top.at, to: top.to, loss: top.loss, line: top.line } : null, thin: ev.thin,
    };
  };
  const shown = evidence.filter((e) => e.tiktok || e.ig).sort((a, b) => String(b.tiktok?.postedAt || b.batch || '').localeCompare(String(a.tiktok?.postedAt || a.batch || ''))).slice(0, SLICE_MAX_CLIPS);
  return {
    v: 1, updatedAt: runStatus.lastRun, runStatus,
    counts: { clips: evidence.length, measured: evidence.filter((e) => !e.thin).length, onTikTok: evidence.filter((e) => e.tiktok).length },
    clips: shown.map(card),
    pairs: pairs.map((p) => ({ kind: p.kind, aId: p.aId, bId: p.bId, variable: p.variable || null, verdict: p.verdict, why: p.why, rows: p.rows, a: p.a, b: p.b })),
    lessons: { measured: lessons.measured, sentences: lessons.sentences, drops: lessons.drops.map((d) => ({ id: d.id, at: d.at, to: d.to, loss: d.loss, line: d.line })) },
    candidates: candidates.map((c) => ({ id: c.id, variable: c.variable, why: c.why })),
  };
}

// --- loading (shared with clip-loop.mjs) ----------------------------------------------------------------------

/** Everything the lab reads, from the store. */
export async function loadAll(db) {
  const registry = (await db.all('clip_registry')).sort((a, b) => String(b.batch || '').localeCompare(String(a.batch || '')));
  const videos = await db.all('tiktok_metrics');
  const byCreative = new Map(videos.filter((v) => v.creative_id).map((v) => [v.creative_id, v]));
  const ids = new Set(registry.map((r) => r.creative_id));
  const posts = (await db.all('post_metrics', { channel: 'instagram' })).filter((p) => ids.has(p.creative_id) && p.ig_media_id);
  let igByCreative = new Map();
  if (posts.length) {
    const daily = (await db.all('post_metrics_daily', { ig_media_id: posts.map((p) => p.ig_media_id) })).sort((a, b) => String(b.pulled_on).localeCompare(String(a.pulled_on)));
    const newest = new Map();
    for (const d of daily) if (!newest.has(d.ig_media_id)) newest.set(d.ig_media_id, d);
    igByCreative = new Map(posts.map((p) => [p.creative_id, newest.get(p.ig_media_id) || null]));
  }
  return { registry, videos, byCreative, igByCreative };
}

export async function loadSnapshots(db, tiktokIds) {
  if (!tiktokIds.length) return new Map();
  const rows = (await db.all('tiktok_metric_snapshots', { tiktok_id: tiktokIds })).sort((a, b) => String(a.snapshot_at).localeCompare(String(b.snapshot_at)));
  const by = new Map();
  for (const r of rows) { if (!by.has(r.tiktok_id)) by.set(r.tiktok_id, []); by.get(r.tiktok_id).push(r); }
  return by;
}

/** The older clip of a pair, as it stood at the younger clip's age (so both are read at similar ages). */
export function atAge(video, snapshots, ageHours) {
  if (!video || !snapshots?.length || ageHours === null) return video;
  const want = Date.parse(video.create_time) + ageHours * 3600000;
  let best = null;
  for (const s of snapshots) {
    const gap = Math.abs(Date.parse(s.snapshot_at) - want);
    if (!best || gap < best.gap) best = { s, gap };
  }
  if (!best || best.gap > 36 * 3600000) return video;     // nothing close enough: use the latest
  const s = best.s;
  return { ...video, views: s.views ?? video.views, saves: s.saves ?? video.saves, likes: s.likes, comments: s.comments, shares: s.shares, catalog_at: s.catalog_at,
    finish_rate: s.finish_rate, avg_watch_time: s.avg_watch_time, retention_curve: s.retention_curve, traffic_source: s.traffic_source, is_after_7d: s.is_after_7d, as_of: s.snapshot_at };
}

export async function compute(db, cfg = {}) {
  const { registry, videos, byCreative, igByCreative } = await loadAll(db);
  const ev = (clip, tt, ig) => evidenceFor({ clip, tt, ig, ...cfg });
  const evidence = registry.map((clip) => ev(clip, byCreative.get(clip.creative_id) || null, igByCreative.get(clip.creative_id) || null));
  const evById = new Map(evidence.map((e) => [e.id, e]));
  const clipById = new Map(registry.map((c) => [c.creative_id, c]));
  const children = registry.filter((c) => c.parent_id && ['recut', 'twin', 'variant', 'round'].includes(c.role) && clipById.has(c.parent_id));
  const snaps = await loadSnapshots(db, children.flatMap((c) => [byCreative.get(c.parent_id)?.tiktok_id, byCreative.get(c.creative_id)?.tiktok_id]).filter(Boolean));
  const pairs = children.map((child) => {
    const parent = clipById.get(child.parent_id);
    let a = evById.get(parent.creative_id), b = evById.get(child.creative_id);
    const pv = byCreative.get(parent.creative_id), cv = byCreative.get(child.creative_id);
    if (pv && cv && a.tiktok && b.tiktok && a.tiktok.ageHours !== null && b.tiktok.ageHours !== null) {
      if (a.tiktok.ageHours > b.tiktok.ageHours) a = ev(parent, atAge(pv, snaps.get(pv.tiktok_id), b.tiktok.ageHours), null);
      else if (b.tiktok.ageHours > a.tiktok.ageHours) b = ev(child, atAge(cv, snaps.get(cv.tiktok_id), a.tiktok.ageHours), null);
    }
    return { kind: child.role, variable: child.variable, ...compare(a, b) };
  });
  return { registry, videos, evidence, pairs, lessons: lessonsFrom(evidence), candidates: candidatesFrom(evidence) };
}

// --- command line ------------------------------------------------------------------------------------------------

const IS_MAIN = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
const USAGE = `usage: clip-lab.mjs <command> --client <slug> [--dry-run]

  register --gate <gate folder>            the approved clips of a submitted review gate (and what week-push booked)
  register <batch> [--no-transcribe]       the <id>.meta.json files in <cache>/<brand>/clips/<batch>/
  meta <batch> <id> [--scorecard <file>] [--json '<fields>']   write <id>.meta.json
  recipe <id>                              the commands that rebuild a stored clip
  trim --input <mp4> --keep "0-12.4,15-38" --out <mp4>
  raw <id> --out <mp4> [--pad 2]           the uncut source moment
  analyze | lessons | candidates | pairs [--json]
  outliers [--x 5] [--json]
  buffer-check --since YYYY-MM-DD
  report [--out <file>]                    the summary as JSON`;

if (IS_MAIN) {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); process.exit(0); }
  const flags = { dryRun: false, json: false, noTranscribe: false, out: null, scorecard: null, extra: null, input: null, keep: null, pad: 2, x: null, gate: null, since: null };
  const args = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--json' && (argv[i + 1] === undefined || !/^[[{]/.test(argv[i + 1]))) flags.json = true;
    else if (a === '--json') flags.extra = argv[++i];
    else if (a === '--no-transcribe') flags.noTranscribe = true;
    else if (a === '--client') i++;
    else if (['--out', '--scorecard', '--input', '--keep', '--x', '--gate', '--since'].includes(a)) flags[a.slice(2)] = argv[++i];
    else if (a === '--pad') flags.pad = Number(argv[++i]);
    else if (a.startsWith('--client=')) continue;
    else if (a.startsWith('--')) { console.error(`unknown flag ${a}\n${USAGE}`); process.exit(1); }
    else args.push(a);
  }
  const DRY = flags.dryRun;
  const log = (...a) => console.log('[clip-lab]', ...a);
  const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
  const cmd = args[0];

  if (cmd === 'trim') {
    try {
      if (!flags.input || !flags.keep || !flags.out) throw new Error('trim needs --input <mp4> --keep "a-b,c-d" --out <mp4>');
      if (!fs.existsSync(flags.input)) throw new Error(`no such file ${flags.input}`);
      const parts = parseKeep(flags.keep);
      const v = parts.map(([a, b], i) => `[0:v]trim=start=${a}:end=${b},setpts=PTS-STARTPTS[v${i}];[0:a]atrim=start=${a}:end=${b},asetpts=PTS-STARTPTS[a${i}]`).join(';');
      const cat = `${parts.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${parts.length}:v=1:a=1[v][a]`;
      const total = parts.reduce((s, [a, b]) => s + (b - a), 0);
      if (DRY) { log(`[dry-run] would keep ${parts.length} part(s), ${total.toFixed(1)}s, to ${flags.out}`); process.exit(0); }
      execFileSync(tool('ffmpeg'), ['-nostdin', '-y', '-loglevel', 'error', '-i', flags.input, '-filter_complex', `${v};${cat}`, '-map', '[v]', '-map', '[a]',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-movflags', '+faststart', flags.out], { stdio: 'inherit' });
      log(`kept ${parts.length} part(s), ${total.toFixed(1)}s, to ${flags.out}`);
      process.exit(0);
    } catch (e) { console.error(`[clip-lab] trim failed: ${e.message}`); process.exit(1); }
  }

  const slug = clientSlug(argv);
  if (!slug) { console.error('[clip-lab] pass --client <slug>'); process.exit(2); }
  let project;
  try { project = await loadProject(slug); } catch (e) { console.error(`[clip-lab] ${e.message}`); process.exit(2); }
  const cfg = labConfig(project);
  const db = loopStore({ slug });
  const CLIPS_DIR = path.join(cacheDir(slug), 'clips');

  const getClip = async (id) => { const r = (await db.all('clip_registry', { creative_id: id }))[0]; if (!r) throw new Error(`no clip "${id}" in the registry (register its batch first)`); return r; };

  const probeDuration = (file) => {
    try { const d = Number(execFileSync(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim()); return Number.isFinite(d) ? Math.round(d * 10) / 10 : null; } catch { return null; }
  };
  const transcribe = (asset) => {
    if (flags.noTranscribe || DRY || !asset || !fs.existsSync(asset)) return null;
    const audio = path.join(cacheDir(slug), 'cliplab', `${path.basename(asset)}.m4a`);
    fs.mkdirSync(path.dirname(audio), { recursive: true });
    try {
      execFileSync(tool('ffmpeg'), ['-nostdin', '-y', '-loglevel', 'error', '-i', asset, '-vn', '-c:a', 'aac', '-b:a', '96k', audio]);
      return JSON.parse(execFileSync(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'transcribe-words.mjs'), audio], { maxBuffer: 1 << 24, encoding: 'utf8' }));
    } catch (e) { console.error(`[clip-lab] ${path.basename(asset)}: transcription failed (${String(e.message).slice(0, 120)}); registered without word timings`); return null; }
    finally { fs.rmSync(audio, { force: true }); }
  };

  const COMMANDS = {
    async meta() {
      const [batch, id] = [args[1], args[2]];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(batch || '') || !id) throw new Error('meta needs <batch YYYY-MM-DD> <id>');
      const scorecard = flags.scorecard ? readJson(flags.scorecard) : null;
      if (flags.scorecard && !scorecard) throw new Error(`cannot read scorecard ${flags.scorecard}`);
      let extra = {};
      if (flags.extra) { try { extra = JSON.parse(flags.extra); } catch (e) { throw new Error(`--json is not valid JSON: ${e.message}`); } }
      const file = path.join(CLIPS_DIR, batch, `${id}.meta.json`);
      const prev = readJson(file) || {};
      const meta = buildMeta({ batch, id, scorecard: scorecard || {}, extra: { ...prev, ...extra } });
      if (meta.role === 'original') { const why = durationProblem(meta.duration, meta) || scorecardProblem(meta.scorecard); if (why) throw new Error(`${id}: ${why}`); }
      if (DRY) { console.log(JSON.stringify(meta, null, 1)); log(`[dry-run] would write ${file}`); return; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(meta, null, 1));
      log(`wrote ${file} (${meta.role}${meta.parentId ? `, compared with ${meta.parentId}` : ''})`);
    },
    async register() {
      if (flags.gate) {
        const gateDir = path.resolve(flags.gate);
        const data = readJson(path.join(gateDir, 'data.json')), sel = readJson(path.join(gateDir, 'selections.json'));
        if (!data || !sel) throw new Error(`${gateDir} has no data.json or no selections.json (the page was not submitted)`);
        const batch = args[1] || new Date().toISOString().slice(0, 10);
        const { clips, posts } = rowsFromGate({ gateDir, batch, data, sel, plan: readJson(path.join(gateDir, 'push-plan.json')), results: readJson(path.join(gateDir, 'push-results-real.json')) || [],
          readWords: (c, abs) => readJson(path.join(gateDir, `${c.id}.words.clip.json`)) || (abs ? readJson(abs.replace(/\.mp4$/i, '.words.clip.json')) : null) || transcribe(abs) });
        for (const c of clips) { if (c.duration == null && c.render.asset) c.duration = probeDuration(c.render.asset); log(`${c.creative_id}: ${c.duration ?? '?'}s, words ${c.words ? c.words.length : 0}, ${posts.filter((p) => p.creative_id === c.creative_id).map((p) => p.channel).join(' + ') || 'not booked yet'}`); }
        if (DRY) { log(`[dry-run] would register ${clips.length} clip(s) and ${posts.length} booking(s)`); return; }
        await db.upsert('clip_registry', clips); await db.upsert('post_metrics', posts);
        log(`registered ${clips.length} clip(s) and ${posts.length} booking(s) from ${gateDir}`);
        return;
      }
      const batch = args[1];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(batch || '')) throw new Error('register needs <batch YYYY-MM-DD> or --gate <folder>');
      const dir = path.join(CLIPS_DIR, batch);
      if (!fs.existsSync(dir)) throw new Error(`no clips folder ${dir}`);
      const metas = fs.readdirSync(dir).filter((f) => f.endsWith('.meta.json')).map((f) => readJson(path.join(dir, f))).filter((m) => m && m.id && m.kind === 'clip');
      if (!metas.length) throw new Error(`no clip meta files in ${dir}`);
      const rows = [];
      for (const meta of metas) {
        const asset = path.join(dir, meta.asset || `${meta.id}.mp4`);
        const own = readJson(path.join(dir, `${meta.id}.words.clip.json`));
        const words = Array.isArray(own) && own.length ? own : transcribe(asset);
        const row = registryRow({ batch, meta, words, dir });
        if (row.duration === null) row.duration = probeDuration(asset);
        rows.push(row);
        log(`${row.creative_id}: ${row.role} · ${row.render.tool} · ${row.windows ? `${row.windows.length} windows` : 'no edit list'} · ${row.duration ?? '?'}s · words ${words ? words.length : 0}`);
      }
      if (DRY) { log(`[dry-run] would register ${rows.length} clips for ${batch}`); return; }
      // never blank word timings a clip already has
      const have = new Map((await db.all('clip_registry', { creative_id: rows.map((r) => r.creative_id) })).map((r) => [r.creative_id, r]));
      for (const r of rows) if (!r.words && have.get(r.creative_id)?.words) r.words = have.get(r.creative_id).words;
      await db.upsert('clip_registry', rows);
      log(`registered ${rows.length} clips for ${batch}`);
    },
    async recipe() {
      const clip = await getClip(args[1] || '');
      for (const line of recipeLines(clip, { slug, plugin: PLUGIN_ROOT })) console.log(line);
    },
    async raw() {
      const clip = await getClip(args[1] || '');
      if (!flags.out) throw new Error('raw needs --out <mp4>');
      const w = clip.windows || [];
      if (!w.length || !clip.source_id) throw new Error(`${clip.creative_id} has no stored source or edit list`);
      const start = Math.max(0, Math.min(...w.map((x) => Number(x.start))) - flags.pad);
      const end = Math.max(...w.map((x) => Number(x.end))) + flags.pad;
      const span = end - start;
      if (span > TWIN_MAX_SPAN + 2 * flags.pad) throw new Error(`${clip.creative_id} spans ${Math.round(span)}s of source; a twin may start from at most ${TWIN_MAX_SPAN}s`);
      if (DRY) { log(`[dry-run] would cut ${mmss(start)} to ${mmss(end)} (${span.toFixed(1)}s) of ${clip.source_id} to ${flags.out}`); return; }
      let src = clip.source_id;
      if (clip.timeline === 'vimeo' || clip.timeline === 'riverside') {
        const script = clip.timeline === 'vimeo' ? ['vimeo.mjs', 'signed-url', clip.source_id] : ['riverside.mjs', 'signed-url', clip.source_id, '--track=composed'];
        src = execFileSync(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', script[0]), ...script.slice(1), '--client', slug], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').pop();
        if (!/^https?:\/\//.test(src)) throw new Error(`no source link for ${clip.source_id}`);
      }
      fs.mkdirSync(path.dirname(path.resolve(flags.out)), { recursive: true });
      execFileSync(tool('ffmpeg'), ['-nostdin', '-y', '-loglevel', 'error', '-ss', String(start), '-i', src, '-t', String(span),
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', flags.out], { stdio: 'inherit' });
      log(`raw moment ${mmss(start)} to ${mmss(end)} (${span.toFixed(1)}s) to ${flags.out}`);
    },
    async analyze() { const c = await compute(db, cfg); if (flags.json) console.log(JSON.stringify(c.evidence, null, 1)); else printEvidence(c.evidence); },
    async lessons() { const c = await compute(db, cfg); if (flags.json) console.log(JSON.stringify(c.lessons, null, 1)); else printLessons(c.lessons, cfg); },
    async pairs() { const c = await compute(db, cfg); if (flags.json) console.log(JSON.stringify(c.pairs, null, 1)); else printPairs(c.pairs); },
    async candidates() {
      const c = await compute(db, cfg);
      if (flags.json) { console.log(JSON.stringify(c.candidates, null, 1)); return; }
      if (!c.candidates.length) { console.log('No recut candidates yet (it needs measured originals with a weak opening or a located drop).'); return; }
      for (const x of c.candidates) console.log(`${x.id}: ${x.variable}. ${x.why}`);
    },
    async outliers() {
      const c = await compute(db, cfg); const x = Number(flags.x || 5); const rows = ownOutliers(c.evidence, x);
      if (flags.json) { console.log(JSON.stringify(rows, null, 1)); return; }
      if (!rows.length) { console.log(`No clip is at ${x}x the brand's median views yet.`); return; }
      for (const r of rows) console.log(`${r.id} (${r.platform}): ${r.views} views, ${r.multiple}x the median of ${r.median}.${r.hook ? ` Hook: ${r.hook}` : ''}`);
    },
    async 'buffer-check'() {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(flags.since || '')) throw new Error('buffer-check needs --since YYYY-MM-DD (the day posting moved to Buffer)');
      console.log(bufferCheck(await db.all('tiktok_metrics'), flags.since).text);
    },
    async report() {
      const c = await compute(db, cfg);
      const slice = buildSlice({ ...c, runStatus: { lastRun: new Date().toISOString(), result: 'ok' } });
      const file = flags.out || path.join(cacheDir(slug), 'cliplab', 'report.json');
      if (DRY) { log(`[dry-run] report: ${slice.clips.length} clips, ${slice.counts.measured} measured, ${slice.pairs.length} pairs`); return; }
      fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(slice, null, 1));
      log(`report: ${slice.clips.length} clips, ${slice.counts.measured} measured, ${slice.pairs.length} pairs, written to ${file}`);
    },
  };
  if (!COMMANDS[cmd]) { console.error(`unknown command "${cmd}"\n${USAGE}`); process.exit(1); }
  try { await COMMANDS[cmd](); process.exit(0); }
  catch (e) { console.error(`[clip-lab] ${cmd} failed: ${e.message || e}`); process.exit(1); }
}

/** The commands that rebuild a stored clip, as lines to print. */
export function recipeLines(clip, { slug, plugin = '$PLUGIN' }) {
  const out = [`# ${clip.creative_id} · ${clip.kind || '?'} · ${clip.duration}s · hook: ${clip.hook || ''}`];
  const srcFlag = clip.timeline === 'vimeo' ? `--video ${clip.source_id}` : clip.timeline === 'riverside' ? `--recording ${clip.source_id}` : clip.source_id ? `--src ${JSON.stringify(clip.source_id)}` : null;
  const w = clip.windows || [];
  if (clip.render?.edit) out.push(`# This clip has an edit plan: ${clip.render.edit}. A round copies the plan with clip-loop.mjs replan and renders it with the same tool that made the original.`);
  if (srcFlag && w.length) {
    const cuts = w.map((x) => `--cut "${Number(x.start).toFixed(3)}+${(Number(x.end) - Number(x.start)).toFixed(3)}"`).join(' ');
    out.push(`node "${plugin}/scripts/coaching-clip.mjs" --client ${slug} ${srcFlag} ${cuts}${clip.render?.frame ? ` --frame ${clip.render.frame}` : ''} --hook ${JSON.stringify(clip.hook || '')} --out <new-id>.mp4`);
    out.push(`node "${plugin}/scripts/clip-master.mjs" <new-id>.mp4 --in-place`);
    out.push('# A recut changes ONE of: the first --cut (opening), a middle --cut (cut the middle), the last --cut (trim the end), or --hook.');
  } else {
    out.push('# No source and edit list are stored, so a cut change trims the finished clip and a hook change is not possible:');
    out.push(`node "${plugin}/modules/loops/clip-lab.mjs" trim --input ${JSON.stringify(clip.render?.asset || `${clip.creative_id}.mp4`)} --keep "<start-end,... in clip seconds>" --out <new-id>.mp4`);
  }
  if (Array.isArray(clip.words) && clip.words.length) {
    out.push('# clip time and the words spoken (every 5 s):');
    for (let t = 0; t < (clip.duration || 0); t += 5) out.push(`#   ${mmss(t)}  ${wordsBetween(clip.words, t, t + 5, 20)}`);
  }
  return out;
}

function printEvidence(evidence) {
  for (const ev of evidence) {
    const t = ev.tiktok;
    const head = `${ev.id.padEnd(18)} ${String(ev.role).padEnd(8)} ${ev.duration ? `${Math.round(ev.duration)}s` : '?'}`.padEnd(36);
    if (!t) { console.log(`${head} ${ev.thin}`); continue; }
    console.log(`${head} views ${t.views} · saves ${t.saves} (${pct(t.saveRate, 2)}) · held at 3s ${pct(t.hold3)} · watched ${pct(t.pctWatched)} · finished ${pct(t.finishRate)} · age ${t.ageHours}h${ev.thin ? ` · THIN: ${ev.thin}` : ''}`);
    for (const d of ev.drops) console.log(`${' '.repeat(36)} lost ${Math.round(d.loss * 100)} points ${mmss(d.at)} to ${mmss(d.to)}: "${d.line}"`);
  }
}
function printPairs(pairs) {
  if (!pairs.length) { console.log('No pairs yet (a pair is a clip and a recut or loop round of it).'); return; }
  for (const p of pairs) {
    console.log(`${p.kind === 'round' ? 'Best cut vs loop round' : 'Original vs recut'} (${p.variable}): ${p.aId} vs ${p.bId}: ${p.verdict}${p.why ? ` (${p.why})` : ''}`);
    for (const r of p.rows) console.log(`   ${r.measure.padEnd(26)} ${pct(r.a, r.key === 'saveRate' ? 2 : 0).padStart(7)} vs ${pct(r.b, r.key === 'saveRate' ? 2 : 0).padStart(7)}${r.lead ? `  <- ${r.lead === 'a' ? p.aId : p.bId}` : ''}`);
  }
}
function printLessons(lessons, cfg) {
  console.log(`Measured clips (originals, at least ${cfg.minViews} views and ${cfg.minAgeH} hours old): ${lessons.measured}`);
  if (!lessons.sentences.length) console.log(`No lesson can be stated yet: it takes ${GROUP_MIN} measured clips in each of two groups.`);
  for (const s of lessons.sentences) console.log(`- ${s.text}${s.thin ? ' (still a small sample)' : ''}`);
  for (const d of lessons.drops) console.log(`  ${d.id}: lost ${Math.round(d.loss * 100)} points ${mmss(d.at)} to ${mmss(d.to)} during "${d.line}"`);
}
