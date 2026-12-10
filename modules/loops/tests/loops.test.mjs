import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { ROOT, tmp, runNode, makeGate } from '../../publish/tests/helpers.mjs';
import { retainedAt, downsample, wordsBetween, findDrops, saveRate, forYouShare, evidenceFor, compare, clearGap, lessonsFrom, candidatesFrom, bufferCheck, buildMeta, registryRow, rowsFromGate, parseKeep, keepToSource, buildSlice, median, cleanTitle, ownOutliers, labConfig, MIN_VIEWS } from '../clip-lab.mjs';
import { tier, parseRetention, summarize, catalogRow, captionHead, pickMatch, tiktokIdFrom, dueRows, health, labAccount, onLab, hotDue } from '../tiktok-metrics.mjs';
import { midDrop, benchmarksFrom, findings, pickChange, whyFor, keepFor, keepString, hookSuggestion, applyVerdict, stopReason, igSeen, pickSlot, nextWinnerSlot, replanPlan, stateOf, loopConfig, parseDays, parseClockTime, approvalState, makePlan, captionsFor, DEFAULTS, BEHIND_STOP, MAX_LINEAGE_DAYS, THIN_DAYS } from '../clip-loop.mjs';
import { makeClock } from '../../../lib/env.mjs';
import { applyPatch, eligibleRoots, bookSlots, orderFor, pairResult, decide, pickNext, rankArms, standout, compareCuts, trialSlot, variantStage, postSlug, DEFAULTS as LAB_DEFAULTS } from '../format-lab.mjs';
import { planLadder, zoomFilter, hookTrialVariable, refeedPicks, variableReport, matchMains, matchMedia, insightNumbers, shortcode, approvalFor, normCaption, FIRST_BEFORE_MAIN_H, LEAD_MIN, DEFAULTS as TRIAL_DEFAULTS } from '../trial-ladder.mjs';

const FIX = {"steady40": [[0, 1], [1, 0.9], [2, 0.8], [3, 0.7], [4, 0.695], [5, 0.69], [6, 0.685], [7, 0.68], [8, 0.675], [9, 0.67], [10, 0.665], [11, 0.66], [12, 0.655], [13, 0.65], [14, 0.645], [15, 0.64], [16, 0.635], [17, 0.63], [18, 0.625], [19, 0.62], [20, 0.615], [21, 0.61], [22, 0.605], [23, 0.6], [24, 0.595], [25, 0.59], [26, 0.585], [27, 0.58], [28, 0.575], [29, 0.57], [30, 0.565], [31, 0.56], [32, 0.555], [33, 0.55], [34, 0.545], [35, 0.54], [36, 0.535], [37, 0.53], [38, 0.525], [39, 0.52], [40, 0.515]], "cliff20": [[0, 1], [1, 0.9], [2, 0.8], [3, 0.7], [4, 0.695], [5, 0.69], [6, 0.685], [7, 0.68], [8, 0.675], [9, 0.67], [10, 0.665], [11, 0.66], [12, 0.655], [13, 0.65], [14, 0.645], [15, 0.64], [16, 0.635], [17, 0.63], [18, 0.625], [19, 0.62], [20, 0.575], [21, 0.54], [22, 0.535], [23, 0.53], [24, 0.525], [25, 0.52], [26, 0.515], [27, 0.51], [28, 0.505], [29, 0.5], [30, 0.495], [31, 0.49], [32, 0.485], [33, 0.48], [34, 0.475], [35, 0.47], [36, 0.465], [37, 0.46], [38, 0.455], [39, 0.45], [40, 0.445]], "openingTail7": [[0, 1], [1, 0.9], [2, 0.8], [3, 0.7], [4, 0.695], [5, 0.69], [6, 0.685], [7, 0.58], [8, 0.495], [9, 0.49], [10, 0.485], [11, 0.48], [12, 0.475], [13, 0.47], [14, 0.465], [15, 0.46], [16, 0.455], [17, 0.45], [18, 0.445], [19, 0.44], [20, 0.435], [21, 0.43], [22, 0.425], [23, 0.42], [24, 0.415], [25, 0.41], [26, 0.405], [27, 0.4], [28, 0.395], [29, 0.39], [30, 0.385], [31, 0.38], [32, 0.375], [33, 0.37], [34, 0.365], [35, 0.36], [36, 0.355], [37, 0.35], [38, 0.345], [39, 0.34], [40, 0.335]], "lastSeconds": [[0, 1], [1, 0.9], [2, 0.8], [3, 0.7], [4, 0.695], [5, 0.69], [6, 0.685], [7, 0.68], [8, 0.675], [9, 0.67], [10, 0.665], [11, 0.66], [12, 0.655], [13, 0.65], [14, 0.645], [15, 0.64], [16, 0.635], [17, 0.63], [18, 0.625], [19, 0.62], [20, 0.615], [21, 0.61], [22, 0.605], [23, 0.6], [24, 0.595], [25, 0.59], [26, 0.585], [27, 0.58], [28, 0.575], [29, 0.57], [30, 0.565], [31, 0.56], [32, 0.555], [33, 0.55], [34, 0.545], [35, 0.54], [36, 0.535], [37, 0.53], [38, 0.525], [39, 0.32], [40, 0.315]], "fewWatching": [[0, 1], [1, 0.6933], [2, 0.3867], [3, 0.08], [4, 0.075], [5, 0.07], [6, 0.065], [7, 0.06], [8, 0.055], [9, 0.05], [10, 0.045], [11, 0.04], [12, 0.035], [13, 0.03], [14, 0.025], [15, 0.02], [16, 0.015], [17, 0.01], [18, 0.005], [19, 0], [20, 0], [21, 0], [22, 0], [23, 0], [24, 0], [25, 0], [26, 0], [27, 0], [28, 0], [29, 0], [30, 0], [31, 0], [32, 0], [33, 0], [34, 0], [35, 0], [36, 0], [37, 0], [38, 0], [39, 0], [40, 0]], "settlingSlope": [[0, 1], [1, 0.9], [2, 0.8], [3, 0.7], [4, 0.67], [5, 0.64], [6, 0.61], [7, 0.58], [8, 0.55], [9, 0.52], [10, 0.49], [11, 0.46], [12, 0.43], [13, 0.425], [14, 0.42], [15, 0.415], [16, 0.41], [17, 0.405], [18, 0.4], [19, 0.395], [20, 0.39], [21, 0.385], [22, 0.38], [23, 0.375], [24, 0.37], [25, 0.365], [26, 0.36], [27, 0.355], [28, 0.35], [29, 0.345], [30, 0.34], [31, 0.335], [32, 0.33], [33, 0.325], [34, 0.32], [35, 0.315], [36, 0.31], [37, 0.305], [38, 0.3], [39, 0.295], [40, 0.29]], "twoClose": [[0, 1], [1, 0.9], [2, 0.8], [3, 0.7], [4, 0.695], [5, 0.69], [6, 0.685], [7, 0.68], [8, 0.675], [9, 0.67], [10, 0.665], [11, 0.66], [12, 0.655], [13, 0.65], [14, 0.645], [15, 0.59], [16, 0.555], [17, 0.5], [18, 0.495], [19, 0.49], [20, 0.485], [21, 0.48], [22, 0.475], [23, 0.47], [24, 0.465], [25, 0.46], [26, 0.455], [27, 0.45], [28, 0.445], [29, 0.44], [30, 0.435], [31, 0.43], [32, 0.425], [33, 0.42], [34, 0.415], [35, 0.41], [36, 0.405], [37, 0.4], [38, 0.395], [39, 0.39], [40, 0.385]], "weakOpen40": [[0, 1], [1, 0.8], [2, 0.6], [3, 0.4], [4, 0.395], [5, 0.39], [6, 0.385], [7, 0.38], [8, 0.375], [9, 0.37], [10, 0.365], [11, 0.36], [12, 0.355], [13, 0.35], [14, 0.345], [15, 0.34], [16, 0.335], [17, 0.33], [18, 0.325], [19, 0.32], [20, 0.315], [21, 0.31], [22, 0.305], [23, 0.3], [24, 0.295], [25, 0.29], [26, 0.285], [27, 0.28], [28, 0.275], [29, 0.27], [30, 0.265], [31, 0.26], [32, 0.255], [33, 0.25], [34, 0.245], [35, 0.24], [36, 0.235], [37, 0.23], [38, 0.225], [39, 0.22], [40, 0.215]], "open42": [[0, 1], [1, 0.86], [2, 0.72], [3, 0.58], [4, 0.575], [5, 0.57], [6, 0.565], [7, 0.56], [8, 0.555], [9, 0.55], [10, 0.545], [11, 0.54], [12, 0.535], [13, 0.53], [14, 0.525], [15, 0.52], [16, 0.515], [17, 0.51], [18, 0.505], [19, 0.5], [20, 0.495], [21, 0.49], [22, 0.485], [23, 0.48], [24, 0.475], [25, 0.47], [26, 0.465], [27, 0.46], [28, 0.455], [29, 0.45], [30, 0.445], [31, 0.44], [32, 0.435], [33, 0.43], [34, 0.425], [35, 0.42], [36, 0.415], [37, 0.41], [38, 0.405], [39, 0.4], [40, 0.395]], "open32": [[0, 1], [1, 0.8933], [2, 0.7867], [3, 0.68], [4, 0.675], [5, 0.67], [6, 0.665], [7, 0.66], [8, 0.655], [9, 0.65], [10, 0.645], [11, 0.64], [12, 0.635], [13, 0.63], [14, 0.625], [15, 0.62], [16, 0.615], [17, 0.61], [18, 0.605], [19, 0.6], [20, 0.595], [21, 0.59], [22, 0.585], [23, 0.58], [24, 0.575], [25, 0.57], [26, 0.565], [27, 0.56], [28, 0.555], [29, 0.55], [30, 0.545], [31, 0.54], [32, 0.535], [33, 0.53], [34, 0.525], [35, 0.52], [36, 0.515], [37, 0.51], [38, 0.505], [39, 0.5], [40, 0.495]], "open25": [[0, 1], [1, 0.9167], [2, 0.8333], [3, 0.75], [4, 0.745], [5, 0.74], [6, 0.735], [7, 0.73], [8, 0.725], [9, 0.72], [10, 0.715], [11, 0.71], [12, 0.705], [13, 0.7], [14, 0.695], [15, 0.69], [16, 0.685], [17, 0.68], [18, 0.675], [19, 0.67], [20, 0.665], [21, 0.66], [22, 0.655], [23, 0.65], [24, 0.645], [25, 0.64], [26, 0.635], [27, 0.63], [28, 0.625], [29, 0.62], [30, 0.615], [31, 0.61], [32, 0.605], [33, 0.6], [34, 0.595], [35, 0.59], [36, 0.585], [37, 0.58], [38, 0.575], [39, 0.57], [40, 0.565]], "open20": [[0, 1], [1, 0.9333], [2, 0.8667], [3, 0.8], [4, 0.795], [5, 0.79], [6, 0.785], [7, 0.78], [8, 0.775], [9, 0.77], [10, 0.765], [11, 0.76], [12, 0.755], [13, 0.75], [14, 0.745], [15, 0.74], [16, 0.735], [17, 0.73], [18, 0.725], [19, 0.72], [20, 0.715], [21, 0.71], [22, 0.705], [23, 0.7], [24, 0.695], [25, 0.69], [26, 0.685], [27, 0.68], [28, 0.675], [29, 0.67], [30, 0.665], [31, 0.66], [32, 0.655], [33, 0.65], [34, 0.645], [35, 0.64], [36, 0.635], [37, 0.63], [38, 0.625], [39, 0.62], [40, 0.615]], "midDrop2021": [[0, 1], [1, 0.9], [2, 0.8], [3, 0.7], [4, 0.695], [5, 0.69], [6, 0.685], [7, 0.68], [8, 0.675], [9, 0.67], [10, 0.665], [11, 0.66], [12, 0.655], [13, 0.65], [14, 0.645], [15, 0.64], [16, 0.635], [17, 0.63], [18, 0.625], [19, 0.62], [20, 0.565], [21, 0.52], [22, 0.515], [23, 0.51], [24, 0.505], [25, 0.5], [26, 0.495], [27, 0.49], [28, 0.485], [29, 0.48], [30, 0.475], [31, 0.47], [32, 0.465], [33, 0.46], [34, 0.455], [35, 0.45], [36, 0.445], [37, 0.44], [38, 0.435], [39, 0.43], [40, 0.425]], "steady52": [[0, 1], [1, 0.9], [2, 0.8], [3, 0.7], [4, 0.695], [5, 0.69], [6, 0.685], [7, 0.68], [8, 0.675], [9, 0.67], [10, 0.665], [11, 0.66], [12, 0.655], [13, 0.65], [14, 0.645], [15, 0.64], [16, 0.635], [17, 0.63], [18, 0.625], [19, 0.62], [20, 0.615], [21, 0.61], [22, 0.605], [23, 0.6], [24, 0.595], [25, 0.59], [26, 0.585], [27, 0.58], [28, 0.575], [29, 0.57], [30, 0.565], [31, 0.56], [32, 0.555], [33, 0.55], [34, 0.545], [35, 0.54], [36, 0.535], [37, 0.53], [38, 0.525], [39, 0.52], [40, 0.515], [41, 0.51], [42, 0.505], [43, 0.5], [44, 0.495], [45, 0.49], [46, 0.485], [47, 0.48], [48, 0.475], [49, 0.47], [50, 0.465], [51, 0.46], [52, 0.455]]};
const TIKTOK_INSIGHT = {"video_retention_rate_realtime": {"value": {"list": [{"timestamp": 0, "value": 1}, {"timestamp": 1000, "value": 0.82}, {"timestamp": 2400, "value": 0.7}]}, "is_after_7d": false}, "realtime_total_video_views": {"value": {"value": 1234}}, "video_finish_rate_realtime": {"value": {"value": 0.21}}, "video_per_duration_realtime": {"value": {"value": 14.2}}, "video_total_duration_realtime": {"value": {"value": 17522.8}}, "realtime_new_followers": {"value": {"value": 3}}, "video_traffic_source_percent_realtime": {"value": [{"key": "For You", "value": 0.83}, {"key": "Search", "value": 0.05}]}};
const C = (name) => FIX[name].map(([second, r]) => ({ second, retained_fraction: r }));
const LAB_NOW = Date.parse('2026-10-05T12:00:00Z');
const labHoursAgo = (h) => new Date(LAB_NOW - h * 3600000).toISOString();
const labWords = (line, from, step = 0.4) => line.split(' ').map((w, i) => ({ word: ` ${w}`, start: from + i * step, end: from + (i + 1) * step }));
const labClip = (over = {}) => ({ creative_id: 'k-a', batch: '2026-09-21', kind: 'call', editor: 'house', role: 'original', duration: 40, setup_mode: 'SELF_CONTAINED', first_speaker_word_at: 0, lane: 'reach', hook: 'A *hook*', words: [], ...over });
const labTt = (over = {}) => ({ tiktok_id: '7500000000000000001', permalink: 'https://www.tiktok.com/@x/video/7500000000000000001', create_time: labHoursAgo(96), duration_ms: 40000,
  views: 2000, likes: 80, comments: 4, shares: 6, saves: 30, catalog_at: labHoursAgo(1), finish_rate: 0.22, avg_watch_time: 16, retention_curve: C('steady40'), traffic_source: [{ source: 'For You', fraction: 0.8 }], ...over });
const E = (c = {}, t = {}) => evidenceFor({ clip: labClip(c), tt: t === null ? null : labTt(t), now: LAB_NOW });

test('retainedAt reads between points and refuses to invent past the end', () => {
  const c = [{ second: 0, retained_fraction: 1 }, { second: 2, retained_fraction: 0.8 }, { second: 4, retained_fraction: 0.6 }];
  assert.equal(retainedAt(c, 0), 1);
  assert.equal(Number(retainedAt(c, 3).toFixed(3)), 0.7);
  assert.equal(retainedAt(c, 5), null);
  assert.equal(retainedAt([], 3), null);
});

test('downsample keeps the first and last point and stays under the cap', () => {
  const long = Array.from({ length: 121 }, (_, s) => ({ second: s, retained_fraction: 1 - s / 200 }));
  const d = downsample(long, 40);
  assert.ok(d.length <= 41);
  assert.deepEqual(d[0], [0, 100]);
  assert.equal(d[d.length - 1][0], 120);
});

test('the lessons drop finder names a cliff with the words spoken then, and never the opening or the ending', () => {
  const w = [...labWords('so the first thing I always look at', 0), ...labWords('is whether the owner can leave for a month', 18)];
  const drops = findDrops(C('cliff20'), 40, w);
  assert.equal(drops.length, 1);
  assert.ok(drops[0].at >= 17 && drops[0].at <= 20, `at ${drops[0].at}`);
  assert.match(drops[0].line, /owner|whether|leave/);
  assert.deepEqual(findDrops(C('steady40'), 40, []), []);
  assert.deepEqual(findDrops(C('lastSeconds'), 40, []), []);
  assert.equal(wordsBetween(w, 18, 19.5), 'is whether the owner');
});

test('saves per view and the For You share', () => {
  assert.equal(saveRate(1000, 20), 0.02);
  assert.equal(saveRate(0, 0), null);
  assert.equal(saveRate(null, 3), null);
  assert.equal(forYouShare([{ source: 'Follow', fraction: 0.1 }, { source: 'For You', fraction: 0.7 }]), 0.7);
  assert.equal(forYouShare([{ source: 'x1', fraction: 0.7 }]), null);
});

test('thin data is marked, not judged, and the brand can move the thresholds', () => {
  assert.equal(E({}, null).thin, 'not matched to a TikTok post yet');
  assert.equal(E({}, { views: MIN_VIEWS - 1 }).thin, `only ${MIN_VIEWS - 1} views`);
  assert.match(E({}, { create_time: labHoursAgo(20) }).thin, /only 20 hours old/);
  assert.match(E({}, { retention_curve: [] }).thin, /no curve/);
  assert.equal(E().thin, null);
  assert.equal(evidenceFor({ clip: labClip(), tt: labTt({ views: 100 }), now: LAB_NOW, minViews: 50 }).thin, null);
  assert.deepEqual(labConfig({ data: { loops: { clip_loop: { min_views: 80 } } } }), { minViews: 80, minAgeH: 48 });
});

test('evidence carries the rates with their counts, plus Instagram watch time', () => {
  const ev = evidenceFor({ clip: labClip(), tt: labTt(), ig: { views: 900, reach: 700, saved: 5, avg_watch_time_ms: 12000, pulled_on: '2026-10-04' }, now: LAB_NOW });
  assert.equal(ev.tiktok.saveRate, 0.015);
  assert.equal(ev.tiktok.pctWatched, 0.4);
  assert.equal(Number(ev.tiktok.hold3.toFixed(2)), 0.7);
  assert.equal(ev.tiktok.forYou, 0.8);
  assert.equal(ev.ig.pctWatched, 0.3);
});

test('a pair: ahead takes two of the three rates, thin means too early', () => {
  const parent = E({ creative_id: 'k-a' });
  const better = E({ creative_id: 'k-a-r1', role: 'round', parent_id: 'k-a' }, { retention_curve: C('open20'), avg_watch_time: 21 });
  const p = compare(parent, better);
  assert.equal(p.verdict, 'b ahead');
  assert.equal(p.rows.find((r) => r.key === 'hold3').lead, 'b');
  assert.equal(p.rows.find((r) => r.key === 'saveRate').lead, null);
  assert.equal(compare(parent, E({ creative_id: 'k-a-r2' }, { views: 40 })).verdict, 'too early');
  assert.equal(compare(better, parent).verdict, 'a ahead');
  assert.equal(compare(parent, parent).verdict, 'mixed');
});

test('a gap must beat small sample noise before it counts', () => {
  assert.equal(clearGap(0.58, 250, 0.62, 250, 'hold3'), false, '4 points on 250 views each is noise');
  assert.equal(clearGap(0.58, 250, 0.68, 250, 'hold3'), true, '10 points on 250 views each is real');
  assert.equal(clearGap(0.58, 12000, 0.61, 12000, 'hold3'), true);
  assert.equal(clearGap(0.58, 12000, 0.59, 12000, 'hold3'), false, 'under the 2 point floor');
  assert.equal(clearGap(null, 250, 0.6, 250, 'hold3'), false);
  const small = (id, curve, saves) => E({ creative_id: id }, { views: 220, saves, retention_curve: C(curve) });
  const p = compare(small('a', 'open42', 1), small('b', 'open32', 3));
  assert.equal(p.rows.find((r) => r.key === 'saveRate').lead, null, '4 saves in total decides nothing');
});

test('lessons need three clips in each of two groups, carry counts, and ignore thin clips and rounds', () => {
  const mk = (i, setup, curve) => E({ creative_id: `${setup}-${i}`, setup_mode: setup, first_speaker_word_at: setup === 'QUESTION_FIRST' ? 5 : 0 }, { retention_curve: C(curve) });
  assert.equal(lessonsFrom([mk(1, 'SELF_CONTAINED', 'open20'), mk(1, 'QUESTION_FIRST', 'open42')]).sentences.filter((s) => s.dimension === 'opening').length, 0);
  const enough = [1, 2, 3].flatMap((i) => [mk(i, 'SELF_CONTAINED', 'open20'), mk(i, 'QUESTION_FIRST', 'open42')]);
  const s = lessonsFrom(enough).sentences.find((x) => x.dimension === 'opening');
  assert.match(s.text, /open on the speaker held 80%.*\(3 clips\).*open on a question held 58%.*\(3 clips\)/);
  assert.equal(s.thin, true);
  const noise = [E({ creative_id: 'a' }, { views: 10 }), E({ creative_id: 'b', role: 'round', parent_id: 'a' }), E({ creative_id: 'c', role: 'twin', parent_id: 'a', editor: 'descript' })];
  assert.equal(lessonsFrom(noise).measured, 0);
});

test('recut picks: one change each, with the measured reason; a clip that already has a round is skipped', () => {
  const normal = [1, 2, 3, 4].map((i) => E({ creative_id: `ok${i}` }));
  const weak = E({ creative_id: 'weak' }, { retention_curve: C('weakOpen40') });
  const slow = E({ creative_id: 'slow', first_speaker_word_at: 7 }, { retention_curve: C('weakOpen40') });
  const done = E({ creative_id: 'done' }, { retention_curve: C('weakOpen40') });
  const child = E({ creative_id: 'done-r1', role: 'round', parent_id: 'done' });
  const by = Object.fromEntries(candidatesFrom([...normal, weak, slow, done, child]).map((p) => [p.id, p]));
  assert.equal(by.weak.variable, 'new opening');
  assert.equal(by.slow.variable, 'tighter setup');
  assert.match(by.slow.why, /speaker does not talk until 0:07/);
  assert.equal(by.done, undefined);
  assert.equal(by.ok1, undefined);
});

test('the Buffer check refuses to judge under 8 posts a side, then reads plainly', () => {
  const v = (date, views, fy) => ({ create_time: `${date}T16:00:00Z`, views, traffic_source: [{ source: 'For You', fraction: fy }] });
  assert.equal(bufferCheck([v('2026-06-01', 5000, 0.8), v('2026-08-01', 400, 0.3)], '2026-07-01').verdict, 'cannot tell yet');
  const before = Array.from({ length: 9 }, (_, i) => v(`2026-06-${String(i + 1).padStart(2, '0')}`, 5000 + i, 0.8));
  const after = (views, fy) => Array.from({ length: 9 }, (_, i) => v(`2026-08-${String(i + 1).padStart(2, '0')}`, views + i, fy));
  assert.equal(bufferCheck([...before, ...after(400, 0.3)], '2026-07-01').verdict, 'looks held back');
  const fine = bufferCheck([...before, ...after(4800, 0.78)], '2026-07-01');
  assert.equal(fine.verdict, 'no sign of it');
  assert.match(fine.text, /rough check/);
  const old = Array.from({ length: 30 }, () => v('2024-03-10', 90000, 0.9));
  assert.equal(bufferCheck([...old, ...before, ...after(4800, 0.78)], '2026-07-01').before.n, 9, 'only the 90 days before count');
});

test('buildMeta guards the family tree and a round needs its lineage fields', () => {
  assert.throws(() => buildMeta({ batch: 'b', id: 'x-r1', extra: { role: 'recut' } }), /needs parentId/);
  assert.throws(() => buildMeta({ batch: 'b', id: 'x-r1', extra: { role: 'recut', parentId: 'x' } }), /ONE thing/);
  assert.throws(() => buildMeta({ batch: 'b', id: 'x', extra: { editor: 'someone' } }), /house or descript/);
  assert.throws(() => buildMeta({ batch: 'b', id: 'x-r1', extra: { role: 'round', parentId: 'x', variable: 'v' } }), /lineageId, roundN/);
  const meta = buildMeta({ batch: '2026-11-12', id: 'k-a-r1', extra: { role: 'round', parentId: 'k-a', variable: 'cut 0:14 to 0:17', lineageId: 'k-a', roundN: 1, change: 'cut_middle', captions: { tiktok: 't' }, edit: '/x/k-a-r1.edit.json' } });
  const row = registryRow({ batch: '2026-11-12', meta, dir: '/clips/2026-11-12' });
  assert.equal(row.lineage_id, 'k-a');
  assert.equal(row.round_n, 1);
  assert.equal(row.change, 'cut_middle');
  assert.equal(row.render.tool, 'plan');
  assert.equal(row.render.asset, '/clips/2026-11-12/k-a-r1.mp4');
  assert.deepEqual(row.captions, { tiktok: 't' });
});

test('rows from an approved gate: only approved clips, with their captions and the gate they came from', () => {
  const data = { creatives: [
    { id: 'c1', kind: 'clip', assets: ['c1.mp4'], hook: 'H1', caption: 'cap one', duration: 30, windows: [{ start: 1, end: 31 }], sourceId: 'rec1', timeline: 'file' },
    { id: 'c2', kind: 'clip', assets: ['c2.mp4'], caption: 'cap two' },
    { id: 'r1', kind: 'reel', assets: ['r1.mp4'] },
  ] };
  const sel = { approved: [{ id: 'c1' }, { id: 'r1' }], rejected: ['c2'] };
  const results = [{ ok: true, id: 'c1', channel: 'tiktok', post_id: 'p1', when: '2026-11-12T09:00:00-06:00' }, { ok: true, id: 'c2', channel: 'tiktok', post_id: 'p2' }];
  const { clips, posts } = rowsFromGate({ gateDir: '/g', batch: '2026-11-12', data, sel, results });
  assert.deepEqual(clips.map((c) => c.creative_id), ['c1']);
  assert.equal(clips[0].captions.tiktok, 'cap one');
  assert.equal(clips[0].render.asset, '/g/c1.mp4');
  assert.deepEqual(clips[0].gate, { dir: '/g', id: 'c1' });
  assert.deepEqual(posts.map((p) => p.buffer_post_id), ['p1']);
});

test('keep maps: parsing, and clip seconds mapped back to the recording across windows', () => {
  assert.deepEqual(parseKeep('0-12.4, 15-38'), [[0, 12.4], [15, 38]]);
  assert.throws(() => parseKeep('12-3'), /ends before/);
  assert.throws(() => parseKeep('abc'), /bad --keep/);
  assert.throws(() => parseKeep(''), /at least one/);
  assert.deepEqual(keepToSource([{ start: 100, end: 110 }, { start: 200, end: 220 }], [[2, 15]]), [{ start: 102, end: 110 }, { start: 200, end: 205 }]);
  assert.equal(keepToSource([], [[0, 1]]), null);
});

test('the summary carries no word lists or source ids, and stays small', () => {
  const evs = Array.from({ length: 40 }, (_, i) => evidenceFor({ clip: labClip({ creative_id: `k-${i}`, words: labWords('private words said here', 10), source_id: 'PRIVATE-SOURCE-9', hook: `Hook *gold* ${i}` }), tt: labTt({ tiktok_id: `75${i}`, create_time: labHoursAgo(60 + i) }), now: LAB_NOW }));
  const slice = buildSlice({ evidence: evs, pairs: [], lessons: lessonsFrom(evs), candidates: candidatesFrom(evs), runStatus: { lastRun: labHoursAgo(0), result: 'ok' } });
  const s = JSON.stringify(slice);
  assert.equal(slice.clips.length, 30);
  assert.ok(!s.includes('PRIVATE-SOURCE-9'));
  assert.ok(!s.includes('"words"'));
  assert.ok(!s.includes('*'), 'hook stars are stripped');
  assert.equal(slice.clips[0].id, 'k-0', 'newest first');
});

test('titles, median and own outliers', () => {
  assert.equal(cleanTitle('It said it read all 300 calls. *It read 10.*'), 'It said it read all 300 calls. It read 10.');
  assert.equal(cleanTitle('(framed card topic: Why roll ups fail)'), 'Why roll ups fail');
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([null, undefined]), null);
  const ev = [100, 120, 90, 110, 1000].map((v, i) => ({ id: `c${i}`, hook: `h${i}`, tiktok: { views: v } }));
  assert.equal(ownOutliers(ev, 5)[0].id, 'c4');
  assert.equal(ownOutliers(ev.slice(0, 4), 5).length, 0);
});

test('the read schedule: daily to day 3, every 3 to 14, weekly to 30, then frozen; due rows oldest first', () => {
  assert.deepEqual(tier(3), { days: 1, freeze: false });
  assert.deepEqual(tier(9), { days: 3, freeze: false });
  assert.deepEqual(tier(20), { days: 7, freeze: false });
  assert.equal(tier(31).freeze, true);
  const rows = [{ tiktok_id: 'a', refresh_state: 'active', next_refresh_at: labHoursAgo(1) }, { tiktok_id: 'b', refresh_state: 'active', next_refresh_at: labHoursAgo(5) },
    { tiktok_id: 'c', refresh_state: 'frozen', next_refresh_at: labHoursAgo(9) }, { tiktok_id: 'd', refresh_state: 'active', next_refresh_at: labHoursAgo(-5) }];
  assert.deepEqual(dueRows(rows, LAB_NOW).map((r) => r.tiktok_id), ['b', 'a']);
});

test('TikTok Studio answers parse into our shapes (fixture)', () => {
  const insight = TIKTOK_INSIGHT;
  assert.deepEqual(parseRetention(insight), [{ second: 0, retained_fraction: 1 }, { second: 1, retained_fraction: 0.82 }, { second: 2, retained_fraction: 0.7 }]);
  const s = summarize(insight);
  assert.equal(s.insight_views, 1234);
  assert.equal(s.finish_rate, 0.21);
  assert.deepEqual(s.traffic_source[0], { source: 'For You', fraction: 0.83 });
  assert.equal(summarize({}).insight_views, null);
  const row = catalogRow({ item_id: '751', desc: 'cap', duration: 41000, create_time: '1790000000', play_count: '900', favorite_count: 7 }, 'brandhandle');
  assert.equal(row.saves, 7);
  assert.equal(row.views, 900);
  assert.equal(row.permalink, 'https://www.tiktok.com/@brandhandle/video/751');
});

test('matching: caption opening plus time, then a lone video near the slot; never a guess between two', () => {
  const ig = 'It will tell you it did it.\n\nComment WORD and I will send it.';
  const tk = 'It will tell you it did it.\n\nThe newest episode is on the site';
  assert.equal(captionHead(ig), captionHead(tk));
  const reg = { creative_id: 'k-x', caption: ig, scheduled_at: '2026-09-25T16:00:00Z' };
  const mine = { tiktok_id: '1', caption: tk, create_time: '2026-09-25T16:01:10Z' };
  const twin = { tiktok_id: '2', caption: tk, create_time: '2026-09-27T16:00:30Z' };
  const other = { tiktok_id: '3', caption: 'Something else entirely about wine', create_time: '2026-09-25T20:00:00Z' };
  assert.deepEqual(pickMatch(reg, [twin, other, mine]), { video: mine, method: 'caption_time' });
  assert.equal(pickMatch({ ...reg, caption: 'A caption typed by hand' }, [{ ...mine, caption: 'new words here now' }, other]).method, 'time_only');
  assert.equal(pickMatch({ ...reg, scheduled_at: '2026-09-20T16:00:00Z' }, [mine, twin, other]).video, null);
  assert.equal(pickMatch(reg, [mine, { ...mine, tiktok_id: '9', create_time: '2026-09-25T16:20:00Z' }]).video, null);
  assert.equal(tiktokIdFrom('https://www.tiktok.com/@someone/video/7512345678901234567'), '7512345678901234567');
  assert.equal(tiktokIdFrom('k-x'), null);
});

test('the second (lab) account needs both its handle and its channel; health reads the share under 10 views', () => {
  assert.equal(labAccount({ slug: 'x', data: { loops: { clip_loop: { lab_handle: '@lab' } } } }), null, 'no Buffer channel named');
  assert.equal(onLab('https://www.tiktok.com/@lab/video/1', 'lab'), true);
  assert.equal(onLab('https://www.tiktok.com/@main/video/1', 'lab'), false);
  const rows = [5, 8, 300, 400, 500].map((views, i) => ({ views, create_time: labHoursAgo(72 + i) }));
  const h = health(rows, { now: LAB_NOW });
  assert.equal(h.n, 5);
  assert.equal(h.under10, 0.4);
  assert.equal(h.p90, 500);
});

test('the reader without a brand or a login stops cleanly and never opens a browser', () => {
  const help = runNode('modules/loops/tiktok-metrics.mjs', ['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /login/);
  assert.equal(runNode('modules/loops/tiktok-metrics.mjs', ['status']).status, 2, 'no --client');
  const home = tmp('sm-home-');
  fs.mkdirSync(path.join(home, 'projects', 'demo'), { recursive: true });
  fs.writeFileSync(path.join(home, 'projects', 'demo', 'brand.yaml'), 'name: Sam Example\nslug: demo\n');
  const r = runNode('modules/loops/tiktok-metrics.mjs', ['catalog', '--client', 'demo'], { PUBLICIST_HOME: home });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /tiktok_handle is not set/);
});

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

test('the slot picker: first slot, an hour ahead, 48 h after the last post, never the original\'s day, the daily cap, the day off', () => {
  const now = LA.clockMs('2026-11-12', 10, 0);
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

test('approvalState reads a gate without throwing', async () => {
  const { verifyStamp } = await import('../../publish/approval.mjs');
  const item = { id: 'k-a-r1', kind: 'recut', caption: 'c', duration: 30, assets: ['k-a-r1.mp4'] };
  assert.equal(approvalState(null, verifyStamp).state, 'none');
  assert.equal(approvalState({ dir: await makeGate({ items: [item], stamped: null }), id: 'k-a-r1' }, verifyStamp).state, 'waiting');
  assert.equal(approvalState({ dir: await makeGate({ items: [item], approve: ['k-a-r1'] }), id: 'k-a-r1' }, verifyStamp).state, 'approved');
  assert.equal(approvalState({ dir: await makeGate({ items: [item], reject: ['k-a-r1'] }), id: 'k-a-r1' }, verifyStamp).state, 'rejected');
  assert.equal(approvalState({ dir: await makeGate({ items: [item], approve: ['k-a-r1'], stamped: 'forged' }), id: 'k-a-r1' }, verifyStamp).state, 'problem');
});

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
  const env = { PUBLICIST_HOME: home, PUBLICIST_CACHE_DIR: cache, PUBLICIST_NOTIFY_CMD: 'true' };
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

const TZ = 'America/Chicago';
const CLK = makeClock(TZ);

test('a patch merges objects and replaces values, and never touches the original', () => {
  const plan = { look: 'full', captions: { size: 72, perGroup: 3 }, words: [1, 2] };
  assert.deepEqual(applyPatch(plan, { captions: { size: 92 } }), { look: 'full', captions: { size: 92, perGroup: 3 }, words: [1, 2] });
  assert.deepEqual(applyPatch(plan, {}), plan);
  assert.equal(plan.captions.size, 72);
});

test('only approved clips are used, newest first, never twice in one test', () => {
  const r = (id, mainAt, o = {}) => ({ id, mainAt, gateDir: '/g', file: `/g/${id}.mp4`, caption: 'c', ...o });
  const roots = [r('z', '2026-11-17'), r('a', '2026-11-23'), r('nogate', '2026-11-24', { gateDir: null }), r('nocap', '2026-11-25', { caption: '' }), r('u', '2026-12-08')];
  assert.deepEqual(eligibleRoots(roots, [{ test: 't', root: 'u' }], 't').map(x => x.id), ['a', 'z']);
  assert.deepEqual(eligibleRoots(roots, [{ test: 'other', root: 'u' }], 't').map(x => x.id), ['u', 'a', 'z']);
});

test('booking: the brand\'s times on its posting days, one post a slot, the halves of a pair 48 hours apart', () => {
  const now = CLK.clockMs('2026-12-07', 6, 0);
  const want = Array.from({ length: 12 }, (_, i) => ({ pairId: `p${i}`, side: 'a' }));
  const first = bookSlots({ now, want, days: 3, tz: TZ });
  assert.equal(first.length, 12);
  assert.equal(new Set(first.map(x => x.at)).size, 12);
  const perDay = {}; for (const x of first) { const d = CLK.parts(x.at).ymd; perDay[d] = (perDay[d] || 0) + 1; }
  assert.ok(Object.values(perDay).every(n => n <= LAB_DEFAULTS.times.length));
  assert.ok(first.every(x => CLK.weekday(CLK.parts(x.at).ymd) !== 0), 'never a Sunday by default');
  assert.ok(first.every(x => LAB_DEFAULTS.times.includes(`${String(CLK.parts(x.at).h).padStart(2, '0')}:00`)));
  const second = bookSlots({ now, want: first.map(x => ({ pairId: x.pairId, side: 'b' })), taken: first.map(x => x.at), lastByPair: Object.fromEntries(first.map(x => [x.pairId, x.at])), days: 6, tz: TZ });
  for (const s of second) assert.ok(Math.abs(s.at - first.find(x => x.pairId === s.pairId).at) >= 48 * 3600000);
  assert.ok(second.every(s => !first.some(f => f.at === s.at)));
  const late = CLK.clockMs('2026-12-07', 10, 30), one = CLK.clockMs('2026-12-07', 13, 0);
  const got = bookSlots({ now: late, want: [{ pairId: 'x' }], taken: [one], days: 0, tz: TZ });
  assert.equal(got.length, 1); assert.notEqual(got[0].at, CLK.clockMs('2026-12-07', 11, 0)); assert.notEqual(got[0].at, one);
  const sat = bookSlots({ now, want: [{ pairId: 'q' }], days: 6, tz: TZ, times: ['08:30'], weekdays: [6] });
  assert.equal(CLK.weekday(CLK.parts(sat[0].at).ymd), 6); assert.equal(CLK.parts(sat[0].at).mi, 30);
});

test('A/B: the order alternates and a test is decided at 9 of 12, or called even when 9 is out of reach', () => {
  assert.deepEqual([0, 1, 2, 3].map(orderFor), ['ab', 'ba', 'ab', 'ba']);
  const r = (b, a, tie = 0, early = 0) => [...Array(b).fill('b'), ...Array(a).fill('a'), ...Array(tie).fill('tie'), ...Array(early).fill('early')];
  assert.equal(decide(r(9, 1)).state, 'b wins');
  assert.equal(decide(r(1, 9)).state, 'a wins');
  assert.equal(decide(r(5, 2, 0, 3)).state, 'running');
  assert.equal(decide(r(6, 6)).state, 'no clear difference');
  assert.equal(decide(r(4, 4)).state, 'no clear difference');
  assert.equal(decide(r(3, 4)).state, 'running');
  assert.equal(decide([]).judged, 0);
});

test('judging two posts: thin data waits, a gap must beat the noise, ahead means two of three', () => {
  const p = (views, hold3, pctWatched, saves, ageH = 72) => ({ views, ageH, hold3, pctWatched, saves, saveRate: saves / views });
  assert.equal(compareCuts(p(100, 0.7, 0.5, 5), p(900, 0.5, 0.3, 5)).verdict, 'too early');
  assert.equal(compareCuts(p(900, 0.7, 0.5, 5, 10), p(900, 0.5, 0.3, 5)).verdict, 'too early');
  assert.equal(pairResult(compareCuts(p(2000, 0.70, 0.50, 40), p(2000, 0.55, 0.38, 10))), 'a');
  assert.equal(pairResult(compareCuts(p(2000, 0.55, 0.38, 10), p(2000, 0.70, 0.50, 40))), 'b');
  assert.equal(pairResult(compareCuts(p(250, 0.60, 0.40, 2), p(250, 0.64, 0.43, 2))), 'tie', 'four points on 250 views is noise');
  assert.equal(pairResult({ verdict: 'too early' }), 'early');
});

test('every format at once: equal turns, never a clip and format twice, looks respected', () => {
  const roots = [{ id: 'f1', look: 'full' }, { id: 'f2', look: 'full' }, { id: 'b1', look: 'bars' }];
  const arms = [{ id: 'house' }, { id: 'cuts' }, { id: 'box', looks: ['full'] }];
  const n = pickNext({ roots, arms, posts: [], want: 20 });
  assert.equal(n.length, 8);
  assert.equal(new Set(n.map(x => `${x.root}|${x.arm}`)).size, 8);
  assert.ok(!n.some(x => x.root === 'b1' && x.arm === 'box'));
  assert.deepEqual(n.slice(0, 3).map(x => x.arm).sort(), ['box', 'cuts', 'house'], 'one of each before any second');
  assert.notEqual(pickNext({ roots, arms, posts: [{ root: 'f1', arm: 'house' }, { root: 'f2', arm: 'house' }], want: 1 })[0].arm, 'house');
  assert.deepEqual(pickNext({ roots, arms, posts: [], want: 5 }), pickNext({ roots, arms, posts: [], want: 5 }), 'the same input gives the same assignment');
  assert.equal(postSlug('k-price', 'caption-big'), 'k-price-fcaptionbig');
});

test('a format is scored against the same clip in its other formats, and only a standout counts', () => {
  const rows = [];
  for (const root of ['a', 'b', 'c', 'd', 'e']) {
    const base = root === 'a' ? 0.9 : 0.4;
    rows.push({ root, arm: 'house', hold3: base, pctWatched: base, saveRate: 0.01 });
    rows.push({ root, arm: 'white', hold3: base * 1.2, pctWatched: base * 1.2, saveRate: 0.012 });
    rows.push({ root, arm: 'dud', hold3: base * 0.8, pctWatched: base * 0.8, saveRate: 0.008 });
  }
  const r = rankArms(rows);
  assert.deepEqual(r.map(x => x.arm), ['white', 'house', 'dud']);
  assert.ok(r[0].lift > 0.15 && r[2].lift < -0.15 && Math.abs(r[1].lift) < 0.01);
  assert.equal(rankArms(rows.slice(0, 6))[0].ranked, false, 'two clips are not enough yet');
  assert.equal(standout(r), true);
  const s = (a, b) => [{ arm: 'a', lift: a, ranked: true }, { arm: 'b', lift: b, ranked: true }];
  assert.equal(standout(s(0.22, 0.16)), false); assert.equal(standout(s(0.08, -0.05)), false);
});

test('an Instagram trial for a format takes its own times, and a variant passes review before it may post', () => {
  const now = CLK.clockMs('2026-12-07', 6, 0);
  const t = trialSlot({ fromMs: CLK.clockMs('2026-12-07', 11, 0), now, tz: TZ });
  assert.equal(CLK.parts(t).h, 15);
  assert.equal(trialSlot({ fromMs: CLK.clockMs('2026-12-07', 11, 0), now, tz: TZ, taken: [t] }), CLK.clockMs('2026-12-07', 21, 0));
  assert.equal(variantStage({}, { asShipped: true }), 'post');
  assert.equal(variantStage({}, { patch: {} }), 'make');
  assert.equal(variantStage({ mp4: '/v.mp4' }, { patch: {} }), 'review');
  assert.equal(variantStage({ mp4: '/v.mp4', review: { gateDir: '/g', id: 'x' } }, { patch: {} }), 'post');
});

function labHome() {
  const home = tmp('sm-lab-home-');
  const proj = path.join(home, 'projects', 'acme'); fs.mkdirSync(proj, { recursive: true });
  const y = YAML.parse(fs.readFileSync(path.join(ROOT, 'projects', 'example', 'brand.yaml'), 'utf8'));
  y.slug = 'acme'; y.modules = { ...(y.modules || {}), formats: true }; y.loops = { ...(y.loops || {}), formats: { ...((y.loops || {}).formats || {}), channel: 'tiktok' } };
  fs.writeFileSync(path.join(proj, 'brand.yaml'), YAML.stringify(y));
  const cache = path.join(home, 'cache');
  return { home, cache, env: { PUBLICIST_HOME: home, PUBLICIST_CACHE_DIR: cache, PUBLICIST_NOTIFY_CMD: 'true' } };
}
const lab = (b, args) => runNode('modules/loops/format-lab.mjs', [...args, '--client', 'acme'], b.env);
const state = b => JSON.parse(fs.readFileSync(path.join(b.cache, 'acme', 'state', 'format-lab.json'), 'utf8'));

test('dry run: offline, no keys, the approved clip as shipped is booked on paper', async () => {
  const b = labHome();
  const g = await makeGate({ items: [{ id: 'c1', kind: 'clip', assets: ['c1.mp4'] }], approve: ['c1'] });
  const f = path.join(b.home, 'roots.json'); fs.writeFileSync(f, JSON.stringify([{ id: 'c1', gateDir: g, file: path.join(g, 'c1.mp4'), caption: 'Price it like you mean it.' }, { id: 'nogate', file: '/x.mp4', caption: 'x' }]));
  const reg = lab(b, ['register', f]);
  assert.equal(reg.status, 0, reg.stderr); assert.match(reg.stdout, /nogate: needs id, gateDir and file/); assert.match(reg.stdout, /1 clip\(s\) added/);
  const t = lab(b, ['tick', '--dry-run']);
  assert.equal(t.status, 0, t.stdout + t.stderr);
  assert.match(t.stdout, /\[dry-run\] would post c1-fhouse \(House look, as shipped\) at \d{4}-\d\d-\d\dT(11|13|15|17|19):00/);
  assert.match(lab(b, ['plan']).stdout, /would post c1-fhouse/);
  assert.match(lab(b, ['status']).stdout, /format test is ON .*arms mode, channel tiktok/);
  assert.match(runNode('modules/loops/format-lab.mjs', ['--help']).stdout, /usage/);
});

test('a variant never posts until its exact file is approved on the review page', async () => {
  const b = labHome();
  const g = await makeGate({ items: [{ id: 'c1', kind: 'clip', assets: ['c1.mp4'] }], approve: ['c1'] });
  const f = path.join(b.home, 'roots.json'); fs.writeFileSync(f, JSON.stringify([{ id: 'c1', gateDir: g, file: path.join(g, 'c1.mp4'), caption: 'Price it like you mean it.', duration: 20 }]));
  lab(b, ['register', f]);
  assert.equal(lab(b, ['enable', 'caption-big']).status, 0);
  const t1 = lab(b, ['tick']);
  assert.match(t1.stdout, /waiting on someone to make them/, 'no renderer here: the variant waits for a maker');
  assert.match(t1.stdout, /nothing booked: the tiktok queue cannot be read/, 'the approved house clip got past review, then Buffer stops it');
  const v = path.join(b.home, 'variant.mp4'); fs.writeFileSync(v, 'a big caption cut');
  const slug = 'c1-fcaptionbig';
  assert.equal(lab(b, ['made', slug, v]).status, 0);
  const t2 = lab(b, ['tick']);
  assert.match(t2.stdout, /1 variant\(s\) wait for review/);
  const gate = state(b).posts.find(p => p.slug === slug).review.gateDir;
  const data = JSON.parse(fs.readFileSync(path.join(gate, 'data.json'), 'utf8'));
  assert.equal(data.creatives[0].kind, 'recut'); assert.equal(data.creatives[0].id, slug);
  assert.ok(fs.existsSync(path.join(gate, 'index.html')), 'the review page is in the folder');
  assert.doesNotMatch(lab(b, ['tick']).stdout, new RegExp(`REFUSED ${slug}`), 'not submitted yet: it just waits');

  fs.writeFileSync(path.join(gate, 'selections.json'), JSON.stringify({ mode: 'creative', approved: [{ id: slug }], rejected: [], fixes: [], _submitted: { via: 'review-server', at: new Date().toISOString() } }));
  assert.match(lab(b, ['tick']).stdout, new RegExp(`REFUSED ${slug}: the stamp on selections\\.json does not match`));
  const { makeStamp } = await import('../../publish/approval.mjs');
  fs.writeFileSync(path.join(gate, 'selections.json'), JSON.stringify(makeStamp(gate, { mode: 'creative', approved: [{ id: slug }], rejected: [], fixes: [] })));
  fs.appendFileSync(v, ' edited later');
  assert.match(lab(b, ['tick']).stdout, new RegExp(`REFUSED ${slug}: variant\\.mp4 is not a file the reviewer approved`));
  fs.writeFileSync(path.join(gate, 'selections.json'), JSON.stringify(makeStamp(gate, { mode: 'creative', approved: [], rejected: [slug], fixes: [] })));
  lab(b, ['tick']);
  assert.equal(state(b).posts.find(p => p.slug === slug).failed, 'rejected at review');
  assert.ok(state(b).posts.every(p => !p.postedAt), 'nothing was booked');
});

const at = (ymd, h, mi = 0) => CLK.clockMs(ymd, h, mi);
const iso = (ymd, h) => CLK.iso(at(ymd, h));
const H = 3600000, D = 86400000;
const cfg = { tz: TZ, skip: ['sunday'], times: ['12:00', '18:00'], firstExtra: ['15:00', '21:00'], zoomAfter: 7, hookAfter: 14, stepGap: 6 };
const trialClip = (mainYmd, extra = {}) => ({ mainAt: iso(mainYmd, 9), hookAltFile: '/x/alt.mp4', steps: {}, skipped: {}, ...extra });
const IG_MEDIA = {"data": [{"id": "m-main-a", "permalink": "https://www.instagram.com/reel/AAAmain/"}, {"id": "m-first-a", "permalink": "https://www.instagram.com/reel/AAAfirst/"}, {"id": "m-zoom-a", "permalink": "https://www.instagram.com/reels/AAAzoom/?utm_source=x"}, {"id": "m-other", "permalink": "https://www.instagram.com/p/OTHER/"}]};
const IG_INSIGHTS = {"data": [{"name": "views", "period": "lifetime", "values": [{"value": 4210}]}, {"name": "reach", "period": "lifetime", "values": [{"value": 3900}]}, {"name": "likes", "period": "lifetime", "values": [{"value": 120}]}, {"name": "comments", "period": "lifetime", "values": [{"value": 8}]}, {"name": "saved", "period": "lifetime", "values": [{"value": 31}]}, {"name": "shares", "period": "lifetime", "total_value": {"value": 12}}]};

test('the first trial goes out the day before the main post, never on a skip day and never after it', () => {
  const now = at('2026-12-02', 22);
  const clips = { a: trialClip('2026-12-04'), mon: trialClip('2026-12-07'), sent: trialClip('2026-11-27'), tomorrow: trialClip('2026-12-03') };
  const { assign, skip } = planLadder(clips, cfg, now);
  const f = id => assign.find(x => x.id === id && x.step === 'first');
  assert.equal(f('a').at, at('2026-12-03', 12), 'the day before, at noon');
  assert.equal(CLK.parts(f('mon').at).ymd, '2026-12-05', 'a Monday post: Saturday, never Sunday');
  assert.equal(f('sent'), undefined); assert.match(skip.find(s => s.id === 'sent' && s.step === 'first').why, /already on the main feed/);
  assert.equal(f('tomorrow'), undefined, 'approved too late: nothing is 10 hours ahead of it');
  assert.match(skip.find(s => s.id === 'tomorrow' && s.step === 'first').why, /no trial slot/);
  for (const x of assign.filter(y => y.step === 'first')) assert.ok(Date.parse(clips[x.id].mainAt) - x.at >= FIRST_BEFORE_MAIN_H * H);
});

test('a late first trial uses the extra times when the usual two are taken', () => {
  const now = at('2026-12-03', 8);
  const clips = { x: trialClip('2026-11-26', { steps: { zoom: { at: iso('2026-12-03', 12) } } }), y: trialClip('2026-11-26', { steps: { zoom: { at: iso('2026-12-03', 18) } } }), a: trialClip('2026-12-04') };
  const { assign } = planLadder(clips, cfg, now);
  assert.equal(assign.find(x => x.id === 'a' && x.step === 'first').at, at('2026-12-03', 15));
});

test('zoom a week after the main post, hook a week later and never under the gap after the zoom, two a day at most', () => {
  const now = at('2026-12-02', 22);
  const clips = {};
  for (let i = 0; i < 6; i++) clips[`old${i}`] = trialClip(`2026-11-${10 + i}`, { skipped: { first: 'old' } });
  clips.fresh = trialClip('2026-12-01', { skipped: { first: 'old' } });
  const { assign } = planLadder(clips, cfg, now);
  const perDay = {};
  for (const a of assign) {
    assert.ok(a.at >= now + LEAD_MIN * 60000);
    const p = CLK.parts(a.at);
    assert.notEqual(CLK.weekday(p.ymd), 0, 'never a Sunday');
    assert.ok([12, 18].includes(p.h), 'only the usual times');
    perDay[p.ymd] = (perDay[p.ymd] || 0) + 1; assert.ok(perDay[p.ymd] <= 2, 'two trials a day');
    assert.notEqual(p.ymd, CLK.parts(Date.parse(clips[a.id].mainAt)).ymd, 'never on the main post\'s day');
  }
  assert.equal(new Set(assign.map(a => Math.round(a.at / 60000))).size, assign.length, 'one trial per slot');
  for (const id of Object.keys(clips)) {
    const z = assign.find(a => a.id === id && a.step === 'zoom'), h = assign.find(a => a.id === id && a.step === 'hook');
    assert.ok(z && h, `${id} gets both`);
    assert.ok(h.at - z.at >= TRIAL_DEFAULTS.stepGap * D, `${id}: the hook trial waits after the zoom`);
  }
  assert.equal(CLK.parts(assign.find(a => a.id === 'fresh' && a.step === 'zoom').at).ymd, '2026-12-08');
  assert.equal(CLK.parts(assign.find(a => a.id === 'fresh' && a.step === 'hook').at).ymd, '2026-12-15');
});

test('booked and skipped steps are never planned again; a skipped zoom does not block the hook; no second version, no hook', () => {
  const now = at('2026-12-02', 22);
  const base = { steps: { zoom: { at: iso('2026-11-27', 12) } }, skipped: { first: 'old' } };
  assert.deepEqual(planLadder({ a: trialClip('2026-11-20', base) }, cfg, now).assign.map(a => a.step), ['hook']);
  assert.equal(planLadder({ a: trialClip('2026-11-20', { ...base, skipped: { first: 'x', hook: 'x' } }) }, cfg, now).assign.length, 0);
  assert.deepEqual(planLadder({ a: trialClip('2026-11-20', { skipped: { first: 'x', zoom: 'x' } }) }, cfg, now).assign.map(a => a.step), ['hook']);
  const noAlt = planLadder({ a: trialClip('2026-11-20', { hookAltFile: null, skipped: { first: 'x' } }) }, cfg, now);
  assert.match(noAlt.skip.find(s => s.step === 'hook').why, /no second hook version/);
  assert.deepEqual(planLadder({ a: trialClip('2026-11-20') }, cfg, now), planLadder({ a: trialClip('2026-11-20') }, cfg, now), 'the same state gives the same plan');
});

test('the zoom keeps the frame size; the hook trial tests one thing, fixed per clip', () => {
  assert.equal(zoomFilter(1080, 1920), 'scale=1134:2016:flags=lanczos,crop=1080:1920');
  const ids = Array.from({ length: 40 }, (_, i) => `clip-${i}`);
  assert.deepEqual([...new Set(ids.map(id => hookTrialVariable({ hookAlt: 'x' }, id)))].sort(), ['none', 'words']);
  assert.deepEqual([...new Set(ids.map(id => hookTrialVariable({}, id)))].sort(), ['look', 'none']);
  assert.equal(hookTrialVariable({}, 'k-1'), hookTrialVariable({}, 'k-1'));
});

test('the approval check: the first and hook trials check their own file, the zoom checks its approved original', () => {
  const c = { id: 'c1', gateDir: '/g', file: '/g/c1.mp4', hookAltFile: '/g/c1-alt.mp4' };
  assert.deepEqual(approvalFor(c, 'first', null), { gateDir: '/g', id: 'c1', file: '/g/c1.mp4' });
  assert.deepEqual(approvalFor(c, 'zoom', '/cache/z.mp4'), { gateDir: '/g', id: 'c1', file: '/cache/z.mp4', source: '/g/c1.mp4' });
  assert.deepEqual(approvalFor(c, 'hook', null), { gateDir: '/g', id: 'c1', file: '/g/c1-alt.mp4' });
});

test('main posts: followed by id through a reschedule, matched by caption otherwise, never a trial or a picture', () => {
  const clips = { a: { caption: 'A price is a promise.\n\nComment PRICING', mainAt: iso('2026-12-04', 9) }, b: { caption: 'Hire slow.', mainPostId: 'mb', mainAt: iso('2026-12-04', 9) }, c: { caption: 'Never posted' } };
  const posts = [
    { id: 't1', status: 'scheduled', dueAt: iso('2026-12-03', 12), text: clips.a.caption, type: 'reel' },
    { id: 'ma', status: 'scheduled', dueAt: iso('2026-12-05', 9), text: clips.a.caption, type: 'reel' },
    { id: 'ma2', status: 'scheduled', dueAt: iso('2027-03-05', 9), text: clips.a.caption, type: 'reel' },
    { id: 'mb', status: 'scheduled', dueAt: iso('2026-12-09', 9), text: 'edited caption', type: 'reel' },
    { id: 'pc', status: 'sent', dueAt: iso('2026-12-01', 9), text: 'Never posted', type: 'post' },
  ];
  const m = matchMains(clips, posts, new Set(['t1']));
  assert.equal(m.a.postId, 'ma'); assert.equal(Date.parse(m.a.mainAt), at('2026-12-05', 9));
  assert.equal(m.b.postId, 'mb'); assert.equal(Date.parse(m.b.mainAt), at('2026-12-09', 9), 'a rescheduled main post moves its ladder');
  assert.equal(m.c, undefined, 'a picture is not a reel');
  assert.equal(normCaption('  Hello,   WORLD! '), 'hello world');
});

test('numbers come back: links matched to the account\'s media, insights read, the change report and the refeed picks', () => {
  const media = IG_MEDIA.data;
  const clips = { a: { id: 'a', mainUrl: 'https://www.instagram.com/reel/AAAmain/', steps: { first: { url: 'https://www.instagram.com/reel/AAAfirst/' }, zoom: { url: 'https://www.instagram.com/reel/AAAzoom/' }, hook: { url: null } } } };
  assert.equal(shortcode('https://www.instagram.com/reels/AAAzoom/?utm_source=x'), 'AAAzoom');
  assert.deepEqual(matchMedia(clips, media), [['a', 'main', 'm-main-a'], ['a', 'first', 'm-first-a'], ['a', 'zoom', 'm-zoom-a']]);
  const n = insightNumbers(IG_INSIGHTS);
  assert.deepEqual(n, { views: 4210, reach: 3900, likes: 120, comments: 8, saves: 31, shares: 12 });

  const st = {
    a: { steps: { first: {}, zoom: { changed: 'zoom' }, hook: { changed: 'none' } } },
    b: { steps: { first: {}, hook: { changed: 'none' } } },
    c: { steps: { first: {}, hook: { changed: 'words' } } },
    d: { steps: { first: {}, zoom: {} } },
  };
  const results = { a: { first: { views: 100 }, hook: { views: 150 }, zoom: { views: 90 } }, b: { first: { views: 200 }, hook: { views: 260 } }, c: { first: { views: 50 }, hook: { views: 40 } }, d: { first: { views: 10 } } };
  const rows = variableReport(st, results);
  assert.equal(rows[0].variable, 'none'); assert.equal(rows[0].clips, 2); assert.equal(rows[0].median, 1.4);
  assert.equal(rows.find(r => r.variable === 'zoom').median, 0.9);
  assert.equal(rows.find(r => r.variable === 'zoom').clips, 1);

  const now = at('2027-03-10', 9);
  const ladder = { old1: { id: 'o1', mainAt: iso('2026-11-20', 9) }, old2: { id: 'o2', mainAt: iso('2026-11-23', 9) }, young: { id: 'y', mainAt: iso('2027-01-20', 9) }, done: { id: 'd', mainAt: iso('2026-11-19', 9) } };
  const res = { old1: { main: { views: 900 }, zoom: { views: 4000 } }, old2: { main: { views: 9000 } }, done: { main: { views: 99999 } } };
  assert.deepEqual(refeedPicks({ now, clips: ladder, results: res, offered: ['done'], n: 5 }).map(p => p.key), ['old2', 'old1']);
});

function brandHome() {
  const home = tmp('sm-trials-home-');
  const proj = path.join(home, 'projects', 'acme'); fs.mkdirSync(proj, { recursive: true });
  const y = YAML.parse(fs.readFileSync(path.join(ROOT, 'projects', 'example', 'brand.yaml'), 'utf8'));
  y.slug = 'acme'; y.modules = { ...(y.modules || {}), trials: true };
  fs.writeFileSync(path.join(proj, 'brand.yaml'), YAML.stringify(y));
  return { home, env: { PUBLICIST_HOME: home, PUBLICIST_CACHE_DIR: path.join(home, 'cache'), PUBLICIST_NOTIFY_CMD: 'true' } };
}
function mainDay() {
  let d = CLK.ymdShift(CLK.ymd(), 2);
  if (CLK.weekday(CLK.ymdShift(d, -1)) === 0) d = CLK.ymdShift(d, 1);
  return d;
}
const register = (b, rows) => { const f = path.join(b.home, `reg-${Math.random()}.json`); fs.writeFileSync(f, JSON.stringify(rows)); return runNode('modules/loops/trial-ladder.mjs', ['register', f, '--client', 'acme'], b.env); };

test('tick refuses a clip whose stamp is forged, that was not approved, or whose file changed, before anything is sent', async () => {
  const b = brandHome();
  const main = CLK.iso(at(mainDay(), 9));
  const item = id => ({ id, kind: 'clip', assets: [`${id}.mp4`] });
  const forged = await makeGate({ items: [item('f1')], approve: ['f1'], stamped: 'forged' });
  const rejected = await makeGate({ items: [item('r1'), item('ok')], approve: ['ok'], reject: ['r1'] });
  const changed = await makeGate({ items: [item('x1')], approve: ['x1'] });
  fs.appendFileSync(path.join(changed, 'x1.mp4'), 'edited after the review');
  const good = await makeGate({ items: [item('g1')], approve: ['g1'] });
  const row = (gateDir, id, extra = {}) => ({ id, gateDir, mainAt: main, file: path.join(gateDir, `${id}.mp4`), caption: `Caption ${id}`, ...extra });
  const r = register(b, [row(forged, 'f1'), row(rejected, 'r1'), row(changed, 'x1'), row(good, 'g1'), { id: 'n1', mainAt: main, file: path.join(good, 'g1.mp4'), caption: 'no gate' }]);
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /n1: registered without its review gate/);

  const t = runNode('modules/loops/trial-ladder.mjs', ['tick', '--client', 'acme'], b.env);
  assert.equal(t.status, 1);
  assert.match(t.stdout, /REFUSED f1 first: the stamp on selections\.json does not match/);
  assert.match(t.stdout, /REFUSED r1 first: "r1" was not approved on the review page \(it was rejected\)/);
  assert.match(t.stdout, /REFUSED x1 first: x1\.mp4 is not a file the reviewer approved/);
  assert.doesNotMatch(t.stdout, /REFUSED g1/, 'the approved clip passes the check');
  assert.match(t.stdout, /FAILED g1 first: .*(env variable|BUFFER)/, 'and then reaches Buffer, which has no key here');
  assert.doesNotMatch(t.stdout, /n1 first/, 'a clip with no gate is never tried');
  const st = JSON.parse(fs.readFileSync(path.join(b.home, 'cache', 'acme', 'trials', 'state.json'), 'utf8'));
  const n1 = Object.values(st.clips).find(c => c.id === 'n1');
  assert.match(n1.skipped.first, /without its review gate/);
  assert.ok(Object.values(st.clips).every(c => !Object.keys(c.steps).length), 'nothing was booked');
});

test('tick --dry-run works offline with no keys, and needs no approval because it sends nothing', async () => {
  const b = brandHome();
  const gate = await makeGate({ items: [{ id: 'd1', kind: 'clip', assets: ['d1.mp4'] }], approve: [], stamped: null });
  register(b, [{ id: 'd1', gateDir: gate, mainAt: CLK.iso(at(mainDay(), 9)), file: path.join(gate, 'd1.mp4'), caption: 'Caption d1' }]);
  const t = runNode('modules/loops/trial-ladder.mjs', ['tick', '--client', 'acme', '--dry-run'], b.env);
  assert.equal(t.status, 0, t.stdout + t.stderr);
  assert.match(t.stdout, /would book d1 first at \d{4}-\d\d-\d\dT(12|18|15|21):00:00/);
  assert.match(t.stdout, /dry run: 0 trial\(s\) booked, 0 failed, 0 refused/);
  const plan = runNode('modules/loops/trial-ladder.mjs', ['plan', '--client', 'acme'], b.env);
  assert.equal(plan.status, 0, plan.stderr); assert.match(plan.stdout, /d1 .*trial before the main post/);
  const rec = runNode('modules/loops/trial-ladder.mjs', ['record', 'd1', 'first', '--views', '321', '--client', 'acme'], b.env);
  assert.equal(rec.status, 0, rec.stderr);
  assert.match(runNode('modules/loops/trial-ladder.mjs', ['status', '--client', 'acme'], b.env).stdout, /main .*\n\s+first\s+not yet/);
  assert.match(runNode('modules/loops/trial-ladder.mjs', ['--help']).stdout, /usage/);
});
