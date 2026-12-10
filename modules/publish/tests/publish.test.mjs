import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { spawnSync } from 'node:child_process';
import { ROOT, tmp, runNode, makeGate, cleanEnv, STAMP_KEY_FILE } from './helpers.mjs';

const POD = name => `modules/publish/podcast/${name}`;

function brandHome(extra = {}) {
  const home = tmp('sm-pod-home-');
  const dir = path.join(home, 'projects', 'acme'); fs.mkdirSync(dir, { recursive: true });
  const data = YAML.parse(fs.readFileSync(path.join(ROOT, 'projects', 'example', 'brand.yaml'), 'utf8'));
  data.slug = 'acme';
  const { enabled: autopilotOn, ...autopilot } = extra.autopilot || {};
  data.podcast = { ...data.podcast, ...extra, autopilot: { ...data.podcast.autopilot, ...autopilot } };
  if (autopilotOn !== undefined) data.modules = { ...data.modules, podcast_autopilot: autopilotOn };
  fs.writeFileSync(path.join(dir, 'brand.yaml'), YAML.stringify(data));
  const cache = path.join(home, 'cache');
  return { home, dir, cache, env: { PUBLICIST_HOME: home, PUBLICIST_CACHE_DIR: cache } };
}
const episode = (extra = {}) => ({ id: 'ep12', kind: 'episode', number: 12, title: 'E12 Pricing without panic', caption: 'Hook.\n\n0:00 Start\n1:00 Middle\n2:00 End', captionShape: 'explain', assets: ['ep12-audio.mp3'], audio: 'ep12-audio.mp3', ...extra });
function notesFile() { const d = tmp('sm-pod-notes-'); const f = path.join(d, 'notes.txt'); fs.writeFileSync(f, 'Why discounts cost a whole season.\n\n0:00 Start\n1:10 The math\n\nListen: https://example.com/podcast\n'); return f; }

test('every podcast script answers --help without a key', () => {
  for (const f of ['captivate.mjs', 'release.mjs', 'latest.mjs', 'master.mjs', 'audiogram.mjs', 'riverside-studio.mjs', 'autopilot.mjs']) {
    const r = runNode(POD(f), ['--help']);
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
    assert.match(r.stdout + r.stderr, /usage/i, f);
  }
});

test('captivate publish --dry-run works offline with no key and cleans the title', () => {
  const b = brandHome();
  const gate = tmp('sm-pod-file-'); const mp3 = path.join(gate, 'ep.mp3'); fs.writeFileSync(mp3, Buffer.alloc(2048));
  const r = runNode(POD('captivate.mjs'), ['publish', '--client', 'acme', '--file', mp3, '--title', 'E12 Pricing without panic', '--number', '12', '--description-file', notesFile(), '--dry-run'], b.env);
  assert.equal(r.status, 0, r.stderr);
  const shown = JSON.parse(r.stdout.slice(0, r.stdout.lastIndexOf('}') + 1));
  assert.equal(shown.episode.title, 'Pricing without panic');
  assert.equal(shown.episode.status, 'Draft');
  assert.equal(shown.episode.summary, 'Why discounts cost a whole season.');
  assert.match(shown.show, /not set/);
  assert.match(r.stdout, /dry-run OK/);
  const u = runNode(POD('captivate.mjs'), ['update', 'abc123', '--client', 'acme', '--status', 'Published', '--dry-run'], b.env);
  assert.equal(u.status, 0, u.stderr); assert.match(u.stdout, /status=Published/);
});

test('captivate pure helpers: show notes keep chapters and links, the number comes off the title', async () => {
  const { descToHtml, deriveSummary, cleanTitle, exactDate } = await import('../podcast/captivate.mjs');
  const html = descToHtml('Hook line.\n\n0:00 Start\n1:00 More\n\nhttps://example.com/x');
  assert.match(html, /<p>0:00 Start<br>\n1:00 More<\/p>/);
  assert.match(html, /<a href="https:\/\/example.com\/x">/);
  assert.equal(cleanTitle('Episode 7: Seven ways', 7), 'Seven ways');
  assert.equal(cleanTitle('7 habits of good owners', 8), '7 habits of good owners');
  assert.equal(deriveSummary('a '.repeat(400)).length <= 303, true);
  assert.equal(exactDate('2030/01/15 07:00:00'), '2030-01-15 07:00:00');
});

test('a real Captivate send refuses without a stamped approval, before any key or network', async () => {
  const b = brandHome();
  const args = gate => ['publish', '--client', 'acme', '--file', path.join(gate, 'ep12-audio.mp3'), '--title', 'E12 Pricing', '--number', '12', '--description-file', notesFile(), '--gate', gate, '--id', 'ep12'];
  const check = (gate, re) => { const r = runNode(POD('captivate.mjs'), args(gate), b.env); assert.equal(r.status, 1); assert.match(r.stderr, re); assert.doesNotMatch(r.stderr, /missing key/); };
  check(await makeGate({ items: [episode()], stamped: null }), /no selections\.json/);
  check(await makeGate({ items: [episode()], approve: ['ep12'], stamped: 'forged' }), /does not match/);
  check(await makeGate({ items: [episode()], reject: ['ep12'] }), /not approved .*rejected/);
  const g = await makeGate({ items: [episode()], approve: ['ep12'] });
  const other = path.join(tmp('sm-pod-other-'), 'ep12-audio.mp3'); fs.writeFileSync(other, 'not the approved file');
  const r = runNode(POD('captivate.mjs'), ['publish', '--client', 'acme', '--file', other, '--title', 'E12', '--number', '12', '--description-file', notesFile(), '--gate', g, '--id', 'ep12'], b.env);
  assert.equal(r.status, 1); assert.match(r.stderr, /not a file the reviewer approved/);
  const ok = runNode(POD('captivate.mjs'), args(g), b.env);
  assert.equal(ok.status, 1); assert.match(ok.stderr, /missing key: CAPTIVATE_USER_ID/);
  const up = runNode(POD('captivate.mjs'), ['update', 'abc', '--client', 'acme', '--status', 'Published'], b.env);
  assert.equal(up.status, 1); assert.match(up.stderr, /needs --gate/);
});

test('release gate builds an episode item; stage refuses without approval and dry runs offline', async () => {
  const b = brandHome({ youtube: { enabled: false } });
  const src = tmp('sm-pod-src-');
  const mp3 = path.join(src, 'ep.mp3'); fs.writeFileSync(mp3, Buffer.alloc(1024));
  const qc = path.join(src, 'qc.md'); fs.writeFileSync(qc, '# QC\n\nEdges checked. Nothing cut.\n');
  const gateDir = path.join(tmp('sm-pod-gate-'), 'gate');
  const g = runNode(POD('release.mjs'), ['gate', gateDir, '--client', 'acme', '--id', 'ep12', '--number', '12', '--title', 'E12 Pricing without panic', '--notes', notesFile(), '--audio', mp3, '--qc', qc, '--now', '2030-01-14T12:00:00-06:00'], b.env);
  assert.equal(g.status, 0, g.stderr);
  const data = JSON.parse(fs.readFileSync(path.join(gateDir, 'data.json'), 'utf8'));
  const it = data.creatives[0];
  assert.equal(it.kind, 'episode'); assert.equal(it.number, 12); assert.deepEqual(it.assets, ['ep12-audio.mp3']);
  assert.equal(it.releaseAt, '2030-01-15T07:00:00-06:00');
  assert.ok(fs.existsSync(path.join(gateDir, 'ep12-audio.mp3')) && fs.existsSync(path.join(gateDir, 'qc-report.md')) && fs.existsSync(path.join(gateDir, 'index.html')));
  const refused = runNode(POD('release.mjs'), ['stage', '--client', 'acme', '--gate', gateDir, '--id', 'ep12'], b.env);
  assert.equal(refused.status, 1); assert.match(refused.stderr, /no selections\.json/);
  const dry = runNode(POD('release.mjs'), ['stage', '--client', 'acme', '--gate', gateDir, '--id', 'ep12', '--dry-run', '--now', '2030-01-14T12:00:00-06:00'], b.env);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Captivate \(dry run\): dry-run OK/);
  assert.match(dry.stdout, /would be queued for Tue, Jan 15/);
  assert.ok(!fs.existsSync(path.join(b.cache, 'acme', 'state', 'podcast-release.json')), 'a dry run writes no queue');
});

test('release timing: the brand\'s weekday and time in its own zone, one per release day, holds and the daily cap', async () => {
  const { podcastConfig, releaseIso, nextDate, respace, dueNow, releaseDayAfter } = await import('../podcast/release.mjs');
  const cfg = podcastConfig({ slug: 'x', data: { posting: { timezone: 'America/Chicago' }, podcast: { release: { weekday: 'tuesday', time: '07:00' } } } });
  assert.equal(releaseIso('2030-01-15', cfg), '2030-01-15T07:00:00-06:00');
  assert.equal(releaseIso('2030-03-12', cfg), '2030-03-12T07:00:00-05:00');
  assert.equal(releaseDayAfter('2030-01-15', cfg), '2030-01-22');
  const at = s => Date.parse(s);
  const empty = { paused: false, items: [] };
  assert.equal(nextDate(empty, cfg, at('2030-01-15T06:00:00-06:00')), '2030-01-15');
  assert.equal(nextDate(empty, cfg, at('2030-01-15T07:30:00-06:00')), '2030-01-22');
  assert.equal(nextDate(empty, cfg, at('2030-01-13T10:00:00-06:00')), '2030-01-15');
  assert.equal(nextDate({ items: [{ ep: 1, status: 'queued', releaseOn: '2030-01-22' }] }, cfg, at('2030-01-13T10:00:00-06:00')), '2030-01-29');
  const q = respace({ lastReleaseOn: '2030-01-22', items: [{ ep: 2, status: 'queued', releaseOn: '2030-01-22' }, { ep: 3, status: 'queued', releaseOn: '2030-01-22' }] }, cfg);
  assert.deepEqual(q.items.map(i => i.releaseOn), ['2030-01-29', '2030-02-05']);
  const one = () => ({ paused: false, items: [{ ep: 5, status: 'queued', releaseOn: '2030-01-15' }] });
  assert.equal(dueNow(one(), cfg, at('2030-01-15T06:59:00-06:00')).do, 'wait');
  assert.equal(dueNow(one(), cfg, at('2030-01-15T07:00:00-06:00')).do, 'release');
  assert.equal(dueNow({ ...one(), paused: true }, cfg, at('2030-01-16T08:00:00-06:00')).do, 'wait');
  assert.match(dueNow({ items: [{ ...one().items[0], held: true }] }, cfg, at('2030-01-16T08:00:00-06:00')).why, /on hold/);
  assert.match(dueNow({ ...one(), lastReleaseOn: '2030-01-15' }, cfg, at('2030-01-15T09:00:00-06:00')).why, /already went live today/);
  assert.throws(() => podcastConfig({ slug: 'x', data: { podcast: { release: { weekday: 'someday' } } } }), /day name/);
  assert.throws(() => podcastConfig({ slug: 'x', data: { podcast: { youtube: { go_public: 'now' } } } }), /manual or auto/);
});

test('release run --dry-run decides from the queue and changes nothing', () => {
  const b = brandHome();
  const state = path.join(b.cache, 'acme', 'state'); fs.mkdirSync(state, { recursive: true });
  const q = { paused: false, items: [{ ep: 12, id: 'ep12', gateDir: '/nowhere', title: 'Pricing', status: 'queued', releaseOn: '2030-01-15', captivateId: 'c1' }] };
  fs.writeFileSync(path.join(state, 'podcast-release.json'), JSON.stringify(q));
  const early = runNode(POD('release.mjs'), ['run', '--client', 'acme', '--dry-run', '--now', '2030-01-15T06:00:00-06:00'], b.env);
  assert.equal(early.status, 0, early.stderr); assert.match(early.stdout, /nothing due/);
  const due = runNode(POD('release.mjs'), ['run', '--client', 'acme', '--dry-run', '--now', '2030-01-15T07:05:00-06:00'], b.env);
  assert.equal(due.status, 0, due.stderr); assert.match(due.stdout, /dry run: would publish on Captivate/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(state, 'podcast-release.json'), 'utf8')), q);
  const list = runNode(POD('release.mjs'), ['list', '--client', 'acme'], b.env);
  assert.match(list.stdout, /releases tuesdays at 07:00 \(America\/Chicago\)/);
});

test('the newest episode pointer: published, full, dated in the past, newest first', async () => {
  const { pickLive } = await import('../podcast/latest.mjs');
  const eps = [
    { id: 'a', episode_number: 10, status: 'Published', episode_type: 'full', published_date: '2025-01-01T00:00:00.000Z', title: 'Ten' },
    { id: 'b', episode_number: 11, status: 'Published', episode_type: 'full', published_date: '2025-01-08T00:00:00.000Z', title: 'Eleven' },
    { id: 'c', episode_number: 12, status: 'Draft', episode_type: 'full', published_date: '2025-01-09', title: 'Draft' },
    { id: 'd', episode_number: 13, status: 'Published', episode_type: 'trailer', published_date: '2025-01-09', title: 'Trailer' },
    { id: 'e', episode_number: 14, status: 'Published', episode_type: 'full', published_date: '2099-01-01', title: 'Future' },
  ];
  assert.deepEqual(pickLive(eps, Date.parse('2025-01-10T00:00:00Z')).map(e => e.id), ['b', 'a']);
  assert.throws(() => pickLive([{ status: 'Live' }]), /changed its words/);
  const b = brandHome();
  const f = path.join(tmp('sm-pod-eps-'), 'eps.json'); fs.writeFileSync(f, JSON.stringify({ episodes: eps.slice(0, 2) }));
  const r = runNode(POD('latest.mjs'), ['run', '--client', 'acme', '--from', f, '--dry-run'], b.env);
  assert.equal(r.status, 0, r.stderr);
  const p = JSON.parse(r.stdout);
  assert.equal(p.episode_number, 11); assert.equal(p.links.apple, 'https://example.com/podcast/apple');
  assert.equal(p.youtube_public, false); assert.match(p.links.youtube, /youtube\.com\/@alexsample/);
  assert.ok(!fs.existsSync(path.join(b.cache, 'acme', 'podcast', 'latest-episode.json')), 'a dry run writes nothing');
});

test('autopilot: off by default; each state leads to the right step; staging only after a stamped approval', async () => {
  const off = brandHome();
  const t = runNode(POD('autopilot.mjs'), ['tick', '--client', 'acme'], off.env);
  assert.equal(t.status, 0, t.stderr); assert.match(t.stdout, /off for acme/);
  const { nextStep, REMIND_AFTER_H } = await import('../podcast/autopilot.mjs');
  const now = Date.parse('2030-01-15T10:00:00Z'), H = 3600000;
  assert.equal(nextStep({ phase: 'idle' }, { now }).do, 'check');
  assert.equal(nextStep({ phase: 'idle', lastCheck: new Date(now - 2 * H).toISOString() }, { now }).do, 'wait');
  assert.equal(nextStep({ phase: 'idle', lastCheck: new Date(now - 2 * H).toISOString() }, { now, force: true }).do, 'check');
  const review = { phase: 'review', readyAt: new Date(now - H).toISOString() };
  assert.equal(nextStep(review, { now, gateStamp: { ok: false, why: 'no selections.json' } }).do, 'wait');
  assert.equal(nextStep(review, { now, gateStamp: { ok: false, why: 'the stamp does not match' } }).do, 'wait');
  assert.equal(nextStep(review, { now, gateStamp: { ok: true, approved: true } }).do, 'stage');
  assert.equal(nextStep(review, { now, gateStamp: { ok: true, approved: false } }).do, 'drop');
  assert.equal(nextStep({ ...review, readyAt: new Date(now - (REMIND_AFTER_H + 1) * H).toISOString() }, { now, gateStamp: null }).do, 'remind');

  const on = brandHome({ autopilot: { enabled: true } });
  const gate = await makeGate({ items: [episode()], approve: ['ep12'] });
  const st = path.join(on.cache, 'acme', 'state'); fs.mkdirSync(st, { recursive: true });
  fs.writeFileSync(path.join(st, 'podcast-autopilot.json'), JSON.stringify({ phase: 'review', gateDir: gate, id: 'ep12', readyAt: new Date().toISOString() }));
  const d = runNode(POD('autopilot.mjs'), ['tick', '--client', 'acme', '--dry-run'], on.env);
  assert.equal(d.status, 0, d.stderr); assert.match(d.stdout, /review -> stage/);
  const forged = await makeGate({ items: [episode()], approve: ['ep12'], stamped: 'forged' });
  fs.writeFileSync(path.join(st, 'podcast-autopilot.json'), JSON.stringify({ phase: 'review', gateDir: forged, id: 'ep12', readyAt: new Date().toISOString() }));
  assert.match(runNode(POD('autopilot.mjs'), ['tick', '--client', 'acme', '--dry-run'], on.env).stdout, /review -> wait: the stamp .*does not match/);
});

test('audiogram: colours from the brand and balanced glow expressions', async () => {
  const { colorOf, enableExpr, balancedSum } = await import('../podcast/audiogram.mjs');
  assert.deepEqual(colorOf('#E0A526'), { hex: '0xE0A526', rgb: '224,165,38' });
  assert.throws(() => colorOf('gold'), /must look like/);
  const turns = Array.from({ length: 300 }, (_, i) => ({ speaker: i % 2 ? 'host_b' : 'host_a', start: i, end: i + 0.9 }));
  const e = enableExpr(turns, 'host_a');
  assert.equal((e.match(/between/g) || []).length, 150);
  assert.ok(e.split('(').length - 1 < 400, 'a tree, not a flat chain');
  assert.equal(enableExpr(turns, 'host_a', 10).match(/between/g).length, 5);
  assert.equal(balancedSum(['a']), 'a');
  assert.equal(enableExpr(turns, 'nobody'), null);
});

const P = name => path.join('modules', 'publish', name);
const imp = name => import(path.join(ROOT, 'modules', 'publish', name));

function brand(extra = '') {
  const home = tmp('sm-home-');
  const dir = path.join(home, 'projects', 'acme'); fs.mkdirSync(dir, { recursive: true });
  const base = fs.readFileSync(path.join(ROOT, 'projects', 'example', 'brand.yaml'), 'utf8').replace(/^slug: example/m, 'slug: acme');
  fs.writeFileSync(path.join(dir, 'brand.yaml'), `${base}\n${extra}`);
  return { PUBLICIST_HOME: home };
}

test('every publishing script answers --help without a key', () => {
  for (const f of ['approval.mjs', 'youtube.mjs', 'youtube-studio.mjs', 'instagram.mjs', 'reminders.mjs', 'watch.mjs', 'intake.mjs', 'archive.mjs']) {
    const r = runNode(P(f), ['--help']);
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
    assert.match(r.stdout + r.stderr, /usage/i, f);
  }
  assert.equal(runNode('modules/loops/schedule-jobs.mjs', ['--help']).status, 0);
});

test('the stamp: a page submit passes; a hand written, edited or stale one never does', async () => {
  const { verifyStamp, requireApproval, makeStamp } = await imp('approval.mjs');
  const items = [{ id: 'a', kind: 'clip', assets: ['a.mp4'], caption: 'x' }, { id: 'b', kind: 'clip', assets: ['b.mp4'], caption: 'y' }];
  const good = await makeGate({ items, approve: ['a'], reject: ['b'] });
  assert.equal(verifyStamp(good).ok, true);
  assert.equal(requireApproval({ gateDir: good, id: 'a', file: path.join(good, 'a.mp4') }).item.id, 'a');
  assert.throws(() => requireApproval({ gateDir: good, id: 'b' }), /not approved on the review page \(it was rejected\)/);
  assert.throws(() => requireApproval({ gateDir: good, id: 'a', file: path.join(good, 'b.mp4') }), /not a file the reviewer approved/);
  assert.throws(() => requireApproval({ gateDir: good, id: 'nope' }), /is not an item/);
  assert.throws(() => requireApproval({ id: 'a' }), /needs --gate/);
  assert.match(verifyStamp(await makeGate({ items, approve: ['a'], stamped: 'forged' })).why, /written or changed by hand/);
  assert.match(verifyStamp(await makeGate({ items, approve: ['a'], stamped: null })).why, /no selections\.json/);
  assert.match(verifyStamp(await makeGate({ items, approve: ['a'], stamped: false })).why, /carries no stamp/);
  const edited = await makeGate({ items, approve: ['a'] });
  const sp = path.join(edited, 'selections.json'); const s = JSON.parse(fs.readFileSync(sp, 'utf8')); s.approved.push({ id: 'b' }); fs.writeFileSync(sp, JSON.stringify(s));
  assert.match(verifyStamp(edited).why, /written or changed by hand/);
  const stale = await makeGate({ items, approve: ['a'] });
  fs.writeFileSync(path.join(stale, 'data.json'), fs.readFileSync(path.join(stale, 'data.json'), 'utf8').replace('"x"', '"changed"'));
  assert.match(verifyStamp(stale).why, /data\.json changed after the reviewer submitted/);
  const swapped = await makeGate({ items, approve: ['a'] });
  fs.writeFileSync(path.join(swapped, 'a.mp4'), 'another cut');
  assert.throws(() => requireApproval({ gateDir: swapped, id: 'a', file: path.join(swapped, 'a.mp4') }), /changed after approval/);
  assert.equal(requireApproval({ gateDir: good, id: 'a', file: '/tmp/zoomed.mp4', source: path.join(good, 'a.mp4') }).item.id, 'a');
  const other = makeStamp;
  const key = fs.readFileSync(STAMP_KEY_FILE, 'utf8');
  fs.writeFileSync(STAMP_KEY_FILE, 'f'.repeat(64));
  try { assert.match(verifyStamp(good).why, /does not match/); } finally { fs.writeFileSync(STAMP_KEY_FILE, key); }
  assert.ok(other);
});

test('the chat escape hatch is loud and written down', async () => {
  const gate = await makeGate({ items: [{ id: 'a', kind: 'clip', assets: ['a.mp4'], caption: 'x' }], stamped: null });
  const cache = tmp('sm-cache-');
  const r = runNode(P('approval.mjs'), ['check', gate, 'a'], { PUBLICIST_CACHE_DIR: cache });
  assert.equal(r.status, 1); assert.match(r.stderr, /NOT APPROVED: no selections\.json/);
  const { requireApproval } = await imp('approval.mjs');
  process.env.PUBLICIST_CACHE_DIR = cache;
  requireApproval({ gateDir: gate, id: 'a', allowChat: true });
  assert.ok(fs.readdirSync(cache, { recursive: true }).some(f => String(f).endsWith('approvals-by-chat.jsonl')));
});

test('youtube: the weekly slot in the brand zone, across a clock change, one a week', async () => {
  const { nextSlot, slotConfig } = await imp('youtube.mjs');
  const cfg = slotConfig({ day: 'saturday', time: '09:00' }, 'America/Chicago');
  const s1 = nextSlot({ now: new Date('2030-03-06T12:00:00Z'), config: cfg });
  assert.equal(s1.date, '2030-03-09'); assert.equal(s1.publishAt, '2030-03-09T15:00:00.000Z');
  const s2 = nextSlot({ now: new Date('2030-03-06T12:00:00Z'), config: cfg, taken: [s1.publishAt] });
  assert.equal(s2.date, '2030-03-16'); assert.equal(s2.publishAt, '2030-03-16T14:00:00.000Z');
  assert.equal(nextSlot({ now: new Date('2030-03-09T14:30:00Z'), config: cfg }).date, '2030-03-16');
  assert.throws(() => slotConfig({ day: 'someday' }, 'UTC'), /not a day of the week/);
});

test('youtube: the request, the description, the launch pair and the swap', async () => {
  const { uploadRequest, buildDescription, launchPair, swapsDue, metaProblems } = await imp('youtube.mjs');
  const r = uploadRequest({ title: 'A title', description: 'd', publishAt: '2031-01-01T00:00:00Z', notify: true, now: Date.parse('2030-01-01') });
  assert.equal(r.body.status.privacyStatus, 'private'); assert.match(r.query, /notifySubscribers=true/);
  assert.throws(() => uploadRequest({ title: 'x', privacy: 'public', publishAt: '2031-01-01T00:00:00Z' }), /only works with private/);
  assert.throws(() => uploadRequest({ title: 'x'.repeat(101) }), /100/);
  assert.deepEqual(metaProblems({ title: 'a <b>', description: '' }), ['the title has a < or > in it; YouTube refuses those']);
  assert.equal(buildDescription('Hi.', [{ t: 5, title: 'Start' }, { t: 60, title: 'Middle' }, { t: 120, title: 'End' }]), 'Hi.\n\n0:00 Start\n1:00 Middle\n2:00 End');
  assert.equal(buildDescription('Hi.', [{ t: 0, title: 'Only' }]), 'Hi.');
  assert.equal(launchPair({ title: 'Keep', thumbnail: 'k.png' }).launch, null);
  assert.deepEqual(launchPair({ title: 'Keep', thumbnail: 'k.png', launch: { title: 'Launch', thumbnail: 'l.png' } }).launch, { title: 'Launch', thumbnail: 'l.png' });
  const ledger = [{ swap: { at: '2030-01-01T10:00:00Z' } }, { swap: { at: '2030-01-01T10:00:00Z', doneAt: 'x' } }, { swap: { at: '2031-01-01T10:00:00Z' } }, {}];
  assert.equal(swapsDue(ledger, Date.parse('2030-06-01')).length, 1);
});

test('youtube: dry runs work offline; every real send refuses without the page stamp, before any network', async () => {
  const env = brand();
  const gate = await makeGate({ items: [{ id: 'v1', kind: 'long-video', title: 'The January problem', caption: 'Show notes.', assets: ['v1.mp4'], thumbnail: 'v1.png' }, { id: 'v2', kind: 'long-video', title: 'Other', caption: 'x', assets: ['v2.mp4'] }], approve: ['v1'] });
  fs.writeFileSync(path.join(gate, 'v1.png'), 'png');
  const up = ['upload', '--client', 'acme', '--file', path.join(gate, 'v1.mp4'), '--title', 'The January problem'];
  const dry = runNode(P('youtube.mjs'), [...up, '--dry-run'], env);
  assert.equal(dry.status, 0, dry.stderr); assert.match(dry.stdout, /dry-run OK/); assert.match(dry.stdout, /"privacyStatus": "private"/);
  assert.match(runNode(P('youtube.mjs'), up, env).stderr, /needs --gate/);
  assert.match(runNode(P('youtube.mjs'), [...up, '--gate', gate, '--id', 'v2'], env).stderr, /nobody approved it/);
  assert.match(runNode(P('youtube.mjs'), ['upload', '--client', 'acme', '--file', path.join(gate, 'v2.mp4'), '--title', 't', '--gate', gate, '--id', 'v1'], env).stderr, /not a file the reviewer approved/);
  assert.match(runNode(P('youtube.mjs'), [...up, '--gate', gate, '--id', 'v1'], env).stderr, /no YouTube sign in|OAuth client/);
  const sch = runNode(P('youtube.mjs'), ['schedule', gate, '--id', 'v1', '--client', 'acme', '--dry-run'], env);
  assert.equal(sch.status, 0, sch.stderr); assert.match(sch.stdout, /the review page approved this gate/); assert.match(sch.stdout, /Saturday/);
  const forged = await makeGate({ items: [{ id: 'v1', kind: 'long-video', title: 'T', caption: 'x', assets: ['v1.mp4'] }], approve: ['v1'], stamped: 'forged' });
  assert.match(runNode(P('youtube.mjs'), ['schedule', forged, '--id', 'v1', '--client', 'acme'], env).stderr, /written or changed by hand/);
  assert.match(runNode(P('youtube.mjs'), ['make-public', 'abc', '--client', 'acme', '--gate', forged, '--id', 'v1'], env).stderr, /written or changed by hand/);
  assert.match(runNode(P('youtube.mjs'), ['thumbnail', 'abc', '--client', 'acme', '--file', path.join(gate, 'v1.png')], env).stderr, /needs --gate/);
});

test('instagram: the trial values Meta takes, the caption rules, a dry run offline, and the stamp', async () => {
  const { containerParams, pollUntilFinished } = await imp('instagram.mjs');
  assert.equal(JSON.parse(containerParams({ videoUrl: 'u', trial: 'manual' }).trial_params).graduation_strategy, 'MANUAL');
  assert.equal(JSON.parse(containerParams({ videoUrl: 'u', trial: 'automatic' }).trial_params).graduation_strategy, 'SS_PERFORMANCE');
  assert.equal(containerParams({ videoUrl: 'u' }).trial_params, undefined);
  assert.throws(() => containerParams({ videoUrl: 'u', trial: 'soon' }), /manual or automatic/);
  assert.throws(() => containerParams({ videoUrl: 'u', caption: 'See example.com https://example.com' }), /link/);
  assert.throws(() => containerParams({ videoUrl: 'u', caption: 'One — two' }), /long dash/);
  let n = 0; const r = await pollUntilFinished(async () => ({ status_code: ++n < 3 ? 'IN_PROGRESS' : 'FINISHED' }), { sleep: async () => {} });
  assert.equal(r.status_code, 'FINISHED');
  await assert.rejects(pollUntilFinished(async () => ({ status_code: 'ERROR', status: 'bad codec' }), { sleep: async () => {} }), /bad codec/);
  const gate = await makeGate({ items: [{ id: 'w', kind: 'recut', assets: ['w.mp4'], caption: 'The winner.', duration: 20 }], approve: ['w'] });
  const base = ['publish', '--client', 'acme', '--file', path.join(gate, 'w.mp4'), '--caption', 'The winner.', '--trial', 'manual'];
  const env = brand();
  const dry = runNode(P('instagram.mjs'), [...base, '--dry-run'], env);
  assert.equal(dry.status, 0, dry.stderr); assert.match(dry.stdout, /"trial_params": "\{\\"graduation_strategy\\":\\"MANUAL\\"\}"/); assert.match(dry.stdout, /dry-run OK \(trial reel, manual/);
  assert.match(runNode(P('instagram.mjs'), base, env).stderr, /needs --gate/);
  const notOk = await makeGate({ items: [{ id: 'w', kind: 'recut', assets: ['w.mp4'], caption: 'x', duration: 20 }], approve: [] });
  assert.match(runNode(P('instagram.mjs'), ['publish', '--client', 'acme', '--file', path.join(notOk, 'w.mp4'), '--caption', 'x', '--gate', notOk, '--id', 'w'], env).stderr, /nobody approved it/);
  const ok = runNode(P('instagram.mjs'), [...base, '--gate', gate, '--id', 'w'], env);
  assert.equal(ok.status, 2); assert.match(ok.stderr, /Instagram is not set up/);
});

test('reminders: only the ones due in the lead window, never twice, a missed one up to an hour late', async () => {
  const { dueReminders, reminderText } = await imp('reminders.mjs');
  const now = Date.parse('2030-01-14T15:00:00Z');
  const posts = [{ id: 'a', dueAt: '2030-01-14T15:05:00Z' }, { id: 'b', dueAt: '2030-01-14T15:30:00Z' }, { id: 'c', dueAt: '2030-01-14T14:30:00Z' }, { id: 'd', dueAt: '2030-01-14T13:30:00Z' }, { id: 'e', dueAt: '2030-01-14T15:01:00Z' }];
  assert.deepEqual(dueReminders(posts, { e: 'sent' }, now).map(p => p.id), ['a', 'c']);
  const t = reminderText({ text: 'Caption.', channelService: 'instagram', assets: [{ type: 'video', source: 'https://example.com/v.mp4' }], metadata: { firstComment: 'Comment PRICING.' } }, '2030-01-14 09:05');
  assert.match(t.title, /reel on Instagram/); assert.match(t.body, /First comment: Comment PRICING\./); assert.equal(t.url, 'https://example.com/v.mp4');
});

test('watch: failed and late posts, quiet channels, the long video slot, archive timing, each told once', async () => {
  const { postFindings, quietFinding, slotFinding, archiveDue, fresh, recordingFinding } = await imp('watch.mjs');
  const now = Date.parse('2030-01-10T15:00:00Z');
  const posts = [{ id: 'e', status: 'error', dueAt: '2030-01-09T15:00:00Z', text: 'x' }, { id: 'l', status: 'scheduled', dueAt: '2030-01-10T12:00:00Z', text: 'y' }, { id: 'ok', status: 'scheduled', dueAt: '2030-01-11T12:00:00Z', text: 'z' }];
  assert.deepEqual(postFindings('instagram', posts, now).map(f => f.key), ['err:e', 'late:l']);
  assert.equal(quietFinding('tiktok', [], now, 5, '2030-01').length, 1);
  assert.equal(quietFinding('tiktok', posts, now, 5, '2030-01').length, 0);
  const cfg = { dow: 6, hh: 9, mm: 0, tz: 'America/Chicago' };
  assert.match(slotFinding([], now, cfg, 2)[0].line, /2030-01-12/);
  assert.equal(slotFinding([{ publishAt: '2030-01-12T15:00:00Z' }], now, cfg, 2).length, 0);
  assert.equal(slotFinding([], Date.parse('2030-01-07T15:00:00Z'), cfg, 2).length, 0);
  assert.equal(archiveDue([{ gateDir: 'g', id: 'a', publishAt: '2030-01-01T00:00:00Z' }, { gateDir: 'g', id: 'b', publishAt: '2030-01-09T00:00:00Z' }], {}, now, 7).length, 1);
  assert.equal(recordingFinding(now - 9 * 86400e3, now, 8, '2030-01-01').length, 1);
  const f = [{ key: 'a', line: 'A' }, { key: 'b', line: 'B' }];
  assert.deepEqual(fresh(f, ['a']).news.map(x => x.key), ['b']);
});

test('intake: finished takes only, new ones only, inside the window; archive keeps finals and cleans only its own folders', async () => {
  const L = await imp('intake.mjs');
  const tz = 'America/Chicago';
  const start = Date.parse('2030-01-14T16:00:00Z') / 1000;
  const rows = [
    { name: '2030-01-14 10-00-00.mkv', size: 9e9, mtime: start + 1800 }, { name: '2030-01-14 10-00-00.mp4', size: 9e9, mtime: start + 1800 },
    { name: '2030-01-14 11-00-00.mkv', size: 1e9, mtime: start + 3700 },
    { name: '2030-01-14 12-00-00.mp4', size: 5e7, mtime: start + 7400 },
    { name: 'notes.txt', size: 1, mtime: start },
    { name: 'phone clip.mov', size: 3e9, mtime: start + 9000, seconds: 900 },
  ];
  const takes = L.describeTakes(rows, { now: start + 20000, tz });
  assert.deepEqual(takes.map(t => [t.name, t.kind]), [['2030-01-14 10-00-00.mp4', 'ready'], ['2030-01-14 11-00-00.mp4', 'recording'], ['2030-01-14 12-00-00.mp4', 'skipped'], ['phone clip.mov', 'ready']]);
  assert.equal(L.describeTakes(rows, { now: start + 1850, tz })[0].kind, 'recording');
  assert.deepEqual(L.newTakes(takes, start + 60).map(t => t.name), ['2030-01-14 11-00-00.mp4', '2030-01-14 12-00-00.mp4', 'phone clip.mov']);
  assert.throws(() => L.newTakes(takes, null), /no high water mark/);
  assert.equal(L.inWindow(new Date('2030-01-15T04:00:00Z'), { start: '21:00', end: '07:00', tz }), true);
  assert.equal(L.inWindow(new Date('2030-01-14T18:00:00Z'), { start: '21:00', end: '07:00', tz }), false);
  assert.deepEqual(L.resumeOffset(100, 300), { offset: 100, remaining: 200, done: false });
  assert.throws(() => L.resumeOffset(400, 300), /not the same file/);
  const cache = tmp('sm-arch-');
  const plan = L.archivePlan({ title: 'Ep: 12/ The plan', fullFile: '/videos/long.mp4', clips: ['/videos/c1.mp4'], work: [path.join(cache, 'frames'), '/videos/raw.mov', '/videos/long.mp4'] },
    { gateDir: '/g', finalsDir: '/finals', date: '2030-01-18', deletableRoots: [cache] });
  assert.equal(plan.dest, '/finals/2030-01-18 Ep 12 The plan');
  assert.deepEqual(plan.copies.map(c => c.from), ['/videos/long.mp4', '/videos/c1.mp4']);
  assert.deepEqual(plan.del.map(d => d.path), [path.join(cache, 'frames')]);
  assert.deepEqual(plan.keep.map(k => k.path), ['/videos/raw.mov', '/videos/long.mp4']);
  const { fillCommand } = await imp('intake.mjs');
  assert.equal(fillCommand('edit --file {file} --client {slug}', { file: "/a b/it's.mp4", slug: 'acme' }), `edit --file '/a b/it'\\''s.mp4' --client 'acme'`);
  assert.match(runNode(P('intake.mjs'), ['run', '--client', 'acme'], brand()).stdout, /intake is off/);
});

test('schedule-jobs: labels, launchd plists, crontab lines, the brand switch, and nothing installed by a print', async () => {
  const { buildJobs, isWanted, localTimes, cronLine, JOBS } = await import(path.join(ROOT, 'modules', 'loops', 'schedule-jobs.mjs'));
  const { loadProject } = await import(path.join(ROOT, 'lib', 'env.mjs'));
  const p = await loadProject('example');
  const on = { ...p, data: { ...p.data, modules: { ...p.data.modules, trials: true, intake: true }, jobs: { auto: true, trials: false } } };
  const jobs = buildJobs(on, { platform: 'darwin', node: '/usr/local/bin/node', localTz: 'America/Chicago' });
  assert.ok(jobs.every(j => j.label === `com.publicist.example.${j.job}`));
  assert.deepEqual(jobs.filter(j => j.wanted).map(j => j.job).sort(), ['auto', 'intake']);
  assert.equal(isWanted(p, JOBS.find(j => j.job === 'intake')), false);
  const cl = jobs.find(j => j.job === 'cliploop');
  assert.deepEqual(cl.times, [{ Hour: 6, Minute: 15 }, { Hour: 13, Minute: 0 }]);
  assert.match(cl.plist, /<key>StartCalendarInterval<\/key>/); assert.match(cl.plist, /--client<\/string>\n {4}<string>example/);
  assert.match(jobs.find(j => j.job === 'intake').plist, /<integer>900<\/integer>/);
  const own = buildJobs({ ...p, data: { ...p.data, loops: { clip_loop: { run_times: ['05:00'] } } } }, { platform: 'darwin', node: '/n', localTz: 'America/Chicago' });
  assert.deepEqual(own.find(j => j.job === 'cliploop').times, [{ Hour: 5, Minute: 0 }]);
  assert.deepEqual(localTimes(['06:15'], 'America/Chicago', 'America/New_York', new Date('2030-01-14T12:00:00Z')), [{ Hour: 7, Minute: 15 }]);
  assert.match(cronLine({ args: ['/n', '/s'], when: { every: 2 }, logFile: '/l' }), /^\*\/2 \* \* \* \* '\/n' '\/s' >> '\/l' 2>&1$/);
  assert.match(cronLine({ args: ['/n'], when: { at: [] }, times: [{ Hour: 6, Minute: 15 }, { Hour: 13, Minute: 15 }], logFile: '/l' }), /^15 6,13 \* \* \* /);
  if (process.platform === 'darwin') {
    const f = path.join(tmp('sm-plist-'), 'job.plist'); fs.writeFileSync(f, cl.plist);
    assert.equal(spawnSync('/usr/bin/plutil', ['-lint', f], { encoding: 'utf8' }).status, 0);
  }
  const before = fs.existsSync(path.join(process.env.HOME, 'Library', 'LaunchAgents')) ? fs.readdirSync(path.join(process.env.HOME, 'Library', 'LaunchAgents')).filter(f => f.includes('publicist.acme')).length : 0;
  const pr = runNode('modules/loops/schedule-jobs.mjs', ['print', '--client', 'acme'], brand('jobs:\n  watch: true\n'));
  assert.equal(pr.status, 0, pr.stderr); assert.match(pr.stdout, /com\.publicist\.acme\.watch/);
  const after = fs.existsSync(path.join(process.env.HOME, 'Library', 'LaunchAgents')) ? fs.readdirSync(path.join(process.env.HOME, 'Library', 'LaunchAgents')).filter(f => f.includes('publicist.acme')).length : 0;
  assert.equal(after, before, 'print installs nothing');
});

test('the throwaway stamp key is the one in use (never the real one)', () => {
  assert.equal(cleanEnv().PUBLICIST_STAMP_KEY_FILE, STAMP_KEY_FILE);
  assert.ok(!STAMP_KEY_FILE.includes('.config'));
});
