// The clip lab's numbers and the TikTok reader's pure parts: reading curves, drops mapped to spoken words, the noise
// rule and the two of three compare, lessons, recut picks, the Buffer check, registry rows, keep maps, the read
// schedule, parsing TikTok's answers, matching, plus the two optional helpers (Descript, OpusClip). No browser is
// ever launched, nothing touches the network.
import { ROOT, tmp, runNode } from '../../publish/tests/helpers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  retainedAt, downsample, wordsBetween, findDrops, saveRate, forYouShare, evidenceFor, compare, clearGap, lessonsFrom, candidatesFrom, bufferCheck,
  buildMeta, registryRow, rowsFromGate, parseKeep, keepToSource, buildSlice, median, cleanTitle, ownOutliers, labConfig, MIN_VIEWS,
} from '../clip-lab.mjs';
import { tier, parseRetention, summarize, catalogRow, captionHead, pickMatch, tiktokIdFrom, dueRows, health, labAccount, onLab } from '../tiktok-metrics.mjs';
import { weekStart, creditTotals, twinBrief, CLEAN_PROMPT } from '../descript.mjs';
import { createBody, pickClips } from '../opus-clip.mjs';

const FIX = JSON.parse(fs.readFileSync(path.join(ROOT, 'modules/loops/tests/fixtures/cliploop-curves.json'), 'utf8'));
const C = (name) => FIX[name].map(([second, r]) => ({ second, retained_fraction: r }));
const NOW = Date.parse('2026-10-05T12:00:00Z');
const hoursAgo = (h) => new Date(NOW - h * 3600000).toISOString();
const words = (line, from, step = 0.4) => line.split(' ').map((w, i) => ({ word: ` ${w}`, start: from + i * step, end: from + (i + 1) * step }));
const clip = (over = {}) => ({ creative_id: 'k-a', batch: '2026-09-21', kind: 'call', editor: 'house', role: 'original', duration: 40, setup_mode: 'SELF_CONTAINED', first_speaker_word_at: 0, lane: 'reach', hook: 'A *hook*', words: [], ...over });
const tt = (over = {}) => ({ tiktok_id: '7500000000000000001', permalink: 'https://www.tiktok.com/@x/video/7500000000000000001', create_time: hoursAgo(96), duration_ms: 40000,
  views: 2000, likes: 80, comments: 4, shares: 6, saves: 30, catalog_at: hoursAgo(1), finish_rate: 0.22, avg_watch_time: 16, retention_curve: C('steady40'), traffic_source: [{ source: 'For You', fraction: 0.8 }], ...over });
const E = (c = {}, t = {}) => evidenceFor({ clip: clip(c), tt: t === null ? null : tt(t), now: NOW });

// --- curves -----------------------------------------------------------------------------------------------------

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
  const w = [...words('so the first thing I always look at', 0), ...words('is whether the owner can leave for a month', 18)];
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

// --- judging ------------------------------------------------------------------------------------------------------

test('thin data is marked, not judged, and the brand can move the thresholds', () => {
  assert.equal(E({}, null).thin, 'not matched to a TikTok post yet');
  assert.equal(E({}, { views: MIN_VIEWS - 1 }).thin, `only ${MIN_VIEWS - 1} views`);
  assert.match(E({}, { create_time: hoursAgo(20) }).thin, /only 20 hours old/);
  assert.match(E({}, { retention_curve: [] }).thin, /no curve/);
  assert.equal(E().thin, null);
  assert.equal(evidenceFor({ clip: clip(), tt: tt({ views: 100 }), now: NOW, minViews: 50 }).thin, null);
  assert.deepEqual(labConfig({ data: { loops: { clip_loop: { min_views: 80 } } } }), { minViews: 80, minAgeH: 48 });
});

test('evidence carries the rates with their counts, plus Instagram watch time', () => {
  const ev = evidenceFor({ clip: clip(), tt: tt(), ig: { views: 900, reach: 700, saved: 5, avg_watch_time_ms: 12000, pulled_on: '2026-10-04' }, now: NOW });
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

// --- the registry -------------------------------------------------------------------------------------------------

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
  const evs = Array.from({ length: 40 }, (_, i) => evidenceFor({ clip: clip({ creative_id: `k-${i}`, words: words('private words said here', 10), source_id: 'PRIVATE-SOURCE-9', hook: `Hook *gold* ${i}` }), tt: tt({ tiktok_id: `75${i}`, create_time: hoursAgo(60 + i) }), now: NOW }));
  const slice = buildSlice({ evidence: evs, pairs: [], lessons: lessonsFrom(evs), candidates: candidatesFrom(evs), runStatus: { lastRun: hoursAgo(0), result: 'ok' } });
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

// --- the TikTok reader (pure parts; no browser) ------------------------------------------------------------------

test('the read schedule: daily to day 3, every 3 to 14, weekly to 30, then frozen; due rows oldest first', () => {
  assert.deepEqual(tier(3), { days: 1, freeze: false });
  assert.deepEqual(tier(9), { days: 3, freeze: false });
  assert.deepEqual(tier(20), { days: 7, freeze: false });
  assert.equal(tier(31).freeze, true);
  const rows = [{ tiktok_id: 'a', refresh_state: 'active', next_refresh_at: hoursAgo(1) }, { tiktok_id: 'b', refresh_state: 'active', next_refresh_at: hoursAgo(5) },
    { tiktok_id: 'c', refresh_state: 'frozen', next_refresh_at: hoursAgo(9) }, { tiktok_id: 'd', refresh_state: 'active', next_refresh_at: hoursAgo(-5) }];
  assert.deepEqual(dueRows(rows, NOW).map((r) => r.tiktok_id), ['b', 'a']);
});

test('TikTok Studio answers parse into our shapes (fixture)', () => {
  const insight = JSON.parse(fs.readFileSync(path.join(ROOT, 'modules/loops/tests/fixtures/tiktok-insight.json'), 'utf8'));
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
  const rows = [5, 8, 300, 400, 500].map((views, i) => ({ views, create_time: hoursAgo(72 + i) }));
  const h = health(rows, { now: NOW });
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
  const r = runNode('modules/loops/tiktok-metrics.mjs', ['catalog', '--client', 'demo'], { SOCIAL_MACHINE_HOME: home });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /tiktok_handle is not set/);
});

// --- the optional helpers -----------------------------------------------------------------------------------------

test('Descript (optional): weeks start on Monday in the brand zone, credits add up, the brief names no one by default', () => {
  assert.equal(weekStart(new Date('2026-11-15T12:00:00Z'), 'America/Chicago'), '2026-11-09', 'a Sunday belongs to the week before');
  assert.equal(weekStart(new Date('2026-11-16T03:00:00Z'), 'America/Los_Angeles'), '2026-11-09', 'still Sunday evening there');
  const t = creditTotals([{ at: '2026-11-10T15:00:00Z', ai_credits_used: 12, media_seconds_used: 60 }, { at: '2026-11-02T15:00:00Z', ai_credits_used: 30 }], new Date('2026-11-12T15:00:00Z'), 'America/Chicago');
  assert.equal(t.week, 12);
  assert.equal(t.month, 42);
  const brief = twinBrief({ clip: { hook: 'A *hook*', kind: 'call' }, compName: 'x-d', spanSeconds: 60, person: 'Sam Example', colors: { accent: '#E0A526', never: ['purple'] } });
  assert.match(brief, /Sam Example/);
  assert.match(brief, /#E0A526/);
  assert.match(brief, /Never use these colors anywhere: purple/);
  assert.match(twinBrief({ clip: {}, compName: 'y', spanSeconds: 30 }), /The host/);
  assert.match(CLEAN_PROMPT, /nothing else/);
});

test('Descript and OpusClip without their keys refuse with exit 2; dry runs need no key', () => {
  assert.equal(runNode('modules/loops/descript.mjs', ['status']).status, 2);
  assert.equal(runNode('modules/loops/descript.mjs', ['--help']).status, 0);
  assert.equal(runNode('modules/loops/opus-clip.mjs', ['poll', 'p1']).status, 2);
  const dry = runNode('modules/loops/opus-clip.mjs', ['create', '--url', 'https://example.com/v.mp4', '--range', '10-70', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).body.curationPref.range.endSec, 70);
});

test('OpusClip (optional): the request and the pick of clips', () => {
  assert.throws(() => createBody({}), /--url/);
  const b = createBody({ url: 'u', title: 'T', prompt: 'P', noFiller: true });
  assert.equal(b.uploadedVideoAttr.title, 'T');
  assert.equal(b.renderPref.quickstartConfig.enableRemoveFillerWords, true);
  const clips = [{ score: 90, durationMs: 70000 }, { score: 80, durationMs: 40000 }, { score: 60, durationMs: 30000 }, { score: 95, durationMs: 50000 }];
  assert.deepEqual(pickClips(clips, { minScore: 70, maxDur: 60, max: 6 }).map((c) => c.score), [95, 80]);
  assert.equal(pickClips(clips, { minScore: 70, maxDur: 0 }).length, 3);
});
