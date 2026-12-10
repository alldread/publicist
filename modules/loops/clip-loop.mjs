#!/usr/bin/env node
/**
 * clip-loop.mjs: the TikTok retention clip loop. Every new clip goes to TikTok first. Once it has enough views and
 * age, it is judged on its own retention curve, gets ONE change at a time (a round), and the round is posted to TikTok
 * again, up to a few rounds. The best cut (the winner) then goes to Instagram as a trial reel, plus Facebook and a
 * YouTube Short. Every round and every winner goes through the review page first: nothing posts without a person's
 * approval (modules/publish/approval.mjs).
 *
 *   clip-loop.mjs open --client <slug>              a lineage for every clip matched on TikTok since the start date
 *   clip-loop.mjs judge [<lineage>] --client <slug> [--as-of ISO]
 *                                                   judge rounds, apply the stop rules, pick the next change,
 *                                                   write rounds/<root>-r<n>.json for the round maker
 *   clip-loop.mjs make <round> --client <slug> [--file <mp4>]
 *                                                   make the round: re render from the source recording with
 *                                                   scripts/coaching-clip.mjs (cut or hook change), or trim the
 *                                                   finished clip when no source is stored. --file registers a
 *                                                   round rendered elsewhere (an edit plan clip).
 *   clip-loop.mjs replan <plan.json> --slug <round> --out <file> [--keep "a-b,c-d"] [--hook "..."] [--base <mp4>]
 *                                                   an edit plan with the one change applied (words and cues shifted)
 *   clip-loop.mjs gate --client <slug>              put every made round and every winner due into a review gate
 *   clip-loop.mjs post <round> --client <slug>      an APPROVED round to TikTok through Buffer at the next loop slot
 *   clip-loop.mjs skip <round> --why "..." --client <slug>
 *                                                   a round that could not be made: that change is never retried
 *   clip-loop.mjs winner [<lineage>] --client <slug>
 *                                                   publish APPROVED winners: Instagram trial reel, Facebook, YouTube
 *   clip-loop.mjs status | report [--json] | ledger --client <slug>
 *   clip-loop.mjs tick --client <slug> [--force] [--no-read] [--no-maker]
 *                                                   the scheduled job: read TikTok, open, judge, make, gate,
 *                                                   publish approved winners, post approved rounds, write the ledger
 *
 * --dry-run (or CLIPLOOP_DRY=1): reads happen, nothing is written, rendered, posted or published, and no approval is
 * needed because nothing is sent. CLIPLOOP_OFF=1 turns tick off.
 * Exit codes: 0 ok · 1 error · 2 config missing · 3 partial.
 * Settings: loops.clip_loop in brand.yaml (projects/example/brand.yaml). Method: modules/loops/rules/clip-loop.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { getKey, cacheDir, clientSlug, loadProject, projectGet, projectKey, moduleOn, bufferCmd, tool, PLUGIN_ROOT } from '../../lib/env.mjs';
import { makeClock, defaultZone, ymdShift } from '../../lib/clock.mjs';
import { notify } from '../../lib/notify.mjs';
import { loopStore } from './loop-store.mjs';
import { loadAll, loadSnapshots, atAge, evidenceFor, compare, retainedAt, wordsBetween, median, cleanTitle, pct, mmss, parseKeep, keepToSource, MIN_VIEWS, MIN_AGE_H } from './clip-lab.mjs';
import { captionHead, labAccount, onLab } from './tiktok-metrics.mjs';

// --- the method (kept as is) -----------------------------------------------------------------------------------

export const BEHIND_STOP = 2;              // two rounds in a row behind the best cut: stop
export const MAX_LINEAGE_DAYS = 21;
export const THIN_DAYS = 7;                // an original still thin after this many days ends
export const FINISH_GAP = 0.05;
export const LONG_S = 45;                  // a weak finish only matters on a clip longer than this
export const MID_START = 10;               // mid clip drops are looked for from here (the opening swipe away is over)
export const MID_WINDOW = 3;
export const MID_MIN = 0.04;               // a window must lose 4 points
export const MID_EXCESS = 0.03;            // and 3 points more than the clip's own decay predicts
export const MID_RATIO = 2;                // and at least twice the decay
export const MID_FLOOR = 0.10;             // under 10% still watching, a window is a handful of viewers
export const MID_CLIFF = 1.5;              // and at least this many times what the window before it lost
export const LINEAGE_GAP_H = 48;           // a lineage never posts twice inside this
export const LEAD_MIN = 60;
export const SIBLING_WINDOW_H = 12;        // never inside this of a TikTok post with the same caption opening
export const MAX_TRIALS_PER_DAY = 2;
export const TOO_EARLY_RECHECK_H = 6;
export const CHANGES = { tighter_setup: 'tighter setup', new_hook: 'new hook', later_start: 'later start', cut_middle: 'cut the middle', trim_end: 'trim the end' };
export const DONE_REASONS = {
  nothing_to_fix: 'Nothing left to fix: the opening reaches the target, or every opening change has been tried.',
  max_rounds: 'The last round has run.',
  behind_twice: 'Two rounds in a row did worse than the best cut.',
  already_on_instagram: 'The moment was already on Instagram, so this one only taught a lesson.',
  expired: 'Three weeks passed.',
  thin: 'It never reached enough views on TikTok.',
  failed_render: 'A round could not be made cleanly.',
  winner_rejected: 'The winner was turned down on the review page.',
};
const OPEN_STATES = ['waiting', 'round_due', 'round_scheduled', 'winner_due', 'winner_gated'];
const IG_CHANNELS = ['instagram', 'ig', 'ig-notify'];

// --- brand settings (one person's taste became these; defaults are sensible) ----------------------------------

export const DEFAULTS = {
  enabled: false, start_date: null, slots: ['12:00', '17:00'], days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
  target_hold: 0.70, max_rounds: 3, min_views: MIN_VIEWS, min_age_hours: MIN_AGE_H, max_per_day: 2, winner_time: '12:00',
  winner_channels: ['instagram', 'facebook', 'youtube'], opening_only: true, hook_max_words: 16, run_times: ['06:15', '13:00'],
  round_maker_check: true, youtube_title_suffix: '', tiktok_handle: '', lab_handle: '',
};
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export function parseClockTime(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`"${s}" is not a time like 12:00`);
  return [Number(m[1]), Number(m[2])];
}
export function parseDays(list) {
  return (list || []).map((d) => {
    if (Number.isInteger(d) && d >= 0 && d <= 6) return d;
    const i = DAY_NAMES.indexOf(String(d).toLowerCase().slice(0, 3));
    if (i < 0) throw new Error(`"${d}" is not a day of the week`);
    return i;
  });
}
/** The loop's settings for a brand: loops.clip_loop over DEFAULTS. */
export function loopConfig(project) {
  const raw = { ...DEFAULTS, ...((project && projectGet(project, 'loops.clip_loop')) || {}) };
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const start = raw.start_date ? String(raw.start_date).slice(0, 10) : null;
  if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new Error('loops.clip_loop.start_date must look like 2030-01-31');
  return {
    enabled: project ? moduleOn(project, 'clip_loop', 'loops.clip_loop.enabled') : false, startDate: start,
    slots: (raw.slots || []).map(parseClockTime), days: parseDays(raw.days), targetHold: num(raw.target_hold, DEFAULTS.target_hold),
    maxRounds: num(raw.max_rounds, DEFAULTS.max_rounds), minViews: num(raw.min_views, MIN_VIEWS), minAgeH: num(raw.min_age_hours, MIN_AGE_H),
    maxPerDay: num(raw.max_per_day, DEFAULTS.max_per_day), winnerAt: parseClockTime(raw.winner_time), winnerChannels: [].concat(raw.winner_channels || []).map(String),
    openingOnly: raw.opening_only !== false, hookMaxWords: num(raw.hook_max_words, 16), runTimes: (raw.run_times || []).map(String),
    roundMakerCheck: raw.round_maker_check !== false, ytSuffix: String(raw.youtube_title_suffix || ''),
    tiktokHandle: String(raw.tiktok_handle || ''), tz: defaultZone(project),
  };
}

// --- pure helpers ----------------------------------------------------------------------------------------------

const r3 = (x) => Math.round(x * 1000) / 1000;
const r2 = (x) => Math.round(x * 100) / 100;
// a sentence ends on punctuation, or (transcribed words often carry none) where the next word is capitalized (not "I")
const isSentenceEnd = (w, next = null) => /[.?!]["')]*$/.test(String(w?.word || '').trim()) || Boolean(next && /^[A-Z]/.test(String(next.word || '').trim()) && String(next.word || '').trim() !== 'I');
const SNAP_S = 2.5;   // a cut edge moves to a sentence boundary this close
const plain = (s) => String(s || '').replace(/[–—]/g, ',').replace(/\s+-\s+/g, ', ').replace(/\*/g, '').trim();

function losses(curve, from, to) {
  const out = [];
  for (let t = from; t < to; t++) {
    const a = retainedAt(curve, t), b = retainedAt(curve, t + 1);
    if (a === null || b === null) continue;
    out.push(a - b);
  }
  return out;
}

/**
 * A real mid clip drop: a 3 second window after second 10 that loses at least 4 points, at least 3 points more than
 * the clip's OWN decay predicts (its median per second loss over the same stretch, times 3), at least twice that
 * decay, at least 1.5 times what the window right before it lost (a cliff, not a slope still settling), while at
 * least 10% are still watching. Ranked by the excess, one per place.
 */
export function midDrop(curve, duration, words, { start = MID_START, win = MID_WINDOW, max = 2 } = {}) {
  if (!Array.isArray(curve) || curve.length < 4 || !duration) return [];
  const end = Math.floor(duration) - win;
  if (end - start < win) return [];
  const fade = Math.max(0, median(losses(curve, start, end)) || 0);
  const windows = [];
  for (let t = start; t + win <= end; t++) {
    const a = retainedAt(curve, t), b = retainedAt(curve, t + win);
    if (a === null || b === null || a < MID_FLOOR) continue;
    const loss = a - b, expected = win * fade, excess = loss - expected;
    const p0 = retainedAt(curve, t - win);
    const before = p0 === null ? 0 : Math.max(0, p0 - a);
    if (loss >= MID_MIN && excess >= MID_EXCESS && loss >= MID_RATIO * expected && loss >= MID_CLIFF * before) windows.push({ at: t, to: t + win, loss, excess, retained: a });
  }
  windows.sort((x, y) => y.excess - x.excess);
  const picked = [];
  for (const w of windows) {
    if (picked.some((p) => Math.abs(p.at - w.at) < win)) continue;
    picked.push({ at: w.at, to: w.to, loss: r3(w.loss), excess: r3(w.excess), retained: r3(w.retained), line: wordsBetween(words, w.at - 0.5, w.to) });
    if (picked.length >= max) break;
  }
  return picked;
}

/** The account's typical clip: medians over the measured originals of the last 90 days. */
export function benchmarksFrom(evidence, { now = Date.now(), days = 90 } = {}) {
  const usable = evidence.filter((e) => !e.thin && e.tiktok && e.role === 'original' && e.editor === 'house'
    && (e.tiktok.ageHours === null || e.tiktok.ageHours <= days * 24));
  const since = usable.map((e) => e.tiktok.postedAt).filter(Boolean).sort()[0] || null;
  return {
    hold3: median(usable.map((e) => e.tiktok.hold3)), watched: median(usable.map((e) => e.tiktok.pctWatched)),
    finished: median(usable.map((e) => e.tiktok.finishRate)), n: usable.length, since,
  };
}

/**
 * What is wrong with a cut. The opening is judged against a TARGET (brand setting, default 70% still watching at
 * 3 seconds) or the typical clip, whichever is higher: judged against its own median alone, a loop can only fix
 * clips worse than average, so the average never moves.
 */
export function findings(ev, bench, words = [], { targetHold = DEFAULTS.target_hold } = {}) {
  const t = ev?.tiktok;
  if (!t || ev.thin) return null;
  const noise = (x, n) => (x !== null && x !== undefined && n > 0 ? 1.64 * Math.sqrt((x * (1 - x)) / n) : 1);
  const bar = Math.max(targetHold, bench.hold3 ?? 0);
  const weakOpening = t.hold3 !== null && bar - t.hold3 > 0 && bar - t.hold3 >= noise(t.hold3, t.views);
  const firstWord = ev.firstSpeakerWordAt ?? null;
  const slowSetup = firstWord !== null && firstWord > 3;
  const drops = midDrop(t.curve, ev.duration, words);
  const weakFinish = Boolean(ev.duration > LONG_S && t.finishRate !== null && bench.finished !== null && bench.finished !== undefined && bench.finished - t.finishRate >= Math.max(FINISH_GAP, noise(t.finishRate, t.views)));
  return {
    weakOpening, slowSetup, slowSetupAt: firstWord, drop: drops[0] || null, drops, weakFinish,
    measures: { hold3: t.hold3, pctWatched: t.pctWatched, finishRate: t.finishRate, views: t.views, ageHours: t.ageHours, typicalHold: bench.hold3, targetHold: bar, typicalFinish: bench.finished, typicalWatched: bench.watched },
  };
}

/** ONE change, in order, skipping anything already tried in the lineage; null = nothing left to fix. */
export function pickChange(f, tried = [], { openingOnly = true } = {}) {
  if (!f) return null;
  const used = new Set((tried || []).map((c) => c.change));
  const can = (c) => !used.has(c);
  if (f.weakOpening && f.slowSetup && can('tighter_setup')) return 'tighter_setup';
  if (f.weakOpening && can('new_hook')) return 'new_hook';
  if (f.weakOpening && can('later_start')) return 'later_start';
  if (openingOnly) return null;
  if (f.drop && can('cut_middle')) return 'cut_middle';
  if (f.weakFinish && can('trim_end')) return 'trim_end';
  return null;
}

/** The measured reason for a change, in plain words with the counts. */
export function whyFor(change, f) {
  const m = f.measures;
  const held = `Held ${pct(m.hold3)} at 3 seconds against the ${pct(m.targetHold)} target (typical ${pct(m.typicalHold)}, ${m.views} views)`;
  if (change === 'tighter_setup') return `${held}, and the speaker does not start until ${mmss(f.slowSetupAt ?? 0)}.`;
  if (change === 'new_hook' || change === 'later_start') return `${held}.`;
  if (change === 'cut_middle' && f.drop) return `Lost ${Math.round(f.drop.loss * 100)} points between ${mmss(f.drop.at)} and ${mmss(f.drop.to)}, ${Math.round(f.drop.excess * 100)} more than the clip's own fade${f.drop.line ? `, during "${plain(f.drop.line)}"` : ''} (${m.views} views).`;
  if (change === 'trim_end') return `Finished by ${pct(m.finishRate)} against a typical ${pct(m.typicalFinish)} on a clip over ${LONG_S} seconds (${m.views} views).`;
  return '';
}

/**
 * The keep map (clip seconds of the best cut) for a cut change, snapped to word edges. null = the change cannot be
 * made from this cut (no sentence boundary in reach, say), which the judge then marks tried and moves past.
 */
export function keepFor(change, { words = [], duration, firstSpeakerWordAt = null, drop = null }) {
  const end = Number(duration);
  if (!(end > 0)) return null;
  if (change === 'tighter_setup') {
    const s = Math.max(0, (firstSpeakerWordAt ?? 0) - 0.3);
    return s > 0.2 ? [[r2(s), r2(end)]] : null;
  }
  if (change === 'later_start') {
    let startAt = null;
    for (let i = 0; i < words.length - 1; i++) {
      const w = words[i];
      if (w.end >= 3 && (isSentenceEnd(w, words[i + 1]) || words[i + 1].start - w.end >= 0.6)) { startAt = words[i + 1].start; break; }
    }
    if (startAt === null || startAt > end * 0.5) return null;
    return [[r2(Math.max(0, startAt - 0.15)), r2(end)]];
  }
  if (change === 'cut_middle' && drop) {
    const from = drop.at - 0.5, to = drop.to;
    const firstIdx = words.findIndex((w) => w.start >= from);
    let cutStart = firstIdx >= 0 ? words[firstIdx].start : from;
    let cutEnd = to;
    for (let i = Math.max(firstIdx, 0); i < words.length; i++) { if (words[i].end <= to + 0.5) cutEnd = words[i].end; else break; }
    for (let i = firstIdx - 1; i >= 0; i--) { if (isSentenceEnd(words[i], words[i + 1])) { if (cutStart - words[i + 1].start <= SNAP_S) cutStart = words[i + 1].start; break; } }
    for (let i = Math.max(firstIdx, 0); i < words.length; i++) { if (words[i].end >= cutEnd && isSentenceEnd(words[i], words[i + 1])) { if (words[i].end - cutEnd <= SNAP_S) cutEnd = words[i].end; break; } }
    // the clip's own joints (a word marked br starts after a cut the tight pass made): a cut on a joint is seamless
    const joints = words.map((w, i) => (w.br && i > 0 ? { at: w.start, before: words[i - 1].end } : null)).filter(Boolean);
    const js = joints.find((j) => Math.abs(j.at - cutStart) <= SNAP_S && j.at < cutEnd);
    if (js) cutStart = js.at;
    const je = joints.find((j) => Math.abs(j.before - cutEnd) <= SNAP_S && j.before > cutStart);
    if (je) cutEnd = je.before;
    if (cutEnd - cutStart < 1) cutEnd = cutStart + Math.max(1, to - from);
    if (cutStart <= 0.5 || cutEnd >= end - 1) return null;
    return [[0, r2(cutStart)], [r2(cutEnd), r2(end)]];
  }
  if (change === 'trim_end') {
    const limit = Math.min(LONG_S, drop ? drop.at : LONG_S);
    let endAt = null;
    for (let i = words.length - 1; i >= 0; i--) { const w = words[i]; if (w.end <= limit && isSentenceEnd(w, words[i + 1])) { endAt = w.end; break; } }
    if (endAt === null || endAt < 15) return null;
    return [[0, r2(Math.min(end, endAt + 0.25))]];
  }
  return null;
}
export const keepString = (segs) => segs.map(([a, b]) => `${a}-${b}`).join(',');

/** A hook line from the clip's own words: the best line, else the landing line, else a full sentence after second 3. */
export function hookSuggestion({ words = [], hook = '', landingLine = '', bestLine = '', maxWords = 16 }) {
  const norm = (s) => String(s || '').replace(/\*/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  const count = (s) => norm(s).split(' ').filter(Boolean).length;
  const cur = norm(hook);
  for (const c of [bestLine, landingLine]) if (c && norm(c) && norm(c) !== cur && count(c) <= maxWords) return plain(c);
  let buf = [], start = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (start === null) start = w.start;
    buf.push(String(w.word).trim());
    if (isSentenceEnd(w, words[i + 1])) {
      const text = buf.join(' ');
      const n = buf.length;
      if (start >= 3 && n >= Math.min(5, maxWords) && n <= maxWords && norm(text) !== cur) return plain(text);
      buf = []; start = null;
    }
  }
  return null;
}

/** A pending round judged: the verdict recorded, the best cut and the streak moved. Pure. */
export function applyVerdict(lineage, cmp, roundId, now = new Date().toISOString()) {
  const l = { ...lineage, verdicts: (lineage.verdicts || []).filter((v) => !(v.roundId === roundId && v.verdict === 'too early')) };
  const verdict = cmp.verdict === 'b ahead' ? 'ahead' : cmp.verdict === 'a ahead' ? 'behind' : cmp.verdict === 'mixed' ? 'mixed' : 'too early';
  l.verdicts = [...l.verdicts, { roundId, vs: cmp.aId, verdict, rows: cmp.rows, a: cmp.a, b: cmp.b, why: cmp.why || null, judgedAt: now }];
  if (verdict === 'ahead') { l.best_id = roundId; l.behind_streak = 0; }
  else if (verdict === 'behind') l.behind_streak = (l.behind_streak || 0) + 1;
  return { lineage: l, verdict };
}

/** Why a lineage stops now, or null. `rootAgeDays` = the original's age on TikTok. */
export function stopReason(lineage, { rootThin = false, rootAgeDays = null, now = Date.now(), maxRounds = DEFAULTS.max_rounds } = {}) {
  if ((lineage.behind_streak || 0) >= BEHIND_STOP) return 'behind_twice';
  if ((lineage.round_n || 0) >= maxRounds) return 'max_rounds';
  const openedDays = (now - Date.parse(lineage.opened_at || new Date(now).toISOString())) / 86400000;
  if (openedDays >= MAX_LINEAGE_DAYS) return 'expired';
  if (rootThin && (lineage.round_n || 0) === 0 && (rootAgeDays ?? openedDays) >= THIN_DAYS) return 'thin';
  return null;
}

/** Has this moment been on Instagram (the root, its parent, its siblings, or the same moment under another id)? */
export function igSeen(root, registry, igIds) {
  const fam = new Set([root.creative_id]);
  if (root.parent_id) fam.add(root.parent_id);
  const overlaps = (a, b) => Array.isArray(a) && Array.isArray(b) && a.some((x) => b.some((y) => Number(x.start) < Number(y.end) && Number(y.start) < Number(x.end)));
  for (const r of registry) {
    if (r.parent_id && (r.parent_id === root.creative_id || (root.parent_id && r.parent_id === root.parent_id))) fam.add(r.creative_id);
    if (r.creative_id !== root.creative_id && r.source_id && r.source_id === root.source_id && overlaps(r.windows, root.windows)) fam.add(r.creative_id);
  }
  for (const id of fam) if (igIds.has(id)) return true;
  return false;
}

/** "Tue 2030-01-15 12:00" in the brand's zone. */
export function whenLabel(clock, t) {
  const { ymd, h, mi } = clock.parts(t);
  return `${DAY_NAMES[clock.weekday(ymd)].replace(/^./, (c) => c.toUpperCase())} ${ymd} ${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}

/**
 * The next loop slot in the brand's zone: the slot times on the loop days, at least LEAD_MIN ahead, at least 48 h
 * after the lineage's last post, never on a blocked date (the original's or a sibling's day), at most maxPerDay loop
 * posts a day, never on an instant already taken, never inside 12 h of a TikTok post with the same caption opening.
 */
export function pickSlot({ clock, now = Date.now(), lastPostAt = null, blockedDates = [], loopCountByDate = {}, takenAt = [], sameCaptionAt = [],
  days = parseDays(DEFAULTS.days), slots = DEFAULTS.slots.map(parseClockTime), maxPerDay = DEFAULTS.max_per_day, leadMin = LEAD_MIN, gapH = LINEAGE_GAP_H, siblingH = SIBLING_WINDOW_H, horizonDays = 14 } = {}) {
  if (!clock) throw new Error('pickSlot needs the brand clock');
  const today = clock.ymd(now);
  const last = lastPostAt ? Date.parse(lastPostAt) : null;
  for (let d = 0; d <= horizonDays; d++) {
    const ymd = ymdShift(today, d);
    if (!days.includes(clock.weekday(ymd))) continue;
    if (blockedDates.includes(ymd)) continue;
    if ((loopCountByDate[ymd] || 0) >= maxPerDay) continue;
    for (const [h, mi] of slots) {
      const t = clock.clockMs(ymd, h, mi);
      if (t < now + leadMin * 60000) continue;
      if (last !== null && t < last + gapH * 3600000) continue;
      if (takenAt.some((x) => Math.abs(x - t) < 60000)) continue;
      if (sameCaptionAt.some((x) => Math.abs(x - t) < siblingH * 3600000)) continue;
      return { at: t, iso: clock.iso(t), ymd, when: whenLabel(clock, t) };
    }
  }
  return null;
}

/** The next winner time (a loop day) at least an hour ahead with no winner booked that day. */
export function nextWinnerSlot({ clock, now = Date.now(), bookedDates = [], days = parseDays(DEFAULTS.days), at = parseClockTime(DEFAULTS.winner_time), horizonDays = 14 } = {}) {
  const today = clock.ymd(now);
  for (let d = 0; d <= horizonDays; d++) {
    const ymd = ymdShift(today, d);
    if (!days.includes(clock.weekday(ymd)) || bookedDates.includes(ymd)) continue;
    const t = clock.clockMs(ymd, at[0], at[1]);
    if (t < now + LEAD_MIN * 60000) continue;
    return { at: t, iso: clock.iso(t), ymd, when: whenLabel(clock, t) };
  }
  return null;
}

/**
 * An edit plan with the one change applied. `keep` = [[a,b],...] in the plan's clip seconds (null = same cut): words
 * and cues are shifted into the new timeline, words at a new cut get `br`, a cue cut away is dropped, a per frame
 * track is re indexed, and a track that cannot be re indexed (or a matte) is dropped with the cues that lean on it,
 * so the round ships plain rather than wrong. Also used on a bare {words} to shift a clip's word timings.
 */
export function replanPlan(plan, { keep = null, slug, hook = null, base = null }) {
  const p = JSON.parse(JSON.stringify(plan));
  if (!slug) throw new Error('replan needs --slug');
  p.slug = slug;
  if (base) p.base = base;
  if (hook !== null && hook !== undefined) p.hook = typeof p.hook === 'string' || p.hook == null ? hook : { ...p.hook, text: hook };
  const dropped = [];
  if (!keep) return { plan: p, words: p.words || [], dropped };
  const segs = keep.map(([a, b]) => [Number(a), Number(b)]).sort((x, y) => x[0] - y[0]);
  for (const [a, b] of segs) if (!(b > a)) throw new Error('a keep part ends before it starts');
  const total = segs.reduce((s, [a, b]) => s + (b - a), 0);
  const map = (t) => { let acc = 0; for (const [a, b] of segs) { if (t >= a - 1e-6 && t <= b + 1e-6) return acc + (t - a); if (t < a) return null; acc += b - a; } return null; };
  const clamp = (t) => Math.max(0, Math.min(total, t));
  const words = [];
  let lastSeg = -1;
  for (const w of p.words || []) {
    const si = segs.findIndex(([a, b]) => w.start >= a - 0.05 && w.end <= b + 0.05);
    if (si < 0) continue;
    const nw = { ...w, start: r3(clamp(map(Math.max(w.start, segs[si][0])))), end: r3(clamp(map(Math.min(w.end, segs[si][1])))) };
    delete nw.br;
    if (si !== lastSeg && words.length) nw.br = true;
    lastSeg = si;
    words.push(nw);
  }
  const cues = [];
  for (const c of p.cues || []) {
    const si = segs.findIndex(([a, b]) => c.t0 < b && c.t1 > a);
    if (si < 0) { dropped.push(c.id || 'cue'); continue; }
    const [a, b] = segs[si];
    const t0 = map(Math.max(c.t0, a)), t1 = map(Math.min(c.t1, b));
    if (t0 === null || t1 === null || t1 - t0 < 0.8) { dropped.push(c.id || 'cue'); continue; }
    const nc = { ...c, t0: r3(t0), t1: r3(t1) };
    if (nc.place && nc.place.anchorT !== undefined) {
      const at = map(nc.place.anchorT);
      if (at === null) { dropped.push(c.id || 'cue'); continue; }
      nc.place = { ...nc.place, anchorT: r3(at) };
    }
    cues.push(nc);
  }
  p.cues = cues;
  if (p.track && typeof p.track === 'object' && Array.isArray(p.track.frames)) {
    const fps = p.track.fps || p.fps || 30;
    const frames = [];
    for (const [a, b] of segs) frames.push(...p.track.frames.slice(Math.floor(a * fps), Math.ceil(b * fps)));
    p.track = { ...p.track, frames };
  } else if (p.track) {
    p.track = null;
    const keep2 = p.cues.filter((c) => c.anchor !== 'track' && !c.place);
    dropped.push(...p.cues.filter((c) => !keep2.includes(c)).map((c) => c.id || 'cue'));
    p.cues = keep2;
  }
  if (p.matte) {
    p.matte = null;
    p.cues = p.cues.map((c) => ((c.place && c.place.front === false) || c.placement === 'behind' ? { ...c, placement: 'front', place: undefined } : c));
  }
  p.words = words;
  p.duration = r3(total);
  return { plan: p, words, dropped };
}

/** The lineage's state and reason in plain words. */
export function stateOf(l, { clock = null, minViews = MIN_VIEWS, minAgeH = MIN_AGE_H } = {}) {
  const s = l.status;
  if (s === 'waiting') return { state: 'watching', reason: (l.round_n || 0) ? `Round ${l.round_n} is judged. Waiting for the next decision.` : `Watching the original. It is judged once it has ${minViews} views and ${minAgeH} hours.` };
  if (s === 'round_due') return { state: 'round_due', reason: `Round ${(l.round_n || 0) + 1} is being made or waits for review.` };
  if (s === 'round_scheduled') return { state: 'round_posted', reason: `Round ${l.round_n} posted${l.last_post_at && clock ? ` ${whenLabel(clock, Date.parse(l.last_post_at))}` : ''}. Judged after ${LINEAGE_GAP_H} hours.` };
  if (s === 'winner_due') return { state: 'winner', reason: 'Winner picked. It goes to the review page next.' };
  if (s === 'winner_gated') return { state: 'winner', reason: 'Winner picked. Waiting for approval on the review page.' };
  if (s === 'winner') return { state: 'winner', reason: `Winner: ${l.winner_id === l.root_id ? 'the original' : `round ${String(l.winner_id).replace(/^.*-r/, '')}`}.` };
  const base = DONE_REASONS[l.done_reason] || 'Ended.';
  if (l.tiktok_first === false && l.done_reason !== 'already_on_instagram') return { state: 'done', reason: `${base} ${DONE_REASONS.already_on_instagram}` };
  return { state: ['thin', 'expired', 'failed_render'].includes(l.done_reason) ? 'skipped' : 'done', reason: base };
}

/** The captions a winner goes out with: its own per channel captions, else the TikTok caption's opening block. */
export function captionsFor(best, root, tkCaption = '', { suffix = '' } = {}) {
  const c = best?.captions || root?.captions || {};
  const opening = String(tkCaption || c.tiktok || '').split(/\n\s*\n/)[0];
  const ig = c.instagram || c.ig || opening;
  return {
    ig, igFirstComment: c.igFirstComment || c.instagramFirstComment || null, fb: c.facebook || c.fb || opening, yt: c.youtube || c.yt || ig,
    ytTitle: (c.youtubeTitle || c.ytTitle || `${plain(cleanTitle(root?.hook || root?.topic || root?.creative_id || '')).slice(0, 100 - suffix.length)}${suffix}`).slice(0, 100),
    derived: !(c.instagram || c.ig),
  };
}

/** Where a review gate stands for one item, without throwing: approved | waiting | rejected | fix | problem. */
export function approvalState(gate, verify) {
  if (!gate || !gate.dir || !gate.id) return { state: 'none', why: 'not in a review gate yet' };
  if (!fs.existsSync(path.join(gate.dir, 'selections.json'))) return { state: 'waiting', why: 'the review page has not been submitted' };
  const v = verify(gate.dir);
  if (!v.ok) return { state: 'problem', why: v.why };
  if ((v.sel.approved || []).some((a) => a && a.id === gate.id)) return { state: 'approved', why: '' };
  if ((v.sel.rejected || []).includes(gate.id)) return { state: 'rejected', why: 'rejected on the review page' };
  if ((v.sel.fixes || []).some((f) => f && f.id === gate.id)) return { state: 'fix', why: 'sent back for a fix on the review page' };
  return { state: 'waiting', why: 'nobody decided it on the review page yet' };
}

/** The source flag coaching-clip.mjs takes for a stored clip, or null when no recording is stored. */
export function sourceFlag(row) {
  if (!row?.source_id) return null;
  if (row.timeline === 'vimeo') return ['--video', String(row.source_id)];
  if (row.timeline === 'riverside') return ['--recording', String(row.source_id)];
  return ['--src', String(row.source_id)];
}

/** How a round gets made: 'source' (re render), 'trim' (cut the finished clip), 'plan' (an edit plan), or a reason it cannot. */
export function makePlan(best, round) {
  const keep = round.keep ? parseKeep(round.keep) : null;
  if (best?.render?.edit) return { how: 'plan', keep };
  if (sourceFlag(best) && Array.isArray(best.windows) && best.windows.length) return { how: 'source', keep, windows: keep ? keepToSource(best.windows, keep) : best.windows };
  if (keep) return { how: 'trim', keep, windows: Array.isArray(best?.windows) && best.windows.length ? keepToSource(best.windows, keep) : null };
  return { how: null, why: 'no source recording is stored for this clip, so a new hook cannot be rendered' };
}

// --- everything below runs only when this file is executed -----------------------------------------------------

const IS_MAIN = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
const USAGE = `usage: clip-loop.mjs <command> --client <slug> [--dry-run]

  open                                    a lineage for every clip matched on TikTok since the start date
  judge [<lineage>] [--as-of ISO]         judge rounds, stop rules, the next change -> rounds/<round>.json
  make <round> [--file <mp4>]             make the round (re render from source, or trim); --file registers one made elsewhere
  replan <plan.json> --slug <round> --out <file> [--keep "a-b,c-d"] [--hook "..."] [--base <mp4>]
  gate                                    made rounds and winners due -> one review gate
  post <round>                            an approved round -> TikTok through Buffer at the next loop slot
  skip <round> --why "..."                the round could not be made; that change is never retried
  winner [<lineage>]                      approved winners -> Instagram trial reel, Facebook, YouTube Short
  status | report [--json] [--out f] | ledger
  tick [--force] [--no-read] [--no-maker] the scheduled job (read, open, judge, make, gate, publish, post)`;

if (IS_MAIN) {
  const argv = process.argv.slice(2);
  if (!argv.length || argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') { console.log(USAGE); process.exit(0); }
  const VALUE_FLAGS = ['client', 'as-of', 'keep', 'slug', 'out', 'hook', 'base', 'why', 'file'];
  const flags = { dryRun: process.env.CLIPLOOP_DRY === '1' };
  const args = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) { args.push(a); continue; }
    const name = m[1];
    if (VALUE_FLAGS.includes(name)) { flags[name] = m[2] !== undefined ? m[2] : argv[++i]; continue; }
    if (['dry-run', 'json', 'force', 'no-read', 'no-maker', 'all'].includes(name)) { flags[name === 'dry-run' ? 'dryRun' : name] = true; continue; }
    console.error(`unknown flag ${a}\n${USAGE}`); process.exit(1);
  }
  if (args[0] === 'replan') { try { cmdReplan(args, flags); process.exit(0); } catch (e) { console.error(`[clip-loop] replan failed: ${e.message}`); process.exit(1); } }
  const slug = clientSlug(argv);
  if (!slug) { console.error('[clip-loop] pass --client <slug>'); process.exit(2); }
  let project;
  try { project = await loadProject(slug); } catch (e) { console.error(`[clip-loop] ${e.message}`); process.exit(2); }
  let code;
  try { code = await main({ project, slug, flags, args }); }
  catch (e) { console.error(`[clip-loop] ${args[0] || ''} failed: ${e.message || e}`); code = 1; }
  process.exit(code);
}

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function writeJson(p, v) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 1)); }

function cmdReplan(args, flags) {
  const planFile = args[1];
  if (!planFile || !fs.existsSync(planFile)) throw new Error('replan needs <plan.json> --slug <round> --out <file>');
  if (!flags.slug || !flags.out) throw new Error('replan needs --slug and --out');
  const raw = readJson(planFile);
  if (!raw) throw new Error(`cannot read ${planFile}`);
  if (typeof raw.track === 'string') raw.track = readJson(path.isAbsolute(raw.track) ? raw.track : path.resolve(path.dirname(path.resolve(planFile)), raw.track));
  const keep = flags.keep ? parseKeep(flags.keep) : null;
  const { plan, words, dropped } = replanPlan(raw, { keep, slug: flags.slug, hook: flags.hook ?? null, base: flags.base ? path.resolve(flags.base) : null });
  const outDir = path.dirname(path.resolve(flags.out));
  const wordsFile = path.join(outDir, `${flags.slug}.words.clip.json`);
  const note = `${plan.duration}s, ${words.length} words, ${(plan.cues || []).length} cues${dropped.length ? `, dropped ${dropped.join(', ')}` : ''}${keep ? `, keep ${keepString(keep)}` : ', same cut'}${flags.hook ? ', new hook' : ''}`;
  if (flags.dryRun) { console.log(`[clip-loop] [dry-run] would write ${flags.out} (${note}) and ${wordsFile}`); return; }
  if (plan.track && typeof plan.track === 'object') { const tp = path.join(outDir, `${flags.slug}.track.json`); writeJson(tp, plan.track); plan.track = tp; }
  writeJson(flags.out, plan);
  fs.writeFileSync(wordsFile, JSON.stringify(words));
  console.log(`[clip-loop] replan: ${flags.out} (${note}); words -> ${wordsFile}`);
}

async function main({ project, slug, flags, args }) {
  const cfg = loopConfig(project);
  const clock = makeClock(cfg.tz);
  const db = loopStore({ slug });
  const DRY = Boolean(flags.dryRun);
  const NOW = () => (flags['as-of'] ? Date.parse(flags['as-of']) : Date.now());
  const nowIso = () => new Date(NOW()).toISOString();
  const log = (...a) => console.log('[clip-loop]', ...a);
  const warn = (...a) => console.error('[clip-loop]', ...a);
  const LOOP_DIR = path.join(cacheDir(slug), 'cliploop');
  const ROUNDS_DIR = path.join(LOOP_DIR, 'rounds');
  const CLIPS_DIR = path.join(cacheDir(slug), 'clips');
  const STATE = path.join(LOOP_DIR, 'state.json');
  const script = (rel) => path.join(PLUGIN_ROOT, rel);
  let partial = false;

  const run = (cmd, a, opts = {}) => { const r = spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 26, env: process.env, ...opts }); return { code: r.status, out: r.stdout || '', err: r.stderr || (r.error ? r.error.message : '') }; };
  const node = (a, opts) => run(process.execPath, a, opts);
  const lastLine = (s) => String(s || '').trim().split('\n').pop() || '';
  const loadState = () => readJson(STATE) || {};
  const saveState = (patch) => { if (!DRY) writeJson(STATE, { ...loadState(), ...patch }); };
  const roundFile = (id) => path.join(ROUNDS_DIR, `${id}.json`);
  const readRound = (id) => readJson(roundFile(id));
  const saveRound = (r) => { if (!DRY) writeJson(roundFile(r.roundId), r); };
  const roundFiles = () => (fs.existsSync(ROUNDS_DIR) ? fs.readdirSync(ROUNDS_DIR).filter((f) => f.endsWith('.json') && !f.includes('.words.') && !f.includes('.edit.') && !f.includes('.track.')).map((f) => readJson(path.join(ROUNDS_DIR, f))).filter((r) => r && r.roundId) : []);
  const pendingRounds = () => roundFiles().filter((r) => !r.posted && !r.skipped);
  const assetOf = (row, batch) => { const a = row?.render?.asset; if (a && path.isAbsolute(a)) return a; return path.join(CLIPS_DIR, row?.batch || batch || '', a || `${row?.creative_id}.mp4`); };
  const startMs = () => {
    if (cfg.startDate) return clock.midnightMs(cfg.startDate);
    const st = loadState();
    if (st.startedAt) return Date.parse(st.startedAt);
    return null;
  };

  async function patchLineage(id, patch) {
    if (DRY) { log(`[dry-run] would update lineage ${id}: ${JSON.stringify(patch).slice(0, 240)}`); return; }
    await db.patch('clip_lineages', { lineage_id: id }, { ...patch, updated_at: nowIso() });
  }
  async function tiktokCaptionOf(id) { return (await db.all('post_metrics', { creative_id: id, channel: 'tiktok' }))[0]?.caption || null; }

  async function loadLoop() {
    const all = await loadAll(db);
    const lineages = (await db.all('clip_lineages')).sort((a, b) => String(a.opened_at).localeCompare(String(b.opened_at)));
    const igRows = await db.all('post_metrics', { channel: IG_CHANNELS });
    const igIds = new Set(igRows.map((r) => r.creative_id));
    const now = NOW();
    const evidence = all.registry.map((clip) => evidenceFor({ clip, tt: all.byCreative.get(clip.creative_id) || null, ig: all.igByCreative.get(clip.creative_id) || null, now, minViews: cfg.minViews, minAgeH: cfg.minAgeH }));
    return { ...all, lineages, igIds, evidence, evById: new Map(evidence.map((e) => [e.id, e])), clipById: new Map(all.registry.map((c) => [c.creative_id, c])) };
  }

  // --- open ---------------------------------------------------------------------------------------------------
  async function cmdOpen(L) {
    let from = startMs();
    if (from === null) {
      from = clock.midnightMs(clock.ymd(NOW()));
      log(`open: no start date set, so the loop starts today (${clock.ymd(NOW())}). Set loops.clip_loop.start_date to choose one.`);
      saveState({ startedAt: new Date(from).toISOString() });
    }
    const lab = labAccount(project);
    const have = new Set(L.lineages.map((l) => l.lineage_id));
    const roots = L.registry.filter((c) => (c.editor || 'house') === 'house' && (c.role === 'original' || c.role === 'variant' || !c.role) && !c.lineage_id && !have.has(c.creative_id))
      .filter((c) => { const v = L.byCreative.get(c.creative_id); return v && v.create_time && Date.parse(v.create_time) >= from; })
      .filter((c) => !onLab(L.byCreative.get(c.creative_id)?.permalink, lab?.handle));   // a format test on the lab account is never a lineage
    if (!roots.length) { log('open: no new clips on TikTok to open'); return 0; }
    for (const root of roots) {
      const v = L.byCreative.get(root.creative_id);
      const seen = igSeen(root, L.registry, L.igIds);
      const row = {
        lineage_id: root.creative_id, root_id: root.creative_id, status: 'waiting', tiktok_first: !seen, best_id: root.creative_id, round_n: 0,
        changes_tried: [], behind_streak: 0, last_post_at: v.create_time, next_check_at: new Date(Date.parse(v.create_time) + cfg.minAgeH * 3600000).toISOString(),
        verdicts: [], opened_at: nowIso(), updated_at: nowIso(),
      };
      log(`open ${root.creative_id}: ${seen ? 'already on Instagram (lesson only)' : 'TikTok first'}; posted ${v.create_time}`);
      if (DRY) continue;
      await db.upsert('clip_lineages', [row]);
      await db.patch('clip_registry', { creative_id: root.creative_id }, { lineage_id: root.creative_id, round_n: 0, updated_at: nowIso() });
      L.lineages.push(row); root.lineage_id = root.creative_id;
    }
    log(`open: ${roots.length} lineage${roots.length === 1 ? '' : 's'}${DRY ? ' would be' : ''} opened`);
    return roots.length;
  }

  // --- judge --------------------------------------------------------------------------------------------------
  async function finishLineage(l, reason, bestEv) {
    const patch = { done_reason: reason, winner_id: l.best_id, status: 'done', closed_at: nowIso() };
    if (l.tiktok_first !== false && reason !== 'already_on_instagram') { patch.status = 'winner_due'; patch.winner_due_at = nowIso(); delete patch.closed_at; }
    log(`${l.lineage_id}: ${reason} -> ${patch.status} (best ${l.best_id}${bestEv?.tiktok ? `, held ${pct(bestEv.tiktok.hold3)} at 3 s, ${bestEv.tiktok.views} views` : ''})`);
    await patchLineage(l.lineage_id, patch);
    Object.assign(l, patch);
  }

  async function judgeLineage(L, l, bench, snaps) {
    const root = L.clipById.get(l.root_id);
    const rootEv = L.evById.get(l.root_id);
    if (!root || !rootEv) { warn(`${l.lineage_id}: the original is not in the registry`); return; }
    const rounds = L.registry.filter((c) => c.lineage_id === l.lineage_id && c.role === 'round').sort((a, b) => (a.round_n || 0) - (b.round_n || 0));
    const now = NOW();
    let bestEv = L.evById.get(l.best_id) || rootEv;
    const bestRow = L.clipById.get(l.best_id) || root;

    if (l.status === 'round_scheduled') {
      const r = rounds[rounds.length - 1];
      const rEv = r && L.evById.get(r.creative_id);
      if (!r || !rEv) { warn(`${l.lineage_id}: a round is booked but its row is missing; back to waiting`); await patchLineage(l.lineage_id, { status: 'waiting' }); l.status = 'waiting'; }
      else if (l.next_check_at && Date.parse(l.next_check_at) > now) { log(`${l.lineage_id}: round ${r.round_n} is judged at ${l.next_check_at}`); return; }
      else {
        let a = bestEv, b = rEv;
        const av = L.byCreative.get(a.id), bv = L.byCreative.get(b.id);
        // read both at the same age: the older one as it stood when it was as old as the younger one
        if (av && bv && a.tiktok && b.tiktok && a.tiktok.ageHours !== null && b.tiktok.ageHours !== null) {
          if (a.tiktok.ageHours > b.tiktok.ageHours) a = evidenceFor({ clip: bestRow, tt: atAge(av, snaps.get(av.tiktok_id), b.tiktok.ageHours), ig: null, now, minViews: cfg.minViews, minAgeH: cfg.minAgeH });
          else if (b.tiktok.ageHours > a.tiktok.ageHours) b = evidenceFor({ clip: r, tt: atAge(bv, snaps.get(bv.tiktok_id), a.tiktok.ageHours), ig: null, now, minViews: cfg.minViews, minAgeH: cfg.minAgeH });
        }
        const cmp = compare(a, b);
        const { lineage: next, verdict } = applyVerdict(l, cmp, r.creative_id, nowIso());
        if (verdict === 'too early') {
          log(`${l.lineage_id}: round ${r.round_n} too early (${cmp.why}); next look in ${TOO_EARLY_RECHECK_H} h`);
          await patchLineage(l.lineage_id, { verdicts: next.verdicts, next_check_at: new Date(now + TOO_EARLY_RECHECK_H * 3600000).toISOString() });
          return;
        }
        log(`${l.lineage_id}: round ${r.round_n} is ${verdict} (${cmp.rows.map((x) => `${x.key} ${pct(x.a, x.key === 'saveRate' ? 2 : 0)} vs ${pct(x.b, x.key === 'saveRate' ? 2 : 0)}${x.lead ? ` <-${x.lead}` : ''}`).join(', ')})`);
        await patchLineage(l.lineage_id, { verdicts: next.verdicts, best_id: next.best_id, behind_streak: next.behind_streak, status: 'waiting' });
        Object.assign(l, { verdicts: next.verdicts, best_id: next.best_id, behind_streak: next.behind_streak, status: 'waiting' });
        bestEv = L.evById.get(l.best_id) || rootEv;
      }
    }
    if (l.status === 'round_due') {
      const pending = pendingRounds().find((f) => f.lineageId === l.lineage_id);
      if (pending) { log(`${l.lineage_id}: round ${pending.roundN} (${pending.changeLabel}) is ${pending.gate ? 'waiting for review' : pending.rendered ? 'made, waiting for the review gate' : 'waiting to be made'}`); return; }
      await patchLineage(l.lineage_id, { status: 'waiting' }); l.status = 'waiting';
    }
    if (l.status !== 'waiting') return;

    const stop = stopReason(l, { rootThin: Boolean(rootEv.thin), rootAgeDays: rootEv.tiktok?.ageHours != null ? rootEv.tiktok.ageHours / 24 : null, now, maxRounds: cfg.maxRounds });
    if (stop) { await finishLineage(l, stop, bestEv); return; }
    if (bestEv.thin) { log(`${l.lineage_id}: ${l.best_id} is not ready (${bestEv.thin}); waiting`); return; }
    const best = L.clipById.get(l.best_id) || root;
    const f = findings(bestEv, bench, best.words || [], { targetHold: cfg.targetHold });
    const tried = [...(l.changes_tried || [])];
    let change = pickChange(f, tried, { openingOnly: cfg.openingOnly });
    let keep = null;
    // a cut change the words cannot support is marked tried so the picker moves on
    while (change && change !== 'new_hook') {
      keep = keepFor(change, { words: best.words || [], duration: bestEv.duration, firstSpeakerWordAt: bestEv.firstSpeakerWordAt, drop: f.drop });
      if (keep) break;
      log(`${l.lineage_id}: ${CHANGES[change]} cannot be cut from the words; skipped`);
      tried.push({ change, roundId: null, failed: true, why: 'no clean cut point', at: nowIso() });
      change = pickChange(f, tried, { openingOnly: cfg.openingOnly });
    }
    let hookText = null;
    if (change === 'new_hook') {
      hookText = hookSuggestion({ words: best.words || [], hook: best.hook, landingLine: best.landing_line, maxWords: best.render?.frame === 'bars' ? Math.min(6, cfg.hookMaxWords) : cfg.hookMaxWords });
      if (!hookText) { log(`${l.lineage_id}: no new hook line found in the clip's words; new hook skipped`); tried.push({ change, roundId: null, failed: true, why: 'no hook line in the words', at: nowIso() }); change = pickChange(f, tried, { openingOnly: cfg.openingOnly }); }
      while (change && change !== 'new_hook') {
        keep = keepFor(change, { words: best.words || [], duration: bestEv.duration, firstSpeakerWordAt: bestEv.firstSpeakerWordAt, drop: f.drop });
        if (keep) break;
        tried.push({ change, roundId: null, failed: true, why: 'no clean cut point', at: nowIso() });
        change = pickChange(f, tried, { openingOnly: cfg.openingOnly });
      }
    }
    if (!change) {
      if (tried.length !== (l.changes_tried || []).length) await patchLineage(l.lineage_id, { changes_tried: tried });
      l.changes_tried = tried;
      await finishLineage(l, 'nothing_to_fix', bestEv);
      return;
    }
    const roundN = (l.round_n || 0) + 1;
    const roundId = `${l.root_id}-r${roundN}`;
    const tkCaption = best.captions?.tiktok || root.captions?.tiktok || (await tiktokCaptionOf(root.creative_id)) || '';
    const file = {
      lineageId: l.lineage_id, roundId, roundN, bestId: l.best_id, rootId: l.root_id, tiktokFirst: l.tiktok_first !== false,
      change, changeLabel: CHANGES[change], why: whyFor(change, f), drop: f.drop, measures: f.measures,
      keep: keep && change !== 'new_hook' ? keepString(keep) : null, hookText: change === 'new_hook' ? hookText : null,
      tiktokCaption: tkCaption, batch: clock.ymd(now), createdAt: nowIso(), rendered: null, gate: null, posted: null, skipped: null,
    };
    log(`${l.lineage_id}: round ${roundN} = ${CHANGES[change]} (${file.why})${file.keep ? ` keep ${file.keep}` : ''}${file.hookText ? ` hook "${file.hookText}"` : ''}`);
    if (DRY) { log(`[dry-run] would write ${roundFile(roundId)} and mark ${l.lineage_id} round_due`); return; }
    writeJson(roundFile(roundId), file);
    await patchLineage(l.lineage_id, { status: 'round_due', changes_tried: tried, typical: { hold3: bench.hold3, finish: bench.finished, watched: bench.watched, n: bench.n } });
    l.status = 'round_due';
  }

  async function cmdJudge(L, which = null) {
    const bench = benchmarksFrom(L.evidence, { now: NOW() });
    const open = L.lineages.filter((l) => OPEN_STATES.includes(l.status) && !['winner_due', 'winner_gated'].includes(l.status) && (!which || l.lineage_id === which));
    if (which && !open.length) { warn(`no open lineage "${which}"`); return; }
    if (!open.length) { log('judge: no open lineages'); return; }
    const ids = [];
    for (const l of open) for (const id of [l.best_id, l.root_id, ...L.registry.filter((c) => c.lineage_id === l.lineage_id).map((c) => c.creative_id)]) { const v = L.byCreative.get(id); if (v) ids.push(v.tiktok_id); }
    const snaps = await loadSnapshots(db, [...new Set(ids)]);
    open.sort((a, b) => Number(b.tiktok_first !== false) - Number(a.tiktok_first !== false) || String(a.opened_at).localeCompare(String(b.opened_at)));
    for (const l of open) {
      try { await judgeLineage(L, l, bench, snaps); }
      catch (e) { partial = true; warn(`${l.lineage_id}: judge failed: ${e.message}`); }
    }
  }

  // --- make ---------------------------------------------------------------------------------------------------
  const probe = (file) => { try { const r = run(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]); const d = Number(r.out.trim()); return Number.isFinite(d) && d > 0 ? Math.round(d * 10) / 10 : null; } catch { return null; } };

  async function registerRound(file, best, { mp4, words, windows, how, plan = null }) {
    const keep = file.keep ? parseKeep(file.keep) : null;
    const total = keep ? keep.reduce((s, [a, b]) => s + (b - a), 0) : Number(best.duration) || null;
    const oldFirst = best.first_speaker_word_at;
    const first = oldFirst == null ? null : keep ? Math.max(0, r2(Number(oldFirst) - keep[0][0])) : Number(oldFirst);
    const row = {
      creative_id: file.roundId, batch: file.batch, kind: best.kind || null, editor: 'house', role: 'round', parent_id: file.bestId,
      variable: `${file.changeLabel}: ${file.why}`, source_id: best.source_id || null, timeline: best.timeline || null, timeline_offset: best.timeline_offset ?? null,
      windows: windows || null, render: { ...(best.render || {}), tool: how, asset: mp4, edit: plan },
      hook: file.hookText || best.hook || null, topic: best.topic || null, setup_mode: best.setup_mode || null, first_speaker_word_at: first,
      landing_line: best.landing_line || null, duration: probe(mp4) ?? (total ? r2(total) : null), lane: best.lane || null, words: words || null,
      lineage_id: file.lineageId, round_n: file.roundN, change: file.change, captions: best.captions || null, updated_at: nowIso(),
    };
    await db.upsert('clip_registry', [row]);
    file.rendered = { file: mp4, how, at: nowIso(), duration: row.duration };
    saveRound(file);
    log(`${file.roundId}: made (${how}) -> ${mp4}, ${row.duration ?? '?'}s, registered`);
    return row;
  }

  async function skipRound(file, why) {
    const l = (await db.all('clip_lineages', { lineage_id: file.lineageId }))[0];
    if (!l) throw new Error(`no lineage ${file.lineageId}`);
    if (DRY) { log(`[dry-run] would mark ${file.roundId} skipped (${why}) and ${l.lineage_id} waiting`); return; }
    const tried = [...(l.changes_tried || []), { change: file.change, roundId: file.roundId, failed: true, why, at: nowIso() }];
    file.skipped = { why, at: nowIso() };
    saveRound(file);
    await patchLineage(l.lineage_id, { changes_tried: tried, status: 'waiting', next_check_at: nowIso() });
    log(`${file.roundId} skipped: ${why}. ${CHANGES[file.change] || file.change} is never retried on ${l.lineage_id}.`);
  }

  async function cmdMake(roundId) {
    const file = readRound(roundId);
    if (!file) throw new Error(`no round file ${roundFile(roundId)} (judge writes it)`);
    if (file.skipped) throw new Error(`${roundId} was skipped: ${file.skipped.why}`);
    if (file.rendered && !flags.file) { log(`${roundId} is already made (${file.rendered.file})`); return 'made'; }
    const best = (await db.all('clip_registry', { creative_id: file.bestId }))[0];
    if (!best) throw new Error(`the best cut ${file.bestId} is not in the registry`);
    const out = path.join(ROUNDS_DIR, `${roundId}.mp4`);
    const P = makePlan(best, file);
    const keep = P.keep || null;
    const { words } = replanPlan({ words: Array.isArray(best.words) ? best.words : [], cues: [] }, { keep, slug: roundId });
    if (flags.file) {   // a round rendered elsewhere (an edit plan clip): register it as made
      const mp4 = path.resolve(flags.file);
      if (!fs.existsSync(mp4)) throw new Error(`no such file ${mp4}`);
      if (DRY) { log(`[dry-run] would register ${mp4} as ${roundId}`); return 'made'; }
      await registerRound(file, best, { mp4, words, windows: P.windows || null, how: P.how || 'other', plan: file.plan || null });
      return 'made';
    }
    if (!P.how) { await skipRound(file, P.why); return 'skipped'; }
    if (P.how === 'plan') {
      const planOut = path.join(ROUNDS_DIR, `${roundId}.edit.json`);
      const raw = readJson(best.render.edit);
      if (!raw) { await skipRound(file, `the edit plan ${best.render.edit} cannot be read`); return 'skipped'; }
      if (typeof raw.track === 'string') raw.track = readJson(path.isAbsolute(raw.track) ? raw.track : path.resolve(path.dirname(best.render.edit), raw.track));
      const { plan, words: pw, dropped } = replanPlan(raw, { keep, slug: roundId, hook: file.hookText });
      if (DRY) { log(`[dry-run] would write ${planOut} (${plan.duration}s${dropped.length ? `, dropped ${dropped.join(', ')}` : ''}) for the round maker to render`); return 'plan'; }
      if (plan.track && typeof plan.track === 'object') { const tp = path.join(ROUNDS_DIR, `${roundId}.track.json`); writeJson(tp, plan.track); plan.track = tp; }
      writeJson(planOut, plan);
      fs.writeFileSync(path.join(ROUNDS_DIR, `${roundId}.words.clip.json`), JSON.stringify(pw));
      file.plan = planOut; file.needsRender = true; saveRound(file);
      log(`${roundId}: edit plan written to ${planOut}. The round maker renders it with the tool that made the original, then runs: clip-loop.mjs make ${roundId} --file <mp4> --client ${slug}`);
      return 'plan';
    }
    if (P.how === 'source') {
      const cuts = P.windows.flatMap((w) => ['--cut', `${Number(w.start).toFixed(3)}+${(Number(w.end) - Number(w.start)).toFixed(3)}`]);
      const a = [script('scripts/coaching-clip.mjs'), '--client', slug, ...sourceFlag(best), ...cuts, '--hook', file.hookText || best.hook || '', '--out', out];
      if (best.render?.frame) a.push('--frame', best.render.frame);
      const wordsFile = path.join(ROUNDS_DIR, `${roundId}.words.clip.json`);
      if (words.length) a.push('--words', wordsFile);
      if (DRY) { log(`[dry-run] would render ${roundId}: node ${a.map((x) => (/\s/.test(x) ? JSON.stringify(x) : x)).join(' ')}`); return 'made'; }
      fs.mkdirSync(ROUNDS_DIR, { recursive: true });
      if (words.length) fs.writeFileSync(wordsFile, JSON.stringify(words));
      const r = node(a, { stdio: ['ignore', 'pipe', 'pipe'] });
      if (r.code !== 0 || !fs.existsSync(out)) { partial = true; warn(`${roundId}: the render failed: ${lastLine(r.err || r.out).slice(0, 300)}`); file.makeFailures = (file.makeFailures || 0) + 1; if (file.makeFailures >= 3) await skipRound(file, 'the render failed three times'); else saveRound(file); return 'failed'; }
      const m = node([script('scripts/clip-master.mjs'), out, '--in-place']);
      if (m.code !== 0) warn(`${roundId}: the sound pass failed (the round keeps its raw sound): ${lastLine(m.err || m.out).slice(0, 200)}`);
      await registerRound(file, best, { mp4: out, words, windows: P.windows, how: 'source' });
      return 'made';
    }
    // trim the finished clip
    const input = assetOf(best);
    if (!fs.existsSync(input)) { await skipRound(file, `the finished clip is missing (${path.basename(input)}) and no source recording is stored`); return 'skipped'; }
    const a = [script('modules/loops/clip-lab.mjs'), 'trim', '--input', input, '--keep', file.keep, '--out', out];
    if (DRY) { log(`[dry-run] would trim ${roundId}: node ${a.join(' ')}`); return 'made'; }
    fs.mkdirSync(ROUNDS_DIR, { recursive: true });
    const r = node(a);
    if (r.code !== 0 || !fs.existsSync(out)) { partial = true; warn(`${roundId}: the trim failed: ${lastLine(r.err || r.out).slice(0, 300)}`); return 'failed'; }
    await registerRound(file, best, { mp4: out, words, windows: P.windows, how: 'trim' });
    return 'made';
  }

  // --- gate ---------------------------------------------------------------------------------------------------
  async function cmdGate(L) {
    const rounds = roundFiles().filter((r) => r.rendered && !r.gate && !r.posted && !r.skipped);
    const winners = L.lineages.filter((l) => l.status === 'winner_due' && !l.winner_gate);
    if (!rounds.length && !winners.length) { log('gate: nothing new to review'); return null; }
    const { h, mi } = clock.parts(NOW());
    const dir = path.join(LOOP_DIR, 'gates', `${clock.ymd(NOW())}-${String(h).padStart(2, '0')}${String(mi).padStart(2, '0')}`);
    const items = [], doneRounds = [], doneWinners = [];
    for (const r of rounds) {
      if (!fs.existsSync(r.rendered.file)) { warn(`${r.roundId}: the made file is gone (${r.rendered.file}); make it again`); continue; }
      items.push({ id: r.roundId, kind: 'recut', title: `Round ${r.roundN}: ${r.changeLabel}`, caption: r.tiktokCaption || '', assets: [`${r.roundId}.mp4`], duration: r.rendered.duration || probe(r.rendered.file) || 1,
        context: { lineage: r.lineageId, round: r.roundN, change: r.changeLabel, why: r.why, keep: r.keep, hook: r.hookText, best: r.bestId, channel: 'tiktok' }, _src: r.rendered.file });
      doneRounds.push(r);
    }
    for (const l of winners) {
      const root = L.clipById.get(l.root_id), best = L.clipById.get(l.winner_id || l.best_id) || root;
      if (!root || !best) { warn(`${l.lineage_id}: registry rows missing for the winner`); continue; }
      if (igSeen(root, L.registry, L.igIds)) { await patchLineage(l.lineage_id, { status: 'done', done_reason: 'already_on_instagram', closed_at: nowIso() }); log(`${l.lineage_id}: the moment is on Instagram already; closed as a lesson`); continue; }
      const src = assetOf(best);
      if (!fs.existsSync(src)) { partial = true; warn(`${l.lineage_id}: the winner's file is missing (${src}); it cannot be reviewed`); continue; }
      const cap = captionsFor(best, root, best.captions?.tiktok || (await tiktokCaptionOf(best.creative_id)) || (await tiktokCaptionOf(root.creative_id)) || '', { suffix: cfg.ytSuffix });
      const id = `${l.lineage_id}-win`;
      items.push({ id, kind: 'recut', title: `Winner: ${plain(cleanTitle(root.hook || root.topic || root.creative_id))}`.slice(0, 100), caption: cap.ig, assets: [`${id}.mp4`], duration: Number(best.duration) || probe(src) || 1,
        context: { lineage: l.lineage_id, round: best.round_n || 0, change: 'winner', why: best.creative_id === root.creative_id ? 'No round beat the original.' : `Round ${best.round_n} beat the original.`, channels: cfg.winnerChannels, captions: cap }, _src: src });
      doneWinners.push({ l, id });
    }
    if (!items.length) { log('gate: nothing could be put up for review'); return null; }
    if (DRY) { log(`[dry-run] would open a review gate at ${dir} with ${items.map((i) => i.id).join(', ')}`); return dir; }
    const init = node([script('scripts/gate.mjs'), 'init', dir]);
    if (init.code !== 0) throw new Error(`gate.mjs init failed: ${lastLine(init.err || init.out)}`);
    for (const it of items) { fs.copyFileSync(it._src, path.join(dir, it.assets[0])); delete it._src; }
    writeJson(path.join(dir, 'data.json'), { mode: 'creative', client: String(projectGet(project, 'name', slug)), dateline: `Clip loop, ${whenLabel(clock, NOW())}`, creatives: items });
    const chk = node([script('scripts/gate.mjs'), 'check', dir, '--client', slug]);
    if (chk.code !== 0) { partial = true; warn(`the gate check found problems (fix them before review):\n${(chk.err || chk.out).trim()}`); }
    for (const r of doneRounds) { r.gate = { dir, id: r.roundId, file: path.join(dir, `${r.roundId}.mp4`) }; saveRound(r); }
    for (const { l, id } of doneWinners) { const g = { dir, id, file: path.join(dir, `${id}.mp4`) }; await patchLineage(l.lineage_id, { status: 'winner_gated', winner_gate: g }); Object.assign(l, { status: 'winner_gated', winner_gate: g }); }
    log(`gate: ${items.length} item${items.length === 1 ? '' : 's'} to review at ${dir}. Open it with: node scripts/review-server.mjs ${dir}`);
    await notify({ title: 'Clip loop: review ready', body: `${doneRounds.length} new round${doneRounds.length === 1 ? '' : 's'} and ${doneWinners.length} winner${doneWinners.length === 1 ? '' : 's'} wait for your OK. Nothing posts until you approve it. Open: node scripts/review-server.mjs ${dir}`, kind: 'review' });
    return dir;
  }

  // --- post -----------------------------------------------------------------------------------------------------
  async function bufferTikTokPosts(fromMs, toMs) {
    const org = getKey('BUFFER_ORG_ID');
    let ch = ''; try { ch = projectKey(project, 'channels.tiktok.buffer_channel_env'); } catch {}
    if (!org || !ch || !getKey('BUFFER_API_KEY')) return [];
    const items = []; const t = bufferCmd(); let after = null;
    for (let page = 0; page < 5; page++) {
      const filter = { organizationId: org, filter: { channelIds: [ch], dueAt: { start: new Date(fromMs).toISOString(), end: new Date(toMs).toISOString() }, status: ['scheduled', 'sent'] }, sort: [{ field: 'dueAt', direction: 'asc' }] };
      const a = ['posts', 'list', '--organization-id', org, '--limit', '100', '--output', 'json', '--quiet', '--json', JSON.stringify(filter), '--fields', 'items.id,items.status,items.dueAt,items.text,pageInfo.hasNextPage,pageInfo.endCursor'];
      if (after) a.push('--after', after);
      const r = run(t.cmd, [...t.pre, ...a]);
      if (r.code !== 0) { warn(`buffer posts list failed: ${lastLine(r.err || r.out).slice(0, 200)}`); break; }
      let j; try { j = JSON.parse(r.out); } catch { break; }
      items.push(...(j.items || []));
      if (!j.pageInfo?.hasNextPage || !j.pageInfo.endCursor) break;
      after = j.pageInfo.endCursor;
    }
    return items;
  }
  async function loopPostRows() {
    const rounds = await db.all('clip_registry', { role: 'round' });
    if (!rounds.length) return [];
    return db.all('post_metrics', { creative_id: rounds.map((r) => r.creative_id) });
  }
  async function slotInputs(L, l, caption) {
    const now = NOW();
    const posts = await bufferTikTokPosts(now - 2 * 86400000, now + 15 * 86400000);
    const head = captionHead(caption);
    const loopRows = await loopPostRows();
    const loopIds = new Set(loopRows.map((p) => p.buffer_post_id).filter(Boolean));
    const loopCountByDate = {};
    for (const p of loopRows) if (p.channel === 'tiktok' && p.scheduled_at) { const ymd = clock.ymd(Date.parse(p.scheduled_at)); loopCountByDate[ymd] = (loopCountByDate[ymd] || 0) + 1; }
    const blockedDates = [];
    for (const c of L.registry.filter((x) => x.lineage_id === l.lineage_id || x.creative_id === l.root_id)) { const v = L.byCreative.get(c.creative_id); if (v?.create_time) blockedDates.push(clock.ymd(Date.parse(v.create_time))); }
    for (const p of loopRows) if (p.channel === 'tiktok' && p.scheduled_at && L.clipById.get(p.creative_id)?.lineage_id === l.lineage_id) blockedDates.push(clock.ymd(Date.parse(p.scheduled_at)));
    return {
      clock, now, lastPostAt: l.last_post_at, blockedDates, loopCountByDate, days: cfg.days, slots: cfg.slots, maxPerDay: cfg.maxPerDay,
      takenAt: posts.map((p) => Date.parse(p.dueAt)).filter(Number.isFinite),
      sameCaptionAt: posts.filter((p) => head && !loopIds.has(p.id) && captionHead(p.text) === head).map((p) => Date.parse(p.dueAt)).filter(Number.isFinite),
    };
  }

  async function cmdPost(roundId, L = null) {
    if (!roundId) throw new Error('post needs <round id>');
    const file = readRound(roundId);
    if (!file) throw new Error(`no round file ${roundFile(roundId)} (judge writes it)`);
    if (file.posted) { log(`${roundId} already posted (${file.posted.bufferId} at ${file.posted.at})`); return; }
    if (file.skipped) throw new Error(`${roundId} was skipped: ${file.skipped.why}`);
    if (!file.rendered) throw new Error(`${roundId} is not made yet (run: clip-loop.mjs make ${roundId})`);
    // the hard check first, before anything is read or sent: only an approved round, and only its approved file
    let media = file.rendered.file;
    if (!DRY) {
      if (!file.gate) throw new Error(`${roundId} has not been through a review gate, so nobody approved it. Run clip-loop.mjs gate and approve it on the review page. Nothing is posted.`);
      const { requireApproval } = await import('../publish/approval.mjs');
      requireApproval({ gateDir: file.gate.dir, id: file.gate.id, file: file.gate.file });
      media = file.gate.file;
    } else if (file.gate && fs.existsSync(file.gate.file)) media = file.gate.file;
    L = L || (await loadLoop());
    const row = L.clipById.get(roundId);
    if (!row) throw new Error(`${roundId} is not in the registry (make registers it)`);
    const l = L.lineages.find((x) => x.lineage_id === file.lineageId);
    if (!l) throw new Error(`no lineage ${file.lineageId}`);
    const caption = file.tiktokCaption || L.clipById.get(l.root_id)?.captions?.tiktok || (await tiktokCaptionOf(l.root_id)) || '';
    if (!caption) throw new Error('no TikTok caption for the original; set captions.tiktok on its registry row');
    if (!fs.existsSync(media)) throw new Error(`round video not found: ${media}`);
    const slot = pickSlot(await slotInputs(L, l, caption));
    if (!slot) throw new Error('no loop slot inside 14 days (every day is full or blocked)');
    const pushArgs = [script('scripts/buffer-push.mjs'), '--client', slug, '--channel', 'tiktok', '--auto', '--when', slot.iso, '--text', caption, '--media', media];
    const tagEnv = projectGet(project, 'loops.clip_loop.buffer_tag_env');
    if (tagEnv) { const tag = getKey(String(tagEnv)); if (tag) pushArgs.push('--tag', tag); }
    log(`${roundId}: slot ${slot.when} (${slot.iso})`);
    if (DRY) {
      const d = node([...pushArgs, '--dry-run']);
      if (d.code !== 0) throw new Error(`buffer dry run failed: ${lastLine(d.err || d.out).slice(0, 300)}`);
      log(`[dry-run] ${lastLine(d.err || d.out)}`);
      log(`[dry-run] would book ${path.basename(media)} on TikTok at ${slot.iso} and mark ${l.lineage_id} round_scheduled (judged from ${new Date(slot.at + LINEAGE_GAP_H * 3600000).toISOString()})`);
      return;
    }
    const real = node([...pushArgs, '--gate', file.gate.dir, '--id', file.gate.id]);
    if (real.code !== 0) throw new Error(`buffer push failed: ${lastLine(real.err || real.out).slice(0, 300)}`);
    const bufferId = lastLine(real.out);
    await db.upsert('post_metrics', [{ creative_id: roundId, channel: 'tiktok', buffer_post_id: bufferId, scheduled_at: slot.iso, caption, updated_at: nowIso() }]);
    const tried = [...(l.changes_tried || []), { change: row.change || file.change, roundId, at: slot.iso }];
    await patchLineage(l.lineage_id, { round_n: row.round_n || file.roundN, changes_tried: tried, last_post_at: slot.iso, next_check_at: new Date(slot.at + LINEAGE_GAP_H * 3600000).toISOString(), status: 'round_scheduled' });
    Object.assign(l, { round_n: row.round_n || file.roundN, changes_tried: tried, last_post_at: slot.iso, status: 'round_scheduled' });
    file.posted = { bufferId, at: slot.iso, when: slot.when };
    saveRound(file);
    queueLedger({ key: `post:${roundId}`, at: slot.iso, lineage: l.lineage_id, title: cleanTitle(L.clipById.get(l.root_id)?.hook || l.root_id), what: `Round ${file.roundN}`, change: file.changeLabel, result: `TikTok ${slot.when}`, id: bufferId });
    log(`${roundId} booked: Buffer ${bufferId} at ${slot.when}; ${l.lineage_id} is round_scheduled`);
  }

  async function postApproved(L) {
    const { verifyStamp } = await import('../publish/approval.mjs');
    for (const r of pendingRounds().filter((x) => x.rendered && x.gate)) {
      const st = approvalState(r.gate, verifyStamp);
      if (st.state === 'approved') { try { await cmdPost(r.roundId, L); } catch (e) { partial = true; warn(`${r.roundId}: post failed: ${e.message}`); } }
      else if (st.state === 'rejected' || st.state === 'fix') await skipRound(r, st.why);
      else if (st.state === 'problem') { partial = true; warn(`${r.roundId}: ${st.why}`); }
      else log(`${r.roundId}: ${st.why}`);
    }
  }

  // --- winner -------------------------------------------------------------------------------------------------
  async function publishWinner(L, l) {
    const root = L.clipById.get(l.root_id), best = L.clipById.get(l.winner_id || l.best_id) || root;
    if (!root || !best) throw new Error('registry rows missing');
    const today = clock.ymd(NOW());
    const trialsToday = L.lineages.filter((x) => x.ig_published_at && clock.ymd(Date.parse(x.ig_published_at)) === today).length;
    if (trialsToday >= MAX_TRIALS_PER_DAY) { log(`${l.lineage_id}: ${trialsToday} trial reels already today; tomorrow`); return; }
    const g = l.winner_gate;
    let media;
    if (!DRY) {
      if (!g) throw new Error('the winner has not been through a review gate; run clip-loop.mjs gate');
      const { requireApproval } = await import('../publish/approval.mjs');
      requireApproval({ gateDir: g.dir, id: g.id, file: g.file });
      media = g.file;
    } else media = g && fs.existsSync(g.file) ? g.file : assetOf(best);
    if (!fs.existsSync(media)) throw new Error(`the winner's file is missing: ${media}`);
    const cap = captionsFor(best, root, best.captions?.tiktok || (await tiktokCaptionOf(best.creative_id)) || (await tiktokCaptionOf(root.creative_id)) || '', { suffix: cfg.ytSuffix });
    const gateArgs = DRY ? ['--dry-run'] : ['--gate', g.dir, '--id', g.id];
    const channels = cfg.winnerChannels.filter((c) => c === 'instagram' || projectGet(project, `channels.${c}`));
    let ig = {};
    if (channels.includes('instagram')) {
      const igArgs = [script('modules/publish/instagram.mjs'), 'publish', '--client', slug, '--file', media, '--caption', cap.ig, '--trial', 'manual', ...gateArgs];
      if (cap.igFirstComment) igArgs.push('--first-comment', cap.igFirstComment);
      const pub = node(igArgs);
      if (DRY) log(`[dry-run] ${l.lineage_id} Instagram trial reel: ${pub.code === 0 ? 'checked' : `exit ${pub.code}`} ${lastLine(pub.err || pub.out).slice(0, 200)}`);
      else if (pub.code === 2) { partial = true; warn(`${l.lineage_id}: Instagram publishing is not set up (${lastLine(pub.err)}); the winner waits`); saveState({ igPublish: { ok: false, note: lastLine(pub.err), checkedAt: nowIso() } }); return; }
      else if (pub.code === 1) { partial = true; warn(`${l.lineage_id}: Instagram refused the trial reel; nothing published. ${lastLine(pub.err)}`); return; }
      else {
        try { ig = JSON.parse(lastLine(pub.out)); } catch { warn(`could not read instagram.mjs's answer: ${pub.out.slice(0, 200)}`); }
        await patchLineage(l.lineage_id, { ig_media_id: ig.mediaId || null, ig_permalink: ig.permalink || null, ig_published_at: nowIso(), winner_id: best.creative_id });
        await db.upsert('post_metrics', [{ creative_id: best.creative_id, channel: 'instagram', ig_media_id: ig.mediaId || null, permalink: ig.permalink || null, posted_at: nowIso(), caption: cap.ig, updated_at: nowIso() }]);
        saveState({ igPublish: { ok: true, note: null, checkedAt: nowIso() } });
        log(`${l.lineage_id}: Instagram trial reel published (${ig.permalink || ig.mediaId || 'no link read back'})`);
      }
    }
    // Facebook and the YouTube Short at the next winner time, one winner a day
    const bookedDates = [];
    for (const p of await db.all('post_metrics', { channel: ['facebook', 'youtube'] })) if (p.scheduled_at && Date.parse(p.scheduled_at) >= NOW()) { const { ymd, h } = clock.parts(Date.parse(p.scheduled_at)); if (h === cfg.winnerAt[0]) bookedDates.push(ymd); }
    const slot = nextWinnerSlot({ clock, now: NOW(), bookedDates, days: cfg.days, at: cfg.winnerAt });
    const ids = {};
    if (!slot && channels.some((c) => c !== 'instagram')) { partial = true; warn('no winner time free inside 14 days for Facebook and YouTube'); }
    for (const ch of slot ? channels.filter((c) => c === 'facebook' || c === 'youtube') : []) {
      const a = [script('scripts/buffer-push.mjs'), '--client', slug, '--channel', ch, '--auto', '--when', slot.iso, '--text', ch === 'facebook' ? cap.fb : cap.yt, '--media', media, ...gateArgs];
      if (ch === 'facebook') a.push('--type', 'reel'); else a.push('--title', cap.ytTitle);
      const r = node(a);
      if (DRY) { log(`[dry-run] ${l.lineage_id} ${ch} at ${slot.when}: ${r.code === 0 ? 'checked' : `exit ${r.code} ${lastLine(r.err || r.out).slice(0, 160)}`}`); continue; }
      if (r.code !== 0) { partial = true; warn(`${ch} push failed: ${lastLine(r.err || r.out).slice(0, 200)}`); continue; }
      ids[ch] = lastLine(r.out);
      await db.upsert('post_metrics', [{ creative_id: best.creative_id, channel: ch, buffer_post_id: ids[ch], scheduled_at: slot.iso, caption: ch === 'facebook' ? cap.fb : cap.yt, updated_at: nowIso() }]);
    }
    if (DRY) return;
    await patchLineage(l.lineage_id, { status: 'winner', winner_id: best.creative_id, fb_buffer_id: ids.facebook || null, yt_buffer_id: ids.youtube || null, closed_at: nowIso() });
    l.status = 'winner';
    queueLedger({ key: `winner:${l.lineage_id}`, at: nowIso(), lineage: l.lineage_id, title: cleanTitle(root.hook || root.creative_id), what: best.creative_id === root.creative_id ? 'Winner: the original' : `Winner: round ${best.round_n}`, change: CHANGES[best.change] || 'none',
      result: [ig.mediaId && 'Instagram trial reel', ids.facebook && `Facebook ${slot.when}`, ids.youtube && `YouTube Short ${slot.when}`].filter(Boolean).join(', ') || 'nothing booked', id: [ig.mediaId, ids.facebook, ids.youtube].filter(Boolean).join(' / ') });
    log(`${l.lineage_id}: winner ${best.creative_id} is out`);
  }

  async function cmdWinner(L, which = null) {
    const { verifyStamp } = await import('../publish/approval.mjs');
    const due = L.lineages.filter((l) => (which ? l.lineage_id === which : l.status === 'winner_gated' || (DRY && l.status === 'winner_due')));
    if (!due.length) { log(which ? `no lineage "${which}"` : 'winner: none waiting'); return; }
    for (const l of due) {
      if (!DRY) {
        const st = approvalState(l.winner_gate, verifyStamp);
        if (st.state === 'rejected' || st.state === 'fix') { await patchLineage(l.lineage_id, { status: 'done', done_reason: 'winner_rejected', closed_at: nowIso() }); log(`${l.lineage_id}: the winner was ${st.why}; closed`); continue; }
        if (st.state !== 'approved') { if (st.state === 'problem') { partial = true; warn(`${l.lineage_id}: ${st.why}`); } else log(`${l.lineage_id}: winner ${st.why}`); continue; }
      }
      try { await publishWinner(L, l); }
      catch (e) { partial = true; warn(`${l.lineage_id}: winner failed: ${e.message}`); }
    }
  }

  // --- ledger, status, report ---------------------------------------------------------------------------------
  const LEDGER_QUEUE = path.join(LOOP_DIR, 'ledger-queue.json');
  function queueLedger(row) {
    if (DRY) return;
    const q = readJson(LEDGER_QUEUE) || [];
    if (!q.some((r) => r.key === row.key)) q.push(row);
    writeJson(LEDGER_QUEUE, q);
  }
  function flushLedger() {
    const q = readJson(LEDGER_QUEUE) || [];
    if (!q.length) { log('ledger: nothing queued'); return 0; }
    let ledger;
    try { ledger = project.path('ledger'); } catch { ledger = path.join(LOOP_DIR, 'ledger.md'); }
    let text = fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8') : '';
    const header = '## Clip Loop';
    const table = '| When | Lineage | What | Change | Result | Ids |\n|---|---|---|---|---|---|';
    if (!text.includes(`\n${header}`) && !text.startsWith(header)) text = `${text.trimEnd()}\n\n${header}\nWritten by modules/loops/clip-loop.mjs: every round booked on TikTok and every winner sent on.\n\n${table}\n`;
    const lines = q.map((r) => `| ${whenLabel(clock, Date.parse(r.at))} | ${plain(r.title).replace(/\|/g, '/')} (${r.lineage}) | ${r.what} | ${r.change} | ${r.result} | ${r.id} |`);
    const tableAt = text.indexOf(table, text.indexOf(header));
    let end = text.indexOf('\n', tableAt + table.length);
    if (end < 0) { text += '\n'; end = text.length - 1; }
    for (;;) { const next = text.indexOf('\n', end + 1); const line = text.slice(end + 1, next < 0 ? undefined : next); if (!line.startsWith('|')) break; end = next < 0 ? text.length : next; }
    text = `${text.slice(0, end)}\n${lines.join('\n')}${text.slice(end)}`;
    if (DRY) { log(`[dry-run] would write ${lines.length} ledger row(s) to ${ledger}`); return lines.length; }
    fs.mkdirSync(path.dirname(ledger), { recursive: true });
    fs.writeFileSync(ledger, text);
    writeJson(LEDGER_QUEUE, []);
    log(`ledger: ${lines.length} row(s) written to ${ledger}`);
    return lines.length;
  }

  async function report(L) {
    const bench = benchmarksFrom(L.evidence, { now: NOW() });
    const lineages = L.lineages.map((l) => {
      const ev = L.evById.get(l.best_id);
      const root = L.clipById.get(l.root_id);
      return { id: l.lineage_id, title: plain(cleanTitle(root?.hook || root?.topic || l.root_id)), ...stateOf(l, { clock, minViews: cfg.minViews, minAgeH: cfg.minAgeH }), rounds: l.round_n || 0, best: l.best_id,
        bestHold3: ev?.tiktok?.hold3 ?? null, bestViews: ev?.tiktok?.views ?? null, tiktokFirst: l.tiktok_first !== false, verdicts: (l.verdicts || []).map((v) => ({ round: v.roundId, verdict: v.verdict })) };
    });
    const tk = readJson(path.join(cacheDir(slug), 'tiktok', 'collector-state.json')) || {};
    return {
      at: nowIso(), enabled: cfg.enabled, store: db.kind, benchmarks: bench, targetHold: cfg.targetHold,
      counts: { open: L.lineages.filter((l) => OPEN_STATES.includes(l.status)).length, winners: L.lineages.filter((l) => l.status === 'winner').length, done: L.lineages.filter((l) => l.status === 'done').length },
      waiting: pendingRounds().map((r) => ({ round: r.roundId, change: r.changeLabel, state: r.gate ? 'in review' : r.rendered ? 'made' : r.needsRender ? 'needs the round maker' : 'to make' })),
      tiktok: { signedIn: Boolean(tk.username), lastRead: tk.lastOk || null, stoppedSince: tk.blockedSince || null },
      lineages,
    };
  }

  async function cmdStatus(L) {
    if (flags.json) { console.log(JSON.stringify(L.lineages, null, 1)); return; }
    log(`settings: ${cfg.enabled ? 'on' : 'OFF (modules.clip_loop is false)'} · zone ${cfg.tz} · target ${pct(cfg.targetHold)} at 3 s · up to ${cfg.maxRounds} rounds · judged at ${cfg.minViews} views and ${cfg.minAgeH} h · store ${db.kind}`);
    if (!L.lineages.length) { console.log('No lineages yet. A clip joins once it is on TikTok and matched (tiktok-metrics.mjs match).'); return; }
    for (const l of L.lineages) {
      const ev = L.evById.get(l.best_id);
      const { state, reason } = stateOf(l, { clock, minViews: cfg.minViews, minAgeH: cfg.minAgeH });
      console.log(`${l.lineage_id.padEnd(22)} ${state.padEnd(12)} rounds ${l.round_n || 0}  best ${l.best_id}${ev?.tiktok ? ` (${ev.tiktok.views} views, held ${pct(ev.tiktok.hold3)})` : ''}${l.tiktok_first === false ? '  lesson only' : ''}  ${reason}`);
    }
    const pend = pendingRounds();
    if (pend.length) console.log(`Rounds in progress: ${pend.map((r) => `${r.roundId} (${r.changeLabel}, ${r.gate ? 'in review' : r.rendered ? 'made' : 'to make'})`).join(', ')}`);
  }

  // --- tick (the scheduled job) ---------------------------------------------------------------------------------
  async function cmdTick() {
    if (getKey('CLIPLOOP_OFF')) { log('CLIPLOOP_OFF is set; nothing runs'); return 0; }
    if (!cfg.enabled) { log(`the clip loop is off for ${slug} (set modules.clip_loop: true in brand.yaml)`); return 0; }
    const CRON = path.join(LOOP_DIR, 'cron-state.json');
    const LOCK = path.join(LOOP_DIR, 'cron.lock');
    const cron = readJson(CRON) || {};
    if (!DRY && !flags.force && cron.lastSuccess && Date.now() - Date.parse(cron.lastSuccess) < 5 * 3600000) { log(`ran ${Math.round((Date.now() - Date.parse(cron.lastSuccess)) / 60000)} minutes ago; not due yet (--force runs anyway)`); return 0; }
    if (!DRY) {
      fs.mkdirSync(LOOP_DIR, { recursive: true });
      try { fs.mkdirSync(LOCK); }
      catch {
        const age = Date.now() - fs.statSync(LOCK).mtimeMs;
        if (age < 2 * 3600000) { log('another run is in progress; exiting'); return 0; }
        fs.rmSync(LOCK, { recursive: true, force: true }); fs.mkdirSync(LOCK);
      }
    }
    let code = 0;
    try {
      // 1. a quick read of the brand's TikTok numbers for the open lineages (read only); the list scan is skipped
      //    when another job listed the account in the last 2 hours
      if (!flags['no-read']) {
        const tk = readJson(path.join(cacheDir(slug), 'tiktok', 'collector-state.json')) || {};
        const fresh = tk.lastCatalogAt && Date.now() - Date.parse(tk.lastCatalogAt) < 2 * 3600000;
        const a = [script('modules/loops/tiktok-metrics.mjs'), ...(fresh ? [] : ['catalog']), 'refresh', 'match', '--hot', '--limit', '12', '--scrolls', '3', '--client', slug, ...(DRY ? ['--dry-run'] : [])];
        log(`1/3 TikTok read (${fresh ? 'curves only' : 'list and curves'})`);
        const r = node(a, { stdio: 'inherit', timeout: 30 * 60000 });
        if (r.code === 4) log('TikTok wants a login or a check; judging on what is stored. Run: tiktok-metrics.mjs login');
        else if (r.code === 2) log('TikTok reading is not set up yet; judging on what is stored');
        else if (r.code !== 0) { partial = true; log(`tiktok-metrics exited ${r.code}; continuing`); }
      }
      // 2. the loop: open, judge, make the rounds due
      log('2/3 open, judge, make');
      let L = await loadLoop();
      await cmdOpen(L);
      await cmdJudge(L);
      let needMaker = false;
      for (const r of pendingRounds().filter((x) => !x.rendered && !x.needsRender)) {
        try { const res = await cmdMake(r.roundId); if (res === 'plan') needMaker = true; }
        catch (e) { partial = true; warn(`${r.roundId}: make failed: ${e.message}`); }
      }
      if (pendingRounds().some((x) => x.needsRender && !x.rendered)) needMaker = true;
      const madeUnchecked = pendingRounds().filter((x) => x.rendered && !x.gate && !x.checked);
      // the round maker: a headless Claude run renders edit plan rounds and looks at every made round's frames
      if (!DRY && !flags['no-maker'] && (needMaker || (cfg.roundMakerCheck && madeUnchecked.length))) {
        const bin = getKey('CLAUDE_BIN', 'claude');
        const brief = fs.readFileSync(script('commands/cliploop.md'), 'utf8').replace(/\$PLUGIN/g, PLUGIN_ROOT).replace(/\$CLIENT/g, slug);
        log(`round maker: claude -p --model ${getKey('PUBLICIST_MODEL', 'opus')} (${madeUnchecked.length} made round(s) to check${needMaker ? ', edit plans to render' : ''})`);
        const r = run(bin, ['-p', '--model', getKey('PUBLICIST_MODEL', 'opus'), '--allowedTools', 'Bash,Read,Write,Edit,Glob,Grep'], { input: `Brand slug: ${slug}\nPlugin folder: ${PLUGIN_ROOT}\n\n${brief}`, cwd: PLUGIN_ROOT, timeout: 60 * 60000, stdio: ['pipe', 'inherit', 'inherit'] });
        if (r.code !== 0) { partial = true; warn(`the round maker exited ${r.code ?? 'without a code'} (${r.err.slice(0, 160)}); the made rounds still go to review`); }
        L = await loadLoop();
      }
      // 3. review and send: open a gate for what is new, publish approved winners, book approved rounds
      log('3/3 review gate, approved winners and rounds');
      await cmdGate(L);
      L = await loadLoop();
      await cmdWinner(L);
      if (!DRY) await postApproved(L);
      flushLedger();
      const waiting = pendingRounds().filter((r) => r.gate && !r.posted);
      if (waiting.length) log(`${waiting.length} round(s) wait for approval on the review page`);
      code = partial ? 3 : 0;
    } catch (e) {
      warn(`tick failed: ${e.message || e}`);
      code = 1;
    } finally {
      if (!DRY) {
        try { fs.rmSync(LOCK, { recursive: true, force: true }); } catch {}
        if (code === 1) {
          const failures = (cron.consecutiveFailures || 0) + 1;
          writeJson(CRON, { ...cron, consecutiveFailures: failures, lastFailureAt: new Date().toISOString() });
          if (failures >= 2) await notify({ title: 'Clip loop failed', body: `The clip loop for ${slug} failed ${failures} runs in a row. Run: node modules/loops/clip-loop.mjs tick --client ${slug} --force and read the output.`, kind: 'failed' });
        } else writeJson(CRON, { lastSuccess: new Date().toISOString(), consecutiveFailures: 0, partial: code === 3 });
      }
    }
    return code;
  }

  // --- dispatch -------------------------------------------------------------------------------------------------
  const cmd = args[0];
  if (cmd === 'open') { await cmdOpen(await loadLoop()); }
  else if (cmd === 'judge') { await cmdJudge(await loadLoop(), args[1] || null); }
  else if (cmd === 'make') { if (!args[1]) throw new Error('make needs <round id>'); const r = await cmdMake(args[1]); if (r === 'failed') return 3; }
  else if (cmd === 'gate') { await cmdGate(await loadLoop()); }
  else if (cmd === 'post') { await cmdPost(args[1]); flushLedger(); }
  else if (cmd === 'skip') { if (!args[1] || !flags.why) throw new Error('skip needs <round id> --why "..."'); const f = readRound(args[1]); if (!f) throw new Error(`no round file for ${args[1]}`); await skipRound(f, flags.why); }
  else if (cmd === 'checked') { const f = readRound(args[1]); if (!f) throw new Error(`no round file for ${args[1]}`); f.checked = { at: nowIso(), note: flags.why || null }; saveRound(f); log(`${args[1]}: marked checked`); }
  else if (cmd === 'winner') { await cmdWinner(await loadLoop(), args[1] || null); flushLedger(); }
  else if (cmd === 'status') { await cmdStatus(await loadLoop()); }
  else if (cmd === 'report') {
    const rep = await report(await loadLoop());
    if (flags.out && !DRY) { writeJson(flags.out, rep); log(`report -> ${flags.out}`); }
    else if (flags.json) console.log(JSON.stringify(rep, null, 1));
    else { log(`${rep.counts.open} open, ${rep.counts.winners} winners, ${rep.counts.done} done; typical clip held ${pct(rep.benchmarks.hold3)} at 3 s (${rep.benchmarks.n} clips); target ${pct(rep.targetHold)}`); for (const w of rep.waiting) log(`  ${w.round}: ${w.change}, ${w.state}`); }
  }
  else if (cmd === 'ledger') { flushLedger(); }
  else if (cmd === 'tick') { return cmdTick(); }
  else { console.error(`unknown command "${cmd}"\n${USAGE}`); return 1; }
  return partial ? 3 : 0;
}
