// The Instagram trial ladder: timing, the one change per step, the numbers read back, and the approval check.
// No keys, no network: node --test modules/loops/tests/
import { ROOT, tmp, runNode, makeGate } from '../../publish/tests/helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { makeClock } from '../../../lib/clock.mjs';
import { planLadder, zoomFilter, hookTrialVariable, refeedPicks, variableReport, matchMains, matchMedia, insightNumbers, shortcode, approvalFor, normCaption, FIRST_BEFORE_MAIN_H, LEAD_MIN, DEFAULTS } from '../trial-ladder.mjs';

const TZ = 'America/Chicago';
const C = makeClock(TZ);
const at = (ymd, h, mi = 0) => C.clockMs(ymd, h, mi);
const iso = (ymd, h) => C.iso(at(ymd, h));
const H = 3600000, D = 86400000;
const cfg = { tz: TZ, skip: ['sunday'], times: ['12:00', '18:00'], firstExtra: ['15:00', '21:00'], zoomAfter: 7, hookAfter: 14, stepGap: 6 };
const clip = (mainYmd, extra = {}) => ({ mainAt: iso(mainYmd, 9), hookAltFile: '/x/alt.mp4', steps: {}, skipped: {}, ...extra });
const FIX = path.join(ROOT, 'modules', 'loops', 'tests', 'fixtures', 'trials');

test('the first trial goes out the day before the main post, never on a skip day and never after it', () => {
  const now = at('2026-12-02', 22);                                         // a Wednesday night
  const clips = { a: clip('2026-12-04'), mon: clip('2026-12-07'), sent: clip('2026-11-27'), tomorrow: clip('2026-12-03') };
  const { assign, skip } = planLadder(clips, cfg, now);
  const f = id => assign.find(x => x.id === id && x.step === 'first');
  assert.equal(f('a').at, at('2026-12-03', 12), 'the day before, at noon');
  assert.equal(C.parts(f('mon').at).ymd, '2026-12-05', 'a Monday post: Saturday, never Sunday');
  assert.equal(f('sent'), undefined); assert.match(skip.find(s => s.id === 'sent' && s.step === 'first').why, /already on the main feed/);
  assert.equal(f('tomorrow'), undefined, 'approved too late: nothing is 10 hours ahead of it');
  assert.match(skip.find(s => s.id === 'tomorrow' && s.step === 'first').why, /no trial slot/);
  for (const x of assign.filter(y => y.step === 'first')) assert.ok(Date.parse(clips[x.id].mainAt) - x.at >= FIRST_BEFORE_MAIN_H * H);
});

test('a late first trial uses the extra times when the usual two are taken', () => {
  const now = at('2026-12-03', 8);
  const clips = { x: clip('2026-11-26', { steps: { zoom: { at: iso('2026-12-03', 12) } } }), y: clip('2026-11-26', { steps: { zoom: { at: iso('2026-12-03', 18) } } }), a: clip('2026-12-04') };
  const { assign } = planLadder(clips, cfg, now);
  assert.equal(assign.find(x => x.id === 'a' && x.step === 'first').at, at('2026-12-03', 15));
});

test('zoom a week after the main post, hook a week later and never under the gap after the zoom, two a day at most', () => {
  const now = at('2026-12-02', 22);
  const clips = {};
  for (let i = 0; i < 6; i++) clips[`old${i}`] = clip(`2026-11-${10 + i}`, { skipped: { first: 'old' } });
  clips.fresh = clip('2026-12-01', { skipped: { first: 'old' } });
  const { assign } = planLadder(clips, cfg, now);
  const perDay = {};
  for (const a of assign) {
    assert.ok(a.at >= now + LEAD_MIN * 60000);
    const p = C.parts(a.at);
    assert.notEqual(C.weekday(p.ymd), 0, 'never a Sunday');
    assert.ok([12, 18].includes(p.h), 'only the usual times');
    perDay[p.ymd] = (perDay[p.ymd] || 0) + 1; assert.ok(perDay[p.ymd] <= 2, 'two trials a day');
    assert.notEqual(p.ymd, C.parts(Date.parse(clips[a.id].mainAt)).ymd, 'never on the main post\'s day');
  }
  assert.equal(new Set(assign.map(a => Math.round(a.at / 60000))).size, assign.length, 'one trial per slot');
  for (const id of Object.keys(clips)) {
    const z = assign.find(a => a.id === id && a.step === 'zoom'), h = assign.find(a => a.id === id && a.step === 'hook');
    assert.ok(z && h, `${id} gets both`);
    assert.ok(h.at - z.at >= DEFAULTS.stepGap * D, `${id}: the hook trial waits after the zoom`);
  }
  assert.equal(C.parts(assign.find(a => a.id === 'fresh' && a.step === 'zoom').at).ymd, '2026-12-08');
  assert.equal(C.parts(assign.find(a => a.id === 'fresh' && a.step === 'hook').at).ymd, '2026-12-15');
});

test('booked and skipped steps are never planned again; a skipped zoom does not block the hook; no second version, no hook', () => {
  const now = at('2026-12-02', 22);
  const base = { steps: { zoom: { at: iso('2026-11-27', 12) } }, skipped: { first: 'old' } };
  assert.deepEqual(planLadder({ a: clip('2026-11-20', base) }, cfg, now).assign.map(a => a.step), ['hook']);
  assert.equal(planLadder({ a: clip('2026-11-20', { ...base, skipped: { first: 'x', hook: 'x' } }) }, cfg, now).assign.length, 0);
  assert.deepEqual(planLadder({ a: clip('2026-11-20', { skipped: { first: 'x', zoom: 'x' } }) }, cfg, now).assign.map(a => a.step), ['hook']);
  const noAlt = planLadder({ a: clip('2026-11-20', { hookAltFile: null, skipped: { first: 'x' } }) }, cfg, now);
  assert.match(noAlt.skip.find(s => s.step === 'hook').why, /no second hook version/);
  assert.deepEqual(planLadder({ a: clip('2026-11-20') }, cfg, now), planLadder({ a: clip('2026-11-20') }, cfg, now), 'the same state gives the same plan');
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
  const media = JSON.parse(fs.readFileSync(path.join(FIX, 'ig-media.json'), 'utf8')).data;
  const clips = { a: { id: 'a', mainUrl: 'https://www.instagram.com/reel/AAAmain/', steps: { first: { url: 'https://www.instagram.com/reel/AAAfirst/' }, zoom: { url: 'https://www.instagram.com/reel/AAAzoom/' }, hook: { url: null } } } };
  assert.equal(shortcode('https://www.instagram.com/reels/AAAzoom/?utm_source=x'), 'AAAzoom');
  assert.deepEqual(matchMedia(clips, media), [['a', 'main', 'm-main-a'], ['a', 'first', 'm-first-a'], ['a', 'zoom', 'm-zoom-a']]);
  const n = insightNumbers(JSON.parse(fs.readFileSync(path.join(FIX, 'insights.json'), 'utf8')));
  assert.deepEqual(n, { views: 4210, reach: 3900, likes: 120, comments: 8, saves: 31, shares: 12 });

  const st = {
    a: { steps: { first: {}, zoom: { changed: 'zoom' }, hook: { changed: 'none' } } },
    b: { steps: { first: {}, hook: { changed: 'none' } } },
    c: { steps: { first: {}, hook: { changed: 'words' } } },
    d: { steps: { first: {}, zoom: {} } },                                  // no numbers yet: left out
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

// ---- the command line, offline ----------------------------------------------------------------------------

function brandHome() {
  const home = tmp('sm-trials-home-');
  const proj = path.join(home, 'projects', 'acme'); fs.mkdirSync(proj, { recursive: true });
  const y = YAML.parse(fs.readFileSync(path.join(ROOT, 'projects', 'example', 'brand.yaml'), 'utf8'));
  y.slug = 'acme'; y.trials = { ...(y.trials || {}), enabled: true };
  fs.writeFileSync(path.join(proj, 'brand.yaml'), YAML.stringify(y));
  return { home, env: { SOCIAL_MACHINE_HOME: home, SOCIAL_MACHINE_CACHE_DIR: path.join(home, 'cache'), SOCIAL_MACHINE_NOTIFY_CMD: 'true' } };
}
/** A main post day whose day before is not a Sunday and is still ahead of us. */
function mainDay() {
  let d = C.ymdShift(C.ymd(), 2);
  if (C.weekday(C.ymdShift(d, -1)) === 0) d = C.ymdShift(d, 1);
  return d;
}
const register = (b, rows) => { const f = path.join(b.home, `reg-${Math.random()}.json`); fs.writeFileSync(f, JSON.stringify(rows)); return runNode('modules/loops/trial-ladder.mjs', ['register', f, '--client', 'acme'], b.env); };

test('tick refuses a clip whose stamp is forged, that was not approved, or whose file changed, before anything is sent', async () => {
  const b = brandHome();
  const main = C.iso(at(mainDay(), 9));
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
  register(b, [{ id: 'd1', gateDir: gate, mainAt: C.iso(at(mainDay(), 9)), file: path.join(gate, 'd1.mp4'), caption: 'Caption d1' }]);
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
  assert.match(runNode('scripts/trial-ladder.mjs', ['--help']).stdout, /usage/);
});
