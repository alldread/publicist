// Podcast publishing: help, dry runs, the approval refusals, release timing, the pointer, the autopilot states.
// No keys, no network: node --test modules/publish/tests/podcast.test.mjs
import { ROOT, tmp, runNode, makeGate } from './helpers.mjs';   // first: sets a throwaway stamp key and env
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

const P = name => `modules/publish/podcast/${name}`;

/** A throwaway brand "acme": the example brand, its podcast block changed by extra. */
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
    const r = runNode(P(f), ['--help']);
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
    assert.match(r.stdout + r.stderr, /usage/i, f);
  }
});

test('captivate publish --dry-run works offline with no key and cleans the title', () => {
  const b = brandHome();
  const gate = tmp('sm-pod-file-'); const mp3 = path.join(gate, 'ep.mp3'); fs.writeFileSync(mp3, Buffer.alloc(2048));
  const r = runNode(P('captivate.mjs'), ['publish', '--client', 'acme', '--file', mp3, '--title', 'E12 Pricing without panic', '--number', '12', '--description-file', notesFile(), '--dry-run'], b.env);
  assert.equal(r.status, 0, r.stderr);
  const shown = JSON.parse(r.stdout.slice(0, r.stdout.lastIndexOf('}') + 1));
  assert.equal(shown.episode.title, 'Pricing without panic');
  assert.equal(shown.episode.status, 'Draft');
  assert.equal(shown.episode.summary, 'Why discounts cost a whole season.');
  assert.match(shown.show, /not set/);
  assert.match(r.stdout, /dry-run OK/);
  const u = runNode(P('captivate.mjs'), ['update', 'abc123', '--client', 'acme', '--status', 'Published', '--dry-run'], b.env);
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
  const check = (gate, re) => { const r = runNode(P('captivate.mjs'), args(gate), b.env); assert.equal(r.status, 1); assert.match(r.stderr, re); assert.doesNotMatch(r.stderr, /missing key/); };
  check(await makeGate({ items: [episode()], stamped: null }), /no selections\.json/);
  check(await makeGate({ items: [episode()], approve: ['ep12'], stamped: 'forged' }), /does not match/);
  check(await makeGate({ items: [episode()], reject: ['ep12'] }), /not approved .*rejected/);
  // approved, but a different file than the one approved
  const g = await makeGate({ items: [episode()], approve: ['ep12'] });
  const other = path.join(tmp('sm-pod-other-'), 'ep12-audio.mp3'); fs.writeFileSync(other, 'not the approved file');
  const r = runNode(P('captivate.mjs'), ['publish', '--client', 'acme', '--file', other, '--title', 'E12', '--number', '12', '--description-file', notesFile(), '--gate', g, '--id', 'ep12'], b.env);
  assert.equal(r.status, 1); assert.match(r.stderr, /not a file the reviewer approved/);
  // approved and the right file: the approval passes and it stops at the missing key, still before the network
  const ok = runNode(P('captivate.mjs'), args(g), b.env);
  assert.equal(ok.status, 1); assert.match(ok.stderr, /missing key: CAPTIVATE_USER_ID/);
  // an update (how the release publishes) needs the approval too
  const up = runNode(P('captivate.mjs'), ['update', 'abc', '--client', 'acme', '--status', 'Published'], b.env);
  assert.equal(up.status, 1); assert.match(up.stderr, /needs --gate/);
});

test('release gate builds an episode item; stage refuses without approval and dry runs offline', async () => {
  const b = brandHome({ youtube: { enabled: false } });
  const src = tmp('sm-pod-src-');
  const mp3 = path.join(src, 'ep.mp3'); fs.writeFileSync(mp3, Buffer.alloc(1024));
  const qc = path.join(src, 'qc.md'); fs.writeFileSync(qc, '# QC\n\nEdges checked. Nothing cut.\n');
  const gateDir = path.join(tmp('sm-pod-gate-'), 'gate');
  const g = runNode(P('release.mjs'), ['gate', gateDir, '--client', 'acme', '--id', 'ep12', '--number', '12', '--title', 'E12 Pricing without panic', '--notes', notesFile(), '--audio', mp3, '--qc', qc, '--now', '2030-01-14T12:00:00-06:00'], b.env);
  assert.equal(g.status, 0, g.stderr);
  const data = JSON.parse(fs.readFileSync(path.join(gateDir, 'data.json'), 'utf8'));
  const it = data.creatives[0];
  assert.equal(it.kind, 'episode'); assert.equal(it.number, 12); assert.deepEqual(it.assets, ['ep12-audio.mp3']);
  assert.equal(it.releaseAt, '2030-01-15T07:00:00-06:00');                        // the next Tuesday, 7 AM in the brand's zone
  assert.ok(fs.existsSync(path.join(gateDir, 'ep12-audio.mp3')) && fs.existsSync(path.join(gateDir, 'qc-report.md')) && fs.existsSync(path.join(gateDir, 'index.html')));
  const refused = runNode(P('release.mjs'), ['stage', '--client', 'acme', '--gate', gateDir, '--id', 'ep12'], b.env);
  assert.equal(refused.status, 1); assert.match(refused.stderr, /no selections\.json/);
  const dry = runNode(P('release.mjs'), ['stage', '--client', 'acme', '--gate', gateDir, '--id', 'ep12', '--dry-run', '--now', '2030-01-14T12:00:00-06:00'], b.env);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Captivate \(dry run\): dry-run OK/);
  assert.match(dry.stdout, /would be queued for Tue, Jan 15/);
  assert.ok(!fs.existsSync(path.join(b.cache, 'acme', 'state', 'podcast-release.json')), 'a dry run writes no queue');
});

test('release timing: the brand\'s weekday and time in its own zone, one per release day, holds and the daily cap', async () => {
  const { podcastConfig, releaseIso, nextDate, respace, dueNow, releaseDayAfter } = await import('../podcast/release.mjs');
  const cfg = podcastConfig({ slug: 'x', data: { posting: { timezone: 'America/Chicago' }, podcast: { release: { weekday: 'tuesday', time: '07:00' } } } });
  assert.equal(releaseIso('2030-01-15', cfg), '2030-01-15T07:00:00-06:00');
  assert.equal(releaseIso('2030-03-12', cfg), '2030-03-12T07:00:00-05:00');       // after the clocks change
  assert.equal(releaseDayAfter('2030-01-15', cfg), '2030-01-22');
  const at = s => Date.parse(s);
  const empty = { paused: false, items: [] };
  assert.equal(nextDate(empty, cfg, at('2030-01-15T06:00:00-06:00')), '2030-01-15'); // release day, before the time: today
  assert.equal(nextDate(empty, cfg, at('2030-01-15T07:30:00-06:00')), '2030-01-22'); // too late: next week
  assert.equal(nextDate(empty, cfg, at('2030-01-13T10:00:00-06:00')), '2030-01-15');
  assert.equal(nextDate({ items: [{ ep: 1, status: 'queued', releaseOn: '2030-01-22' }] }, cfg, at('2030-01-13T10:00:00-06:00')), '2030-01-29');
  const q = respace({ lastReleaseOn: '2030-01-22', items: [{ ep: 2, status: 'queued', releaseOn: '2030-01-22' }, { ep: 3, status: 'queued', releaseOn: '2030-01-22' }] }, cfg);
  assert.deepEqual(q.items.map(i => i.releaseOn), ['2030-01-29', '2030-02-05']);  // a held backlog never goes out at once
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
  const early = runNode(P('release.mjs'), ['run', '--client', 'acme', '--dry-run', '--now', '2030-01-15T06:00:00-06:00'], b.env);
  assert.equal(early.status, 0, early.stderr); assert.match(early.stdout, /nothing due/);
  const due = runNode(P('release.mjs'), ['run', '--client', 'acme', '--dry-run', '--now', '2030-01-15T07:05:00-06:00'], b.env);
  assert.equal(due.status, 0, due.stderr); assert.match(due.stdout, /dry run: would publish on Captivate/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(state, 'podcast-release.json'), 'utf8')), q);
  const list = runNode(P('release.mjs'), ['list', '--client', 'acme'], b.env);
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
  const r = runNode(P('latest.mjs'), ['run', '--client', 'acme', '--from', f, '--dry-run'], b.env);
  assert.equal(r.status, 0, r.stderr);
  const p = JSON.parse(r.stdout);
  assert.equal(p.episode_number, 11); assert.equal(p.links.apple, 'https://example.com/podcast/apple');
  assert.equal(p.youtube_public, false); assert.match(p.links.youtube, /youtube\.com\/@alexsample/);
  assert.ok(!fs.existsSync(path.join(b.cache, 'acme', 'podcast', 'latest-episode.json')), 'a dry run writes nothing');
});

test('autopilot: off by default; each state leads to the right step; staging only after a stamped approval', async () => {
  const off = brandHome();
  const t = runNode(P('autopilot.mjs'), ['tick', '--client', 'acme'], off.env);
  assert.equal(t.status, 0, t.stderr); assert.match(t.stdout, /off for acme/);
  const { nextStep, REMIND_AFTER_H } = await import('../podcast/autopilot.mjs');
  const now = Date.parse('2030-01-15T10:00:00Z'), H = 3600000;
  assert.equal(nextStep({ phase: 'idle' }, { now }).do, 'check');
  assert.equal(nextStep({ phase: 'idle', lastCheck: new Date(now - 2 * H).toISOString() }, { now }).do, 'wait');
  assert.equal(nextStep({ phase: 'idle', lastCheck: new Date(now - 2 * H).toISOString() }, { now, force: true }).do, 'check');
  const review = { phase: 'review', readyAt: new Date(now - H).toISOString() };
  assert.equal(nextStep(review, { now, gateStamp: { ok: false, why: 'no selections.json' } }).do, 'wait');
  assert.equal(nextStep(review, { now, gateStamp: { ok: false, why: 'the stamp does not match' } }).do, 'wait');   // a hand written file stages nothing
  assert.equal(nextStep(review, { now, gateStamp: { ok: true, approved: true } }).do, 'stage');
  assert.equal(nextStep(review, { now, gateStamp: { ok: true, approved: false } }).do, 'drop');
  assert.equal(nextStep({ ...review, readyAt: new Date(now - (REMIND_AFTER_H + 1) * H).toISOString() }, { now, gateStamp: null }).do, 'remind');

  // a real brand with the autopilot on, waiting on a stamped gate: a dry tick says it would stage
  const on = brandHome({ autopilot: { enabled: true } });
  const gate = await makeGate({ items: [episode()], approve: ['ep12'] });
  const st = path.join(on.cache, 'acme', 'state'); fs.mkdirSync(st, { recursive: true });
  fs.writeFileSync(path.join(st, 'podcast-autopilot.json'), JSON.stringify({ phase: 'review', gateDir: gate, id: 'ep12', readyAt: new Date().toISOString() }));
  const d = runNode(P('autopilot.mjs'), ['tick', '--client', 'acme', '--dry-run'], on.env);
  assert.equal(d.status, 0, d.stderr); assert.match(d.stdout, /review -> stage/);
  const forged = await makeGate({ items: [episode()], approve: ['ep12'], stamped: 'forged' });
  fs.writeFileSync(path.join(st, 'podcast-autopilot.json'), JSON.stringify({ phase: 'review', gateDir: forged, id: 'ep12', readyAt: new Date().toISOString() }));
  assert.match(runNode(P('autopilot.mjs'), ['tick', '--client', 'acme', '--dry-run'], on.env).stdout, /review -> wait: the stamp .*does not match/);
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
