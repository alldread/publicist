// The format test: which clip gets which format and when, how a format is scored, and that no variant posts
// without passing the review page. No keys, no network: node --test modules/loops/tests/
import { ROOT, tmp, runNode, makeGate } from '../../publish/tests/helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { makeClock } from '../../../lib/clock.mjs';
import { applyPatch, eligibleRoots, bookSlots, orderFor, pairResult, decide, pickNext, rankArms, standout, compareCuts, trialSlot, variantStage, postSlug, DEFAULTS } from '../format-lab.mjs';

const TZ = 'America/Chicago';
const C = makeClock(TZ);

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
  const now = C.clockMs('2026-12-07', 6, 0);                                       // a Monday morning
  const want = Array.from({ length: 12 }, (_, i) => ({ pairId: `p${i}`, side: 'a' }));
  const first = bookSlots({ now, want, days: 3, tz: TZ });
  assert.equal(first.length, 12);
  assert.equal(new Set(first.map(x => x.at)).size, 12);
  const perDay = {}; for (const x of first) { const d = C.parts(x.at).ymd; perDay[d] = (perDay[d] || 0) + 1; }
  assert.ok(Object.values(perDay).every(n => n <= DEFAULTS.times.length));
  assert.ok(first.every(x => C.weekday(C.parts(x.at).ymd) !== 0), 'never a Sunday by default');
  assert.ok(first.every(x => DEFAULTS.times.includes(`${String(C.parts(x.at).h).padStart(2, '0')}:00`)));
  const second = bookSlots({ now, want: first.map(x => ({ pairId: x.pairId, side: 'b' })), taken: first.map(x => x.at), lastByPair: Object.fromEntries(first.map(x => [x.pairId, x.at])), days: 6, tz: TZ });
  for (const s of second) assert.ok(Math.abs(s.at - first.find(x => x.pairId === s.pairId).at) >= 48 * 3600000);
  assert.ok(second.every(s => !first.some(f => f.at === s.at)));
  // never too close, never a slot that is taken
  const late = C.clockMs('2026-12-07', 10, 30), one = C.clockMs('2026-12-07', 13, 0);
  const got = bookSlots({ now: late, want: [{ pairId: 'x' }], taken: [one], days: 0, tz: TZ });
  assert.equal(got.length, 1); assert.notEqual(got[0].at, C.clockMs('2026-12-07', 11, 0)); assert.notEqual(got[0].at, one);
  // the brand's own skip days and times
  const sat = bookSlots({ now, want: [{ pairId: 'q' }], days: 6, tz: TZ, times: ['08:30'], weekdays: [6] });
  assert.equal(C.weekday(C.parts(sat[0].at).ymd), 6); assert.equal(C.parts(sat[0].at).mi, 30);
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
  const now = C.clockMs('2026-12-07', 6, 0);
  const t = trialSlot({ fromMs: C.clockMs('2026-12-07', 11, 0), now, tz: TZ });
  assert.equal(C.parts(t).h, 15);
  assert.equal(trialSlot({ fromMs: C.clockMs('2026-12-07', 11, 0), now, tz: TZ, taken: [t] }), C.clockMs('2026-12-07', 21, 0));
  assert.equal(variantStage({}, { asShipped: true }), 'post');
  assert.equal(variantStage({}, { patch: {} }), 'make');
  assert.equal(variantStage({ mp4: '/v.mp4' }, { patch: {} }), 'review');
  assert.equal(variantStage({ mp4: '/v.mp4', review: { gateDir: '/g', id: 'x' } }, { patch: {} }), 'post');
});

// ---- the command line, offline ----------------------------------------------------------------------------

function brandHome() {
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
  const b = brandHome();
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
  const b = brandHome();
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

  // a stamp typed by hand
  fs.writeFileSync(path.join(gate, 'selections.json'), JSON.stringify({ mode: 'creative', approved: [{ id: slug }], rejected: [], fixes: [], _submitted: { via: 'review-server', at: new Date().toISOString() } }));
  assert.match(lab(b, ['tick']).stdout, new RegExp(`REFUSED ${slug}: the stamp on selections\\.json does not match`));
  // approved for real, then the file changed
  const { makeStamp } = await import('../../publish/approval.mjs');
  fs.writeFileSync(path.join(gate, 'selections.json'), JSON.stringify(makeStamp(gate, { mode: 'creative', approved: [{ id: slug }], rejected: [], fixes: [] })));
  fs.appendFileSync(v, ' edited later');
  assert.match(lab(b, ['tick']).stdout, new RegExp(`REFUSED ${slug}: variant\\.mp4 is not a file the reviewer approved`));
  // rejected: never tried again
  fs.writeFileSync(path.join(gate, 'selections.json'), JSON.stringify(makeStamp(gate, { mode: 'creative', approved: [], rejected: [slug], fixes: [] })));
  lab(b, ['tick']);
  assert.equal(state(b).posts.find(p => p.slug === slug).failed, 'rejected at review');
  assert.ok(state(b).posts.every(p => !p.postedAt), 'nothing was booked');
});
