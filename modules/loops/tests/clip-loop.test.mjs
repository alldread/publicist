// The clip loop: the mid clip drop finder on fixture curves, the judging and stop rules, the change picker, the keep
// maps, the slot picker (daylight saving, the day off, the caps), replan, and the approval guarantee: post --dry-run
// works offline with no keys, and a real post refuses without the review page's signed approval.
import { ROOT, tmp, makeGate, runNode } from '../../publish/tests/helpers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  midDrop, benchmarksFrom, findings, pickChange, whyFor, keepFor, keepString, hookSuggestion, applyVerdict, stopReason, igSeen, pickSlot,
  nextWinnerSlot, replanPlan, stateOf, loopConfig, parseDays, parseClockTime, approvalState, makePlan, captionsFor, DEFAULTS, BEHIND_STOP, MAX_LINEAGE_DAYS, THIN_DAYS,
} from '../clip-loop.mjs';
import { evidenceFor } from '../clip-lab.mjs';
import { hotDue, pickMatch } from '../tiktok-metrics.mjs';
import { makeClock } from '../../../lib/clock.mjs';

const FIX = JSON.parse(fs.readFileSync(path.join(ROOT, 'modules/loops/tests/fixtures/cliploop-curves.json'), 'utf8'));
const C = (name) => FIX[name].map(([second, r]) => ({ second, retained_fraction: r }));
const LA = makeClock('America/Los_Angeles');
const NOW = Date.parse('2026-11-12T20:00:00Z');
const hoursAgo = (h) => new Date(NOW - h * 3600000).toISOString();
const daysAgo = (d) => hoursAgo(d * 24);
const words = (line, from, step = 0.4) => line.split(' ').map((w, i) => ({ word: w, start: Number((from + i * step).toFixed(3)), end: Number((from + (i + 1) * step).toFixed(3)) }));
const clip = (over = {}) => ({ creative_id: 'k-a', batch: '2026-11-10', kind: 'call', editor: 'house', role: 'original', duration: 40, setup_mode: 'SELF_CONTAINED', first_speaker_word_at: 0, lane: 'reach', hook: 'A *hook*', words: [], source_id: 'v1', windows: [{ start: 100, end: 140 }], ...over });
const tt = (over = {}) => ({ tiktok_id: '7500000000000000001', permalink: 'https://www.tiktok.com/@x/video/7500000000000000001', create_time: hoursAgo(96), duration_ms: 40000,
  views: 400, likes: 20, comments: 2, shares: 3, saves: 6, catalog_at: hoursAgo(1), finish_rate: 0.12, avg_watch_time: 12, retention_curve: C('steady40'), traffic_source: [], ...over });
const ev = (c = {}, t = {}) => evidenceFor({ clip: clip(c), tt: t === null ? null : tt(t), now: NOW });
const bench = { hold3: 0.56, watched: 0.26, finished: 0.10, n: 20, since: '2026-09-01' };

// --- the drop finder on fixture curves --------------------------------------------------------------------------

test('a steady fade names no mid drop', () => {
  assert.deepEqual(midDrop(C('steady40'), 40, []), []);
});

test('a real cliff at 20 s is named with the words spoken there', () => {
  const w = [...words('so the first thing I always look at', 0), ...words('is whether the owner can leave for a month', 19)];
  const d = midDrop(C('cliff20'), 40, w);
  assert.equal(d.length, 1);
  assert.ok(d[0].at >= 18 && d[0].at <= 20, `at ${d[0].at}`);
  assert.ok(d[0].loss >= 0.07);
  assert.ok(d[0].excess >= 0.05);
  assert.match(d[0].line, /owner|whether|leave/);
});

test('a drop before second 10, inside the last 3 seconds, or where under 10% are watching is never named', () => {
  assert.deepEqual(midDrop(C('openingTail7'), 40, []), [], 'the opening tail is not a mid drop');
  assert.deepEqual(midDrop(C('lastSeconds'), 40, []), []);
  assert.deepEqual(midDrop(C('fewWatching'), 40, []), [], 'a handful of viewers left');
});

test('a slope still settling after the opening is not a cliff, and two drops close together are one', () => {
  assert.deepEqual(midDrop(C('settlingSlope'), 40, []), []);
  assert.equal(midDrop(C('twoClose'), 40, []).length, 1);
});

// --- judging ---------------------------------------------------------------------------------------------------

test('benchmarks are medians over measured house originals only', () => {
  const list = [ev({ creative_id: 'a' }, { retention_curve: C('steady40') }), ev({ creative_id: 'b' }, { retention_curve: C('open42') }),
    ev({ creative_id: 'r', role: 'round', parent_id: 'a' }, { retention_curve: C('fewWatching') }), ev({ creative_id: 'thin' }, { views: 20 })];
  const b = benchmarksFrom(list, { now: NOW });
  assert.equal(b.n, 2);
  assert.ok(b.hold3 > 0.6 && b.hold3 < 0.7, `hold3 ${b.hold3}`);
});

test('the opening is judged against the target, not the typical clip, and the target is a brand setting', () => {
  const at = (curve, views = 400, targetHold) => findings(ev({}, { retention_curve: C(curve), views }), { ...bench, hold3: 0.55 }, [], targetHold === undefined ? {} : { targetHold });
  assert.equal(at('open42').weakOpening, true, 'held 58%: above the typical 55% but under the 70% target');
  assert.equal(at('open25').weakOpening, false, 'held 75%: over the target');
  assert.equal(at('open32', 160).weakOpening, false, 'held 68% on 160 views: inside the noise');
  assert.equal(at('open42', 400, 0.5).weakOpening, false, 'a brand with a 50% target: 58% is fine');
  assert.match(whyFor('new_hook', at('open42')), /70% target/);
});

test('the change picker follows the order and never repeats a change', () => {
  const weak = findings(ev({ first_speaker_word_at: 5 }, { retention_curve: C('weakOpen40') }), bench, []);
  assert.equal(weak.weakOpening, true);
  assert.equal(weak.slowSetup, true);
  assert.equal(pickChange(weak, []), 'tighter_setup');
  assert.equal(pickChange(weak, [{ change: 'tighter_setup' }]), 'new_hook');
  assert.equal(pickChange(weak, [{ change: 'tighter_setup' }, { change: 'new_hook' }]), 'later_start');
  assert.equal(pickChange(weak, [{ change: 'tighter_setup' }, { change: 'new_hook', failed: true }, { change: 'later_start' }]), null, 'a failed change is never retried');
  assert.match(whyFor('tighter_setup', weak), /does not start until 0:05/);
  const mid = findings(ev({}, { retention_curve: C('midDrop2021') }), bench, words('x y z', 19));
  assert.equal(mid.weakOpening, false);
  assert.equal(pickChange(mid, []), null, 'openings only by default');
  assert.equal(pickChange(mid, [], { openingOnly: false }), 'cut_middle');
  assert.equal(pickChange(mid, [{ change: 'cut_middle' }], { openingOnly: false }), null);
  const long = findings(ev({ duration: 52 }, { duration_ms: 52000, retention_curve: C('steady52'), finish_rate: 0.03, avg_watch_time: 12 }), bench, []);
  assert.equal(long.weakFinish, true);
  assert.equal(pickChange(long, [], { openingOnly: false }), 'trim_end');
  assert.equal(findings(ev({}, null), bench, []), null, 'thin data is never judged');
  assert.equal(findings(ev({}, { views: 100 }), bench, []), null, 'under the minimum views is never judged');
  assert.equal(pickChange(findings(ev({}, { retention_curve: C('open20') }), bench, []), []), null, 'nothing to fix');
});

test('keep maps snap to word edges and refuse what the words cannot support', () => {
  const w = [...words('What happens to a founder when the business runs itself.', 0), ...words('The first exit is doing to delegating.', 6), ...words('Which exit are you on right now?', 12)];
  assert.deepEqual(keepFor('tighter_setup', { words: w, duration: 40, firstSpeakerWordAt: 5 }), [[4.7, 40]]);
  assert.equal(keepFor('tighter_setup', { words: w, duration: 40, firstSpeakerWordAt: 0 }), null);
  const later = keepFor('later_start', { words: w, duration: 40 });
  assert.ok(later && later[0][0] >= 5.5 && later[0][0] <= 6.1, `later start at ${later && later[0][0]}`);
  const mid = keepFor('cut_middle', { words: w, duration: 40, drop: { at: 7, to: 10 } });
  assert.deepEqual(mid, [[0, 6], [8.8, 40]], 'back to the sentence start, forward to its end');
  assert.equal(keepString(mid), '0-6,8.8-40');
  assert.equal(keepFor('cut_middle', { words: w, duration: 9.5, drop: { at: 7, to: 10 } }), null, 'a cut that would eat the ending');
  const jw = w.map((x) => (x.start === 12 ? { ...x, br: true } : x));
  assert.equal(keepFor('cut_middle', { words: jw, duration: 40, drop: { at: 8, to: 11 } })[1][0], 8.8, 'a joint the clip already has wins');
  const long = [...w, ...words('And that is the whole point of the five exits.', 30), ...words('So keep going.', 44)];
  const trim = keepFor('trim_end', { words: long, duration: 52 });
  assert.ok(trim && trim[0][1] >= 33 && trim[0][1] < 45, `trim end at ${trim && trim[0][1]}`);
  assert.equal(keepFor('trim_end', { words: words('a b c.', 1), duration: 52 }), null, 'no landing sentence in reach');
});

test('a hook suggestion is one of the clip\'s own lines, never the current hook', () => {
  assert.equal(hookSuggestion({ hook: 'Which exit are you on right now?', bestLine: 'Which exit are you on right now?', landingLine: 'The first exit is doing to delegating.' }), 'The first exit is doing to delegating.');
  const w = [...words('What happens to a founder.', 0), ...words('The first exit is doing to delegating.', 4), ...words('Which exit are you on?', 9)];
  assert.equal(hookSuggestion({ words: w, hook: 'x' }), 'The first exit is doing to delegating.');
});

// --- verdicts and stop rules ----------------------------------------------------------------------------------

test('verdicts move the best cut and the streak, and too early is replaced on the next look', () => {
  const l = { lineage_id: 'k-a', root_id: 'k-a', best_id: 'k-a', behind_streak: 0, round_n: 1, verdicts: [], opened_at: daysAgo(5) };
  const early = applyVerdict(l, { verdict: 'too early', aId: 'k-a', bId: 'k-a-r1', rows: [], why: 'young', a: {}, b: {} }, 'k-a-r1');
  assert.equal(early.verdict, 'too early');
  const ahead = applyVerdict(early.lineage, { verdict: 'b ahead', aId: 'k-a', bId: 'k-a-r1', rows: [], a: {}, b: {} }, 'k-a-r1');
  assert.equal(ahead.lineage.best_id, 'k-a-r1');
  assert.equal(ahead.lineage.verdicts.length, 1, 'the too early entry was replaced');
  const b1 = applyVerdict(ahead.lineage, { verdict: 'a ahead', aId: 'k-a-r1', bId: 'k-a-r2', rows: [], a: {}, b: {} }, 'k-a-r2');
  const b2 = applyVerdict({ ...b1.lineage, round_n: 2 }, { verdict: 'a ahead', aId: 'k-a-r1', bId: 'k-a-r3', rows: [], a: {}, b: {} }, 'k-a-r3');
  assert.equal(b2.lineage.behind_streak, BEHIND_STOP);
  assert.equal(stopReason(b2.lineage, { now: NOW }), 'behind_twice');
  const mixed = applyVerdict(ahead.lineage, { verdict: 'mixed', aId: 'k-a-r1', bId: 'k-a-r2', rows: [], a: {}, b: {} }, 'k-a-r2');
  assert.equal(mixed.lineage.best_id, 'k-a-r1');
  assert.equal(mixed.lineage.behind_streak, 0);
});

test('the stop rules: behind twice, the last round (a brand setting), three weeks, thin for a week', () => {
  const base = { behind_streak: 0, round_n: 0, opened_at: daysAgo(2) };
  assert.equal(stopReason(base, { now: NOW }), null);
  assert.equal(stopReason({ ...base, round_n: DEFAULTS.max_rounds }, { now: NOW }), 'max_rounds');
  assert.equal(stopReason({ ...base, round_n: 2 }, { now: NOW, maxRounds: 2 }), 'max_rounds');
  assert.equal(stopReason({ ...base, opened_at: daysAgo(MAX_LINEAGE_DAYS + 1) }, { now: NOW }), 'expired');
  assert.equal(stopReason(base, { rootThin: true, rootAgeDays: THIN_DAYS + 1, now: NOW }), 'thin');
  assert.equal(stopReason(base, { rootThin: true, rootAgeDays: 2, now: NOW }), null);
  assert.equal(stopReason({ ...base, round_n: 1 }, { rootThin: true, rootAgeDays: 9, now: NOW }), null, 'thin only stops a lineage with no rounds');
});

test('a moment that was on Instagram is seen through the root, its parent, a sibling or the same source window', () => {
  const root = clip({ creative_id: 'k-a-v1', parent_id: 'k-a', role: 'variant' });
  const reg = [clip({ creative_id: 'k-a' }), root, clip({ creative_id: 'k-a-c', parent_id: 'k-a', role: 'variant' }), clip({ creative_id: 'k-other', windows: [{ start: 120, end: 160 }] }), clip({ creative_id: 'k-far', windows: [{ start: 900, end: 940 }] })];
  assert.equal(igSeen(root, reg, new Set(['k-a'])), true);
  assert.equal(igSeen(root, reg, new Set(['k-a-c'])), true);
  assert.equal(igSeen(root, reg, new Set(['k-other'])), true);
  assert.equal(igSeen(root, reg, new Set(['k-far'])), false);
});

test('states read in plain words', () => {
  assert.equal(stateOf({ status: 'waiting', round_n: 0 }).state, 'watching');
  assert.equal(stateOf({ status: 'winner', winner_id: 'k-a-r2', root_id: 'k-a' }).reason, 'Winner: round 2.');
  assert.match(stateOf({ status: 'winner_gated' }).reason, /review page/);
  assert.equal(stateOf({ status: 'done', done_reason: 'thin' }).state, 'skipped');
  assert.match(stateOf({ status: 'done', done_reason: 'nothing_to_fix', tiktok_first: false }).reason, /already on Instagram/);
});

// --- the slot picker --------------------------------------------------------------------------------------------

test('the slot picker: first slot, an hour ahead, 48 h after the last post, never the original\'s day, the daily cap, the day off', () => {
  const now = LA.clockMs('2026-11-12', 10, 0);   // a Thursday, 10:00
  const s = (o) => pickSlot({ clock: LA, now, ...o });
  assert.equal(s().iso, '2026-11-12T12:00:00-08:00');
  assert.equal(pickSlot({ clock: LA, now: LA.clockMs('2026-11-12', 11, 30) }).iso, '2026-11-12T17:00:00-08:00', 'noon is under an hour away');
  assert.equal(s({ lastPostAt: '2026-11-11T09:00:00-08:00' }).iso, '2026-11-13T12:00:00-08:00');
  assert.equal(s({ blockedDates: ['2026-11-12'] }).iso, '2026-11-13T12:00:00-08:00');
  assert.equal(s({ loopCountByDate: { '2026-11-12': 2 } }).iso, '2026-11-13T12:00:00-08:00');
  assert.equal(s({ takenAt: [LA.clockMs('2026-11-12', 12, 0)] }).iso, '2026-11-12T17:00:00-08:00');
  assert.equal(s({ sameCaptionAt: [LA.clockMs('2026-11-12', 9, 0)] }).iso, '2026-11-13T12:00:00-08:00');
  assert.equal(pickSlot({ clock: LA, now: LA.clockMs('2026-11-14', 18, 0) }).iso, '2026-11-16T12:00:00-08:00', 'Saturday evening skips Sunday');
  assert.equal(s({ loopCountByDate: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`2026-11-${String(12 + i).padStart(2, '0')}`, 2])) }), null);
  // brand settings: other slot times and days
  assert.equal(s({ slots: [[9, 30]], days: parseDays(['sat', 'sun']) }).iso, '2026-11-14T09:30:00-08:00');
});

test('the daylight saving edge: a post on Friday 10/30 at 5 PM summer time gets Monday 11/2 at noon winter time', () => {
  const s = pickSlot({ clock: LA, now: LA.clockMs('2026-10-31', 10, 0), lastPostAt: '2026-10-30T17:00:00-07:00' });
  assert.equal(s.iso, '2026-11-02T12:00:00-08:00');
  const chi = makeClock('America/Chicago');
  assert.equal(pickSlot({ clock: chi, now: chi.clockMs('2026-03-07', 18, 0) }).iso, '2026-03-09T12:00:00-05:00', 'spring forward, in another zone');
});

test('the winner time: today when an hour away, else the next free loop day', () => {
  assert.equal(nextWinnerSlot({ clock: LA, now: LA.clockMs('2026-11-12', 10, 0) }).iso, '2026-11-12T12:00:00-08:00');
  assert.equal(nextWinnerSlot({ clock: LA, now: LA.clockMs('2026-11-12', 11, 30) }).iso, '2026-11-13T12:00:00-08:00');
  assert.equal(nextWinnerSlot({ clock: LA, now: LA.clockMs('2026-11-14', 13, 0) }).iso, '2026-11-16T12:00:00-08:00');
  assert.equal(nextWinnerSlot({ clock: LA, now: LA.clockMs('2026-11-12', 10, 0), bookedDates: ['2026-11-12'] }).iso, '2026-11-13T12:00:00-08:00');
});

test('brand settings: defaults, parsing and refusals', () => {
  const cfg = loopConfig({ slug: 'x', data: { posting: { timezone: 'America/Chicago' } } });
  assert.equal(cfg.enabled, false, 'off until turned on');
  assert.equal(cfg.targetHold, 0.7);
  assert.deepEqual(cfg.slots, [[12, 0], [17, 0]]);
  assert.deepEqual(cfg.days, [1, 2, 3, 4, 5, 6]);
  assert.equal(cfg.tz, 'America/Chicago');
  const on = loopConfig({ slug: 'x', data: { loops: { clip_loop: { enabled: true, target_hold: 0.6, max_rounds: 2, slots: ['08:15'], days: ['monday', 3] } } } });
  assert.equal(on.enabled, true);
  assert.equal(on.maxRounds, 2);
  assert.deepEqual(on.slots, [[8, 15]]);
  assert.deepEqual(on.days, [1, 3]);
  assert.throws(() => parseClockTime('25:00'));
  assert.throws(() => parseDays(['someday']));
});

// --- replan, make plans, captions -----------------------------------------------------------------------------

const plan = () => ({
  slug: 'k-a', base: '/x/k-a.base.mp4', duration: 20, fps: 30,
  hook: { text: 'Old *hook*' }, words: [...words('one two three four five', 0, 1), ...words('six seven eight nine ten', 5, 1), ...words('eleven twelve thirteen', 10, 1), ...words('fourteen fifteen sixteen', 13, 1)],
  cues: [{ id: 'c1', t0: 1, t1: 4 }, { id: 'c2', t0: 6, t1: 9 }, { id: 'c3', t0: 14, t1: 18, place: { anchorT: 14.5, front: false } }],
  track: { fps: 30, frames: Array.from({ length: 600 }, (_, i) => ({ i })) },
});

test('replan shifts words and cues by the keep map, marks the cut, drops what was cut away, re indexes the track', () => {
  const { plan: p, words: w, dropped } = replanPlan(plan(), { keep: [[0, 5], [10, 20]], slug: 'k-a-r1', base: '/x/k-a-r1.base.mp4' });
  assert.equal(p.slug, 'k-a-r1');
  assert.equal(p.duration, 15);
  assert.equal(w.length, 11);
  assert.equal(w[5].word, 'eleven');
  assert.equal(w[5].start, 5);
  assert.equal(w[5].br, true);
  assert.deepEqual(dropped, ['c2']);
  assert.equal(p.cues[1].t0, 9);
  assert.equal(p.cues[1].place.anchorT, 9.5);
  assert.equal(p.track.frames.length, 450);
  assert.equal(p.track.frames[150].i, 300);
  const hookOnly = replanPlan(plan(), { slug: 'k-a-r2', hook: 'New *line*' });
  assert.equal(hookOnly.plan.hook.text, 'New *line*');
  assert.equal(hookOnly.words.length, 16);
  const flat = replanPlan({ ...plan(), track: 'some/track.json', matte: '/x/m.webm' }, { keep: [[0, 10]], slug: 'x' });
  assert.equal(flat.plan.track, null);
  assert.equal(flat.plan.matte, null);
  assert.throws(() => replanPlan(plan(), { keep: [[5, 2]], slug: 'x' }));
});

test('how a round gets made: an edit plan, a re render from source, a trim, or a reason it cannot', () => {
  assert.equal(makePlan({ render: { edit: '/x/p.json' } }, { keep: '0-5' }).how, 'plan');
  const src = makePlan(clip(), { keep: '2-40' });
  assert.equal(src.how, 'source');
  assert.deepEqual(src.windows, [{ start: 102, end: 140 }], 'clip seconds mapped back to the recording');
  assert.equal(makePlan(clip({ source_id: null }), { keep: '2-40' }).how, 'trim');
  const none = makePlan(clip({ source_id: null }), { keep: null });
  assert.equal(none.how, null);
  assert.match(none.why, /new hook/);
});

test('winner captions: the clip\'s own, else the TikTok opening, and a YouTube title inside 100 characters', () => {
  const c = captionsFor({}, { creative_id: 'k-a', hook: 'Red on the *dashboard*' }, 'Opening line here.\n\nKeyword line', { suffix: ' | Show' });
  assert.equal(c.ig, 'Opening line here.');
  assert.equal(c.ytTitle, 'Red on the dashboard | Show');
  assert.equal(c.derived, true);
  const own = captionsFor({ captions: { instagram: 'IG', facebook: 'FB', youtube: 'YT', youtubeTitle: 'T' } }, { creative_id: 'k-a' });
  assert.deepEqual([own.ig, own.fb, own.yt, own.ytTitle, own.derived], ['IG', 'FB', 'YT', 'T', false]);
  assert.ok(captionsFor({}, { hook: 'x'.repeat(300) }, '', { suffix: ' | S' }).ytTitle.length <= 100);
});

test('the reader\'s hot tier and the matcher still pin a round two days after its original', () => {
  const rows = Array.from({ length: 15 }, (_, i) => ({ tiktok_id: String(i), create_time: daysAgo(i), fetched_at: hoursAgo(i === 0 ? 1 : 7), refresh_state: i === 1 ? 'frozen' : 'active' }));
  const hot = hotDue(rows, NOW);
  assert.equal(hot.length, 12);
  assert.equal(hot[0].tiktok_id, '2');
  const cap = 'Red on the dashboard is the only meeting I need.\n\nThe newest episode is on the site';
  const videos = [{ tiktok_id: '1', caption: cap, create_time: '2026-11-10T17:01:00Z' }, { tiktok_id: '2', caption: cap, create_time: '2026-11-13T01:00:30Z' }];
  const a = pickMatch({ creative_id: 'k-a', caption: cap, scheduled_at: '2026-11-10T09:00:00-08:00' }, videos);
  assert.equal(a.video.tiktok_id, '1');
  assert.equal(pickMatch({ creative_id: 'k-a-r1', caption: cap, scheduled_at: '2026-11-12T17:00:00-08:00' }, videos.filter((v) => v !== a.video)).video.tiktok_id, '2');
});

// --- approval: the hard guarantee --------------------------------------------------------------------------------

test('approvalState reads a gate without throwing', async () => {
  const { verifyStamp } = await import('../../publish/approval.mjs');
  const item = { id: 'k-a-r1', kind: 'recut', caption: 'c', duration: 30, assets: ['k-a-r1.mp4'] };
  assert.equal(approvalState(null, verifyStamp).state, 'none');
  assert.equal(approvalState({ dir: await makeGate({ items: [item], stamped: null }), id: 'k-a-r1' }, verifyStamp).state, 'waiting');
  assert.equal(approvalState({ dir: await makeGate({ items: [item], approve: ['k-a-r1'] }), id: 'k-a-r1' }, verifyStamp).state, 'approved');
  assert.equal(approvalState({ dir: await makeGate({ items: [item], reject: ['k-a-r1'] }), id: 'k-a-r1' }, verifyStamp).state, 'rejected');
  assert.equal(approvalState({ dir: await makeGate({ items: [item], approve: ['k-a-r1'], stamped: 'forged' }), id: 'k-a-r1' }, verifyStamp).state, 'problem');
});

/** A brand, a lineage, a made round and its registry rows on disk, all in temp folders. Returns what a run needs. */
function world({ gate = null, enabled = true } = {}) {
  const home = tmp('sm-home-'), cache = tmp('sm-cache-');
  const pdir = path.join(home, 'projects', 'demo');
  fs.mkdirSync(pdir, { recursive: true });
  fs.writeFileSync(path.join(pdir, 'brand.yaml'), [
    'name: Sam Example', 'slug: demo', 'posting:', '  timezone: America/Chicago',
    'channels:', '  tiktok:', '    buffer_channel_env: BUFFER_CH_DEMO_TIKTOK', '  facebook:', '    buffer_channel_env: BUFFER_CH_DEMO_FACEBOOK',
    'loops:', '  clip_loop:', `    enabled: ${enabled}`, '    start_date: 2026-11-01', '',
  ].join('\n'));
  const state = path.join(cache, 'demo', 'state');
  fs.mkdirSync(state, { recursive: true });
  const rounds = path.join(cache, 'demo', 'cliploop', 'rounds');
  fs.mkdirSync(rounds, { recursive: true });
  const mp4 = path.join(rounds, 'k-a-r1.mp4');
  fs.writeFileSync(mp4, 'not really a video');
  const reg = [clip({ creative_id: 'k-a', lineage_id: 'k-a', round_n: 0, captions: { tiktok: 'Red on the dashboard is all I need.\n\nMore on the site' } }),
    clip({ creative_id: 'k-a-r1', lineage_id: 'k-a', round_n: 1, role: 'round', parent_id: 'k-a', change: 'new_hook', render: { asset: mp4 } })];
  fs.writeFileSync(path.join(state, 'loop-clip_registry.json'), JSON.stringify({ rows: reg }));
  fs.writeFileSync(path.join(state, 'loop-clip_lineages.json'), JSON.stringify({ rows: [{ lineage_id: 'k-a', root_id: 'k-a', status: 'round_due', tiktok_first: true, best_id: 'k-a', round_n: 0, changes_tried: [], behind_streak: 0, last_post_at: '2026-11-02T15:00:00Z', verdicts: [], opened_at: '2026-11-02T16:00:00Z' }] }));
  const round = { lineageId: 'k-a', roundId: 'k-a-r1', roundN: 1, bestId: 'k-a', rootId: 'k-a', change: 'new_hook', changeLabel: 'new hook', why: 'Held 50%.', keep: null, hookText: 'A new line',
    tiktokCaption: 'Red on the dashboard is all I need.\n\nMore on the site', batch: '2026-11-12', rendered: { file: mp4, how: 'source', duration: 30 }, gate, posted: null, skipped: null };
  fs.writeFileSync(path.join(rounds, 'k-a-r1.json'), JSON.stringify(round));
  const env = { SOCIAL_MACHINE_HOME: home, SOCIAL_MACHINE_CACHE_DIR: cache, SOCIAL_MACHINE_NOTIFY_CMD: 'true' };
  return { env, cache, mp4, run: (args) => runNode('modules/loops/clip-loop.mjs', [...args, '--client', 'demo'], env) };
}
const recut = { id: 'k-a-r1', kind: 'recut', title: 'Round 1: new hook', caption: 'Red on the dashboard is all I need.', duration: 30, assets: ['k-a-r1.mp4'] };
const gateOf = (dir) => ({ dir, id: 'k-a-r1', file: path.join(dir, 'k-a-r1.mp4') });

test('post --dry-run works offline with no keys and no approval, and books nothing', () => {
  const w = world();
  const r = w.run(['post', 'k-a-r1', '--dry-run']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /would book k-a-r1\.mp4 on TikTok at 20\d\d-\d\d-\d\dT1[27]:00:00-0[56]:00/);
  assert.match(r.stdout, /dry-run OK/);
  const round = JSON.parse(fs.readFileSync(path.join(w.cache, 'demo', 'cliploop', 'rounds', 'k-a-r1.json'), 'utf8'));
  assert.equal(round.posted, null, 'nothing recorded');
});

test('a real post refuses a round that never went through a review gate', () => {
  const r = world().run(['post', 'k-a-r1']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /has not been through a review gate/);
});

test('a real post refuses without a submitted page, with a forged stamp, when rejected, and when the file changed', async () => {
  const cases = [
    [{ stamped: null }, /no selections\.json/],
    [{ stamped: 'forged', approve: ['k-a-r1'] }, /does not match|not submitted/],
    [{ reject: ['k-a-r1'] }, /was not approved/],
  ];
  for (const [opts, why] of cases) {
    const dir = await makeGate({ items: [recut], ...opts });
    const r = world({ gate: gateOf(dir) }).run(['post', 'k-a-r1']);
    assert.equal(r.status, 1, `${JSON.stringify(opts)}: ${r.stdout}`);
    assert.match(r.stderr, why);
  }
  const dir = await makeGate({ items: [recut], approve: ['k-a-r1'] });
  fs.writeFileSync(path.join(dir, 'k-a-r1.mp4'), 'swapped after approval');
  const r = world({ gate: gateOf(dir) }).run(['post', 'k-a-r1']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /is not a file the reviewer approved/);
});

test('an approved round passes the approval check (and then stops at Buffer, which has no key here)', async () => {
  const dir = await makeGate({ items: [recut], approve: ['k-a-r1'] });
  const r = world({ gate: gateOf(dir) }).run(['post', 'k-a-r1']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /buffer push failed/);
  assert.doesNotMatch(r.stderr, /approv|stamp|selections/i);
});

test('gate puts a made round into a review gate that passes gate.mjs check, with nothing posted', () => {
  const w = world();
  const r = w.run(['gate']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const round = JSON.parse(fs.readFileSync(path.join(w.cache, 'demo', 'cliploop', 'rounds', 'k-a-r1.json'), 'utf8'));
  assert.ok(round.gate && fs.existsSync(round.gate.file), 'the round points at its gate copy');
  const data = JSON.parse(fs.readFileSync(path.join(round.gate.dir, 'data.json'), 'utf8'));
  assert.equal(data.creatives[0].kind, 'recut');
  assert.equal(data.creatives[0].context.lineage, 'k-a');
  assert.equal(round.posted, null);
  assert.ok(!fs.existsSync(path.join(round.gate.dir, 'selections.json')), 'nobody approved anything');
});

test('tick stays off until the brand turns it on, and CLIPLOOP_OFF stops it', () => {
  const off = world({ enabled: false }).run(['tick']);
  assert.equal(off.status, 0);
  assert.match(off.stdout, /off for demo/);
  const w = world();
  const killed = runNode('modules/loops/clip-loop.mjs', ['tick', '--client', 'demo'], { ...w.env, CLIPLOOP_OFF: '1' });
  assert.equal(killed.status, 0);
  assert.match(killed.stdout, /CLIPLOOP_OFF/);
});

test('tick --dry-run runs offline end to end with no keys and changes nothing', () => {
  const w = world();
  const before = fs.readFileSync(path.join(w.cache, 'demo', 'state', 'loop-clip_lineages.json'), 'utf8');
  const r = w.run(['tick', '--dry-run', '--no-read']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /would open a review gate/);
  assert.equal(fs.readFileSync(path.join(w.cache, 'demo', 'state', 'loop-clip_lineages.json'), 'utf8'), before);
});
