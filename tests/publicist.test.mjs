import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = name => path.join(ROOT, 'scripts', name);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cw-test-'));
const STAMP_KEY_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-stamp-')), 'review-stamp.key');
process.env.PUBLICIST_STAMP_KEY_FILE = STAMP_KEY_FILE;
const { makeStamp } = await import(path.join(ROOT, 'modules', 'publish', 'approval.mjs'));
const cleanEnv = (extra = {}) => ({ PATH: process.env.PATH, HOME: process.env.HOME, PUBLICIST_ENV: path.join(os.tmpdir(), 'cw-no-such-env-file'), PUBLICIST_STAMP_KEY_FILE: STAMP_KEY_FILE, ...extra });
const run = (script, args, env = {}) => spawnSync(process.execPath, [S(script), ...args], { encoding: 'utf8', env: cleanEnv(env) });

test('every script answers --help without a key', () => {
  for (const f of ['buffer-push.mjs', 'buffer-cli.mjs', 'caption-lint.mjs', 'catalog-coaching.mjs', 'catalog-episodes.mjs', 'clip-master.mjs', 'coaching-clip.mjs', 'doctor.mjs',
    'drive-archive.mjs', 'gate.mjs', 'ig-render.mjs', 'new-project.mjs', 'podcast-clip.mjs', 'review-server.mjs', 'riverside.mjs', 'schedule.mjs',
    'supabase-gc.mjs', 'tight-edl.mjs', 'transcribe-words.mjs', 'vimeo.mjs', 'week-auto.mjs', 'week-push.mjs']) {
    const r = run(f, ['--help']);
    assert.equal(r.status, 0, `${f} --help exited ${r.status}: ${r.stderr}`);
    assert.match(r.stdout + r.stderr, /usage/i, `${f} --help prints usage`);
  }
});

test('scripts that need a key say which NAME is missing and stop', () => {
  for (const [f, args, name] of [['riverside.mjs', ['list'], 'RIVERSIDE_API_KEY'], ['vimeo.mjs', ['list'], 'VIMEO_ACCESS_TOKEN'], ['supabase-gc.mjs', ['--dry-run'], 'SUPABASE_URL']]) {
    const r = run(f, args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, new RegExp(`missing key: ${name}`));
  }
});

test('the example project loads and names variables, never values', async () => {
  const { loadProject, projectKey, projectGet } = await import(path.join(ROOT, 'lib', 'env.mjs'));
  const p = await loadProject('example');
  assert.equal(p.data.slug, 'example');
  assert.equal(projectGet(p, 'posting.timezone'), 'America/Chicago');
  assert.equal(projectGet(p, 'channels.instagram.buffer_channel_env'), 'BUFFER_CH_EXAMPLE_INSTAGRAM');
  assert.equal(projectKey(p, 'channels.instagram.buffer_channel_env'), '');
  assert.ok(fs.existsSync(p.path('ledger')));
  const raw = fs.readFileSync(path.join(p.dir, 'brand.yaml'), 'utf8');
  for (const m of raw.matchAll(/_env:\s*(\S+)/g)) assert.match(m[1], /^[A-Z][A-Z0-9_]*$/, `${m[0]} is a variable name`);
});

test('a project field that holds a value instead of a variable name is refused', async () => {
  const { projectKey } = await import(path.join(ROOT, 'lib', 'env.mjs'));
  assert.throws(() => projectKey({ slug: 'x', data: { a: { id_env: '123abc' } } }, 'a.id_env'), /NAME of an env variable/);
});

test('schedule: offsets follow daylight saving', async () => {
  const { offsetAt } = await import(S('schedule.mjs'));
  assert.equal(offsetAt('America/Chicago', '2030-01-15', '09:00'), '-06:00');
  assert.equal(offsetAt('America/Chicago', '2030-07-15', '09:00'), '-05:00');
  assert.equal(offsetAt('America/Los_Angeles', '2030-03-11', '09:00'), '-07:00');
  assert.equal(offsetAt('Europe/London', '2030-01-15', '09:00'), '+00:00');
  assert.equal(offsetAt('Asia/Kolkata', '2030-01-15', '09:00'), '+05:30');
});

test('schedule: one post a day, text clip clip, Sundays skipped, extras dated last', async () => {
  const { build } = await import(S('schedule.mjs'));
  const items = [
    ...['c1', 'c2', 'c3', 'c4', 'c5'].map(id => ({ id, kind: 'clip' })),
    ...['t1', 't2', 't3'].map(id => ({ id, kind: 'ig-image' })),
  ];
  const out = build({ items, order: ['text', 'clip', 'clip'], tz: 'America/Chicago', time: '09:00', skip: ['sunday'], start: '2030-01-11', maxDays: 6 });
  assert.deepEqual(out.scheduled.map(s => s.id), ['t1', 'c1', 'c2', 't2', 'c3', 'c4']);
  assert.deepEqual(out.scheduled.map(s => s.date), ['2030-01-11', '2030-01-12', '2030-01-14', '2030-01-15', '2030-01-16', '2030-01-17']);
  assert.equal(new Set(out.scheduled.map(s => s.date)).size, out.scheduled.length, 'never two posts on one day');
  assert.ok(out.scheduled.every(s => s.when.endsWith('T09:00:00-06:00')));
  assert.deepEqual(out.extras.map(x => x.id), ['t3', 'c5']);
  assert.ok(out.extras.every(x => x.when === out.scheduled.at(-1).when), 'extras are dated for the last scheduled day');
});

test('schedule: a batch with no text posts still gets a day each and says so', async () => {
  const { build } = await import(S('schedule.mjs'));
  const out = build({ items: [{ id: 'a', kind: 'clip' }, { id: 'b', kind: 'clip' }], order: ['text', 'clip', 'clip'], tz: 'UTC', time: '09:00', skip: [], start: '2030-01-01', maxDays: null });
  assert.equal(out.scheduled.length, 2);
  assert.match(out.notes.join(' '), /ran out of text posts/);
});

test('schedule: the command line prints a calendar for the example project', () => {
  const r = run('schedule.mjs', ['--client', 'example', '--clips', '4', '--text', '2', '--start', '2030-01-11', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.timezone, 'America/Chicago');
  assert.equal(out.scheduled.length, 6);
  assert.deepEqual(out.scheduled.slice(0, 3).map(s => s.slot), ['text', 'clip', 'clip']);
});

test('buffer-push --dry-run: checks the payload with no key, uploads nothing, hides the channel id', () => {
  const dir = tmp();
  const clip = path.join(dir, 'clip.mp4'); fs.writeFileSync(clip, 'not a real video');
  const r = run('buffer-push.mjs', ['--client', 'example', '--channel', 'instagram', '--type', 'reel', '--text', 'A caption.', '--media', clip,
    '--when', '2030-01-15T09:00:00-06:00', '--auto', '--first-comment', 'Comment PODCAST and I will send you the newest episode.', '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /dry-run OK \(auto publish @ 2030-01-15T09:00:00-06:00/);
  const payload = JSON.parse(r.stdout.slice(0, r.stdout.lastIndexOf('}') + 1));
  assert.equal(payload.saveToDraft, false);
  assert.equal(payload.metadata.instagram.type, 'reel');
  assert.equal(payload.metadata.instagram.firstComment, 'Comment PODCAST and I will send you the newest episode.');
  assert.match(payload.assets[0].video.url, /would upload clip\.mp4/);
  assert.match(payload.channelId, /^<channel id/);
});

test('buffer-push: the rules it enforces', () => {
  const base = ['--client', 'example', '--channel', 'instagram', '--text', 'x', '--dry-run'];
  assert.match(run('buffer-push.mjs', base).stderr, /need --when/);
  assert.match(run('buffer-push.mjs', [...base, '--when', 'tomorrow 9am']).stderr, /not ISO 8601/);
  assert.match(run('buffer-push.mjs', [...base, '--when', '2030-01-15T09:00:00']).stderr, /not ISO 8601/);
  assert.match(run('buffer-push.mjs', [...base, '--when', '2030-01-15T09:00:00-06:00']).stderr, /needs --media/);
  assert.match(run('buffer-push.mjs', ['--client', 'example', '--channel', 'youtube', '--text', 'x', '--media', 'https://example.com/a.mp4', '--when', '2030-01-15T09:00:00-06:00', '--dry-run']).stderr, /needs --title/);
  assert.match(run('buffer-push.mjs', ['--client', 'example', '--channel', 'pinterest', '--text', 'x', '--when', '2030-01-15T09:00:00-06:00', '--dry-run']).stderr, /has no channel "pinterest"/);
  assert.match(run('buffer-push.mjs', [...base, '--when', '2030-01-15T09:00:00-06:00', '--media', 'https://example.com/a.png', '--auto', '--notify']).stderr, /cannot be used together/);
  const draft = run('buffer-push.mjs', ['--client', 'example', '--channel', 'facebook', '--text', 'x', '--media', 'https://example.com/a.png', '--when', '2030-01-15T09:00:00-06:00', '--dry-run']);
  assert.equal(JSON.parse(draft.stdout.slice(0, draft.stdout.lastIndexOf('}') + 1)).saveToDraft, true);
  const notify = run('buffer-push.mjs', ['--client', 'example', '--channel', 'instagram', '--type', 'carousel', '--text', 'x', '--media', 'https://example.com/a.png', '--media', 'https://example.com/b.png', '--when', '2030-01-15T09:00:00-06:00', '--notify', '--dry-run']);
  const np = JSON.parse(notify.stdout.slice(0, notify.stdout.lastIndexOf('}') + 1));
  assert.equal(np.schedulingType, 'notification'); assert.equal(np.metadata.instagram.type, 'post'); assert.equal(np.assets.length, 2);
  const yt = run('buffer-push.mjs', ['--client', 'example', '--channel', 'youtube', '--title', 'A title', '--text', 'x', '--media', 'https://example.com/a.mp4', '--when', '2030-01-15T09:00:00-06:00', '--auto', '--dry-run']);
  assert.equal(JSON.parse(yt.stdout.slice(0, yt.stdout.lastIndexOf('}') + 1)).metadata.youtube.categoryId, '27');
});

test('buffer-push without --dry-run and without a key refuses', () => {
  const r = run('buffer-push.mjs', ['--channel', 'instagram', '--text', 'x', '--media', 'https://example.com/a.png', '--when', '2030-01-15T09:00:00-06:00']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown channel|BUFFER_API_KEY/);
});

test('gate: init, check and read', () => {
  const dir = path.join(tmp(), 'gate2');
  assert.equal(spawnSync(process.execPath, [S('gate.mjs'), 'init', dir], { encoding: 'utf8' }).status, 0);
  assert.ok(fs.existsSync(path.join(dir, 'index.html')));
  const g = (...a) => spawnSync(process.execPath, [S('gate.mjs'), ...a], { encoding: 'utf8' });

  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ mode: 'creative', client: 'Alex Sample', dateline: 'Week of 2030-01-07', creatives: [] }));
  const none = g('read', dir);
  assert.equal(none.status, 2);
  assert.match(none.stderr, /NO SELECTIONS/);

  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ mode: 'creative', client: 'Alex Sample', dateline: 'Week of 2030-01-07', creatives: [
    { id: 'c1', kind: 'clip', assets: ['c1.mp4'], caption: 'A caption.', captionShape: 'line' },
    { id: 'r1', kind: 'clip', assets: ['r1.mp4'], caption: '', captionShape: 'essay', defaultTime: '2030-01-08T09:00' },
    { id: 'c1', kind: 'video', assets: [], caption: 'x', captionShape: 'line' },
  ] }));
  const bad = g('check', dir);
  assert.equal(bad.status, 1);
  for (const want of [/asset "c1\.mp4" is not in the gate folder/, /a clip needs duration/, /a clip needs scorecard/, /the caption is empty/, /captionShape must be one of/,
    /no posting time at this gate/, /id "c1" is used twice/, /kind must be one of/, /qc-report\.md is missing/]) assert.match(bad.stderr, want);

  for (const f of ['c1.mp4', 's1.png']) fs.writeFileSync(path.join(dir, f), 'x');
  fs.writeFileSync(path.join(dir, 'qc-report.md'), '# check\n');
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ mode: 'creative', client: 'Alex Sample', dateline: 'Week of 2030-01-07', creatives: [
    { id: 'c1', kind: 'clip', assets: ['c1.mp4'], caption: 'A caption.', captionShape: 'line', duration: 27, scorecard: { c: 5, u: 4, e: 4, conf: 86 } },
    { id: 's1', kind: 'ig-image', assets: ['s1.png'], caption: 'Another.', captionShape: 'question' },
    { id: 's2', kind: 'ig-image', assets: ['s1.png'], caption: 'Third.', captionShape: 'word' },
  ] }));
  assert.equal(g('check', dir).status, 0);

  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify({ mode: 'creative', approved: [{ id: 'c1', caption: 'Edited.', channel: 'instagram', magnet: null }], rejected: ['s1'], fixes: [], submittedAt: '2030-01-07T18:00:00Z' }));
  const read = g('read', dir, '--json');
  assert.equal(read.status, 0, read.stderr);
  const sel = JSON.parse(read.stdout);
  assert.deepEqual(sel.approved.map(a => a.id), ['c1']);
  assert.equal(sel.approved[0].caption, 'Edited.');
  assert.deepEqual(sel.undecided, ['s2']);

  spawnSync(process.execPath, [S('gate.mjs'), 'init', dir]);
  assert.ok(!fs.existsSync(path.join(dir, 'selections.json')));
});

test('new-project: starts a client folder with renamed variable names and an empty ledger', () => {
  const home = tmp();
  const r = run('new-project.mjs', ['harbor-dental', '--name', 'Harbor Dental'], { PUBLICIST_HOME: home });
  assert.equal(r.status, 0, r.stderr);
  const dir = path.join(home, 'projects', 'harbor-dental');
  const yaml = fs.readFileSync(path.join(dir, 'brand.yaml'), 'utf8');
  assert.match(yaml, /^slug: harbor-dental/m);
  assert.match(yaml, /^name: "Harbor Dental"/m);
  assert.match(yaml, /BUFFER_CH_HARBOR_DENTAL_INSTAGRAM/);
  assert.match(yaml, /RIVERSIDE_STUDIO_ID_HARBOR_DENTAL/);
  assert.doesNotMatch(yaml, /_EXAMPLE/);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'ledger.md'), 'utf8'), /2030-/);
  assert.ok(fs.existsSync(path.join(dir, 'voice.md')));
  assert.match(r.stdout, /BUFFER_CH_HARBOR_DENTAL_INSTAGRAM=/);
  const s = run('schedule.mjs', ['--client', 'harbor-dental', '--clips', '2', '--text', '1', '--start', '2030-01-11', '--json'], { PUBLICIST_HOME: home });
  assert.equal(s.status, 0, s.stderr);
  assert.equal(run('new-project.mjs', ['harbor-dental'], { PUBLICIST_HOME: home }).status, 1);
  assert.equal(run('new-project.mjs', ['Bad Slug'], { PUBLICIST_HOME: home }).status, 1);
});

test('tight-edl (engine none): cuts written stutters and long pauses, refuses a long bars hook', () => {
  const dir = tmp(); const probes = path.join(dir, 'probes'), out = path.join(dir, 'out'); fs.mkdirSync(probes);
  const words = []; let t = 10;
  for (const w of 'I check the the cost first you know then I set the price'.split(' ')) { words.push({ word: w, start: +t.toFixed(2), end: +(t + 0.25).toFixed(2) }); t += 0.3; if (w === 'first') t += 1.2; }
  fs.writeFileSync(path.join(probes, 'p1.words.json'), JSON.stringify(words));
  const plan = { 'c-cost': { probe: 'p1', src: '/tmp/none.mp4', hook: 'Know your cost. *Then price it.*', cuts: [[9.8, 6]], frame: 'bars' } };
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan));
  const r = run('tight-edl.mjs', [path.join(dir, 'plan.json'), probes, out, path.join(dir, 'render.sh'), '--client', 'example', '--engine', 'none']);
  assert.equal(r.status, 0, r.stderr);
  const kept = JSON.parse(fs.readFileSync(path.join(out, 'c-cost.words.clip.json'), 'utf8')).map(w => w.word.trim());
  assert.deepEqual(kept, 'I check the cost first then I set the price'.split(' '));
  const edl = JSON.parse(fs.readFileSync(path.join(out, 'c-cost.tight.edl.json'), 'utf8'));
  assert.ok(edl.cuts.length >= 2, 'the long pause split the clip');
  assert.ok(edl.duration < 4.5, `tightened to ${edl.duration}s`);
  const sh = fs.readFileSync(path.join(dir, 'render.sh'), 'utf8');
  assert.match(sh, /coaching-clip\.mjs" --src "\/tmp\/none\.mp4" --client example/);
  assert.match(sh, /--frame bars/);
  assert.match(sh, /clip-master\.mjs/);
  assert.doesNotMatch(sh, /filler-words\.py/, 'engine none needs no python');

  plan['c-cost'].hook = 'This hook is far too long for the *bars look* to carry';
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan));
  const bad = run('tight-edl.mjs', [path.join(dir, 'plan.json'), probes, out, path.join(dir, 'render.sh'), '--engine', 'none']);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /the bars look allows 6/);
});

test('coaching-clip refuses a long bars hook before any work', () => {
  const r = run('coaching-clip.mjs', ['--src', '/tmp/none.mp4', '--start', '0', '--dur', '5', '--frame', 'bars', '--hook', 'one two three four five six seven']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /the bars look allows 6/);
});

test('nothing in the repository looks like a secret, an id or a home folder path', () => {
  const bad = [new RegExp('s' + 'k-[A-Za-z0-9]{20,}'), new RegExp('ey' + 'J[A-Za-z0-9_-]{20,}'), new RegExp('supabase' + '\\.co\\b'), new RegExp('drive\\.google' + '\\.com'),
    new RegExp('@' + 'gmail'), new RegExp('/' + 'Users/[a-z]+/'), /\b[0-9a-f]{32,}\b/, /[A-Za-z0-9+/]{48,}={0,2}/];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.name === 'node_modules' || e.name === '.git') ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of walk(ROOT)) {
    if (/package-lock\.json$/.test(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const re of bad) assert.doesNotMatch(text, re, `${path.relative(ROOT, f)} matches ${re}`);
  }
});

const POSTING = { timezone: 'America/Chicago', time: '09:00', skip_days: ['sunday'], calendar_order: ['text', 'clip', 'clip'], clip_channels: ['instagram', 'facebook', 'youtube'], facebook_link: 'https://example.com' };
const CHANNELS = { instagram: {}, facebook: {}, youtube: {}, tiktok: {} };
const MAGNETS = [
  { id: 'pricing', label: 'The seasonal pricing worksheet', keyword: 'PRICING', landing_url: 'https://example.com/pricing-worksheet', cta_lines: ['Comment PRICING and I will send you the worksheet I use.', 'The worksheet is free. Comment PRICING.'] },
  { id: 'podcast', label: 'Newest podcast episode', keyword: 'PODCAST', landing_url: 'https://example.com/podcast', cta_lines: ['Comment PODCAST and I will send you the newest episode.'] },
];
const clip = (id, extra = {}) => ({ id, kind: 'clip', assets: [`${id}.mp4`], caption: `Caption for ${id}.`, captionShape: 'line', duration: 24, ytTitle: `Title ${id}`, channel: 'instagram', ...extra });
const image = (id, extra = {}) => ({ id, kind: 'ig-image', assets: [`${id}.png`], caption: `Caption for ${id}.`, captionShape: 'line', channel: 'instagram', ...extra });
const approve = (...ids) => ({ approved: ids.map(id => ({ id, caption: '', channel: 'instagram' })), _submitted: { via: 'review-server' } });

test('matrix: a clip goes to exactly the clip channels, the project can change a mode, a missing channel is left out', async () => {
  const { matrixFor, pushesFor } = await import(S('week-push.mjs'));
  const m = matrixFor(POSTING, CHANNELS);
  assert.deepEqual(m.clip, { instagram: 'auto', facebook: 'auto', youtube: 'auto' });
  assert.deepEqual(m.silent_reel, { instagram: 'notify' });
  assert.deepEqual(pushesFor('clip', m).map(p => [p.channel, p.type, p.mode]), [['instagram', 'reel', 'auto'], ['facebook', null, 'auto'], ['youtube', null, 'auto']]);
  assert.deepEqual(pushesFor('ig-carousel', m, { fileCount: 4 }).map(p => [p.channel, p.type, p.mode]), [['instagram', 'carousel', 'notify'], ['facebook', 'carousel', 'auto']]);
  assert.deepEqual(pushesFor('clip', m, { channelLabel: 'instagram + tiktok' }).map(p => p.channel), ['instagram']);
  assert.deepEqual(pushesFor('clip', m, { draft: true }).map(p => p.mode), ['draft', 'draft', 'draft']);
  const noFb = matrixFor({ ...POSTING, matrix: { static: { instagram: 'draft', facebook: 'auto' } } }, { instagram: {} });
  assert.deepEqual(noFb.static, { instagram: 'draft' });
  assert.deepEqual(noFb.clip, { instagram: 'auto' });
  assert.throws(() => matrixFor({ ...POSTING, matrix: { static: { instagram: 'now' } } }, CHANNELS), /auto, notify or draft/);
});

test('texts: each channel gets its own form of the keyword, and Facebook never says link in bio', async () => {
  const { textsFor, splitKeyword } = await import(S('week-push.mjs'));
  const cta = MAGNETS.flatMap(m => m.cta_lines);
  const c = { kind: 'clip', caption: 'Know your cost before you set a price.\n\nThe worksheet is free. Comment PRICING.\n\n#pricing #retail', ytTitle: 'How to price' };
  assert.equal(splitKeyword(c.caption, cta).kw, 'The worksheet is free. Comment PRICING.');
  const t = textsFor(c, { magnet: MAGNETS[0], ctaLines: cta });
  assert.equal(t.instagram, c.caption);
  assert.equal(t.firstComment, 'The worksheet is free. Comment PRICING.');
  assert.doesNotMatch(t.instagram, /https?:/);
  assert.match(t.facebook, /The seasonal pricing worksheet is here: https:\/\/example\.com\/pricing-worksheet$/);
  assert.doesNotMatch(t.facebook, /Comment PRICING/);
  assert.match(t.youtube, /https:\/\/example\.com\/pricing-worksheet$/);
  assert.match(t.tiktok, /is at example\.com\/pricing-worksheet$/);
  const bare = textsFor(c, { magnet: null, ctaLines: cta });
  assert.doesNotMatch(bare.instagram, /PRICING\./); assert.equal(bare.firstComment, '');
  assert.match(textsFor(c, { magnet: MAGNETS[1], ctaLines: cta }).instagram, /Comment PODCAST and I will send you the newest episode\./);
  assert.equal(textsFor({ caption: 'New this week. The link is in my bio.' }, { facebookLink: 'https://example.com' }).facebook, 'New this week. https://example.com.');
});

test('keywords: about one in three, never back to back, never on a silent reel, the reviewer wins', async () => {
  const { rotateMagnets } = await import(S('week-push.mjs'));
  const row = (id, magnetId, extra = {}) => ({ id, kind: 'clip', magnetId, keyword: magnetId && magnetId.toUpperCase(), pinned: false, draft: false, ...extra });
  const r = rotateMagnets([row('a', 'pricing'), row('b', 'podcast'), row('c', null), row('d', 'pricing'), row('e', null), row('f', 'pricing'), row('g', 'pricing', { kind: 'reel' }), row('x', 'pricing', { draft: true })]);
  assert.deepEqual([...r.keep], ['a', 'd', 'f']);
  assert.match(r.dropped.find(d => d.id === 'b').why, /before it already carries/);
  assert.match(r.dropped.find(d => d.id === 'g').why, /silent reel/);
  assert.match(r.dropped.find(d => d.id === 'x').why, /extras carry none/);
  const pinned = rotateMagnets([row('a', 'pricing'), row('b', 'podcast', { pinned: true }), row('c', 'pricing')]);
  assert.deepEqual([...pinned.keep], ['b']);
});

test('plan: books around taken days and skip days, follows the order, dates extras last, and is stable', async () => {
  const { buildPlan, guardPlan, planHash, assignDays } = await import(S('week-push.mjs'));
  assert.deepEqual(assignDays(3, { start: '2030-01-11', skip: ['sunday'], taken: ['2030-01-12'] }), ['2030-01-11', '2030-01-14', '2030-01-15']);
  const dir = tmp();
  const data = { mode: 'creative', creatives: [clip('c1', { magnet: { id: 'pricing', keyword: 'PRICING' }, caption: 'Know your cost.\n\nThe worksheet is free. Comment PRICING.' }), clip('c2'), clip('c3'), image('t1'), image('t2'), clip('x1', { proposedSlot: 'DRAFT · post anytime' })] };
  for (const c of data.creatives) fs.writeFileSync(path.join(dir, c.assets[0]), 'x');
  const sel = approve('c1', 'c2', 'c3', 't1', 't2', 'x1');
  const opts = { gateDir: dir, posting: POSTING, channels: CHANNELS, magnets: MAGNETS, start: '2030-01-11', taken: ['2030-01-12'] };
  const b = buildPlan(data, sel, opts);
  const sched = b.calendar.filter(c => !c.draft);
  assert.deepEqual(sched.map(c => [c.id, c.ymd]), [['t1', '2030-01-11'], ['c1', '2030-01-14'], ['c2', '2030-01-15'], ['t2', '2030-01-16'], ['c3', '2030-01-17']]);
  assert.equal(sched[0].when, '2030-01-11T09:00:00-06:00');
  const extra = b.calendar.find(c => c.draft);
  assert.equal(extra.ymd, '2030-01-17');
  assert.ok(b.plan.filter(p => p.id === 'x1').every(p => p.mode === 'draft'));
  assert.equal(b.plan.filter(p => p.id === 'c1').length, 3);
  const ig = b.plan.find(p => p.id === 'c1' && p.channel === 'instagram');
  assert.equal(ig.firstComment, 'The worksheet is free. Comment PRICING.');
  assert.equal(b.plan.find(p => p.id === 'c1' && p.channel === 'youtube').title, 'Title c1');
  guardPlan(b.plan, { skip: ['sunday'] });
  assert.equal(planHash(b.plan), planHash(buildPlan(data, sel, opts).plan));
  assert.notEqual(planHash(b.plan), planHash(buildPlan(data, sel, { ...opts, start: '2030-01-13' }).plan));
  assert.deepEqual([...new Set(buildPlan(data, approve('c2'), opts).plan.map(p => p.id))], ['c2']);
  assert.throws(() => buildPlan(data, approve('nope'), opts), /not in data\.json/);
  const re = { mode: 'creative', creatives: [clip('r1', { refeed: true })] }; fs.writeFileSync(path.join(dir, re.creatives[0].assets[0]), 'x');
  assert.deepEqual(buildPlan(re, approve('r1'), opts).plan.map(p => p.channel), ['instagram']);
});

test('guard: a link in an Instagram caption, a long dash and a missing file each stop the plan', async () => {
  const { guardPlan } = await import(S('week-push.mjs'));
  const row = (extra = {}) => ({ id: 'a', kind: 'clip', channel: 'instagram', type: 'reel', mode: 'auto', when: '2030-01-14T09:00:00-06:00', ymd: '2030-01-14', text: 'Fine.', files: ['https://example.com/a.mp4'], ...extra });
  guardPlan([row()]);
  assert.throws(() => guardPlan([row({ text: 'Get it at example.com' })]), /link in the Instagram caption/);
  assert.throws(() => guardPlan([row({ text: 'One thing — another' })]), /long dash/);
  assert.throws(() => guardPlan([row({ files: ['/no/such/file.mp4'] })]), /file is missing/);
  assert.throws(() => guardPlan([row({ ymd: '2030-01-13' })], { skip: ['sunday'] }), /which the project skips/);
  assert.throws(() => guardPlan([row(), row({ id: 'b' })]), /two Instagram posts/);
  assert.throws(() => guardPlan([row({ channel: 'youtube', title: null })]), /no title/);
});

function fixture({ stamped, forged = false }) {
  const home = tmp();
  const proj = path.join(home, 'projects', 'acme'); fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, 'brand.yaml'), fs.readFileSync(path.join(ROOT, 'projects', 'example', 'brand.yaml'), 'utf8').replace(/^slug: example/m, 'slug: acme'));
  const gate = path.join(home, 'gate2'); fs.mkdirSync(gate);
  const data = { mode: 'creative', client: 'Acme', dateline: 'Week of test', creatives: [clip('c1'), image('t1'), clip('c2', { scorecard: { c: 5, u: 4, e: 4, conf: 80 } })] };
  data.creatives[0].scorecard = { c: 5, u: 4, e: 4, conf: 80 };
  for (const c of data.creatives) fs.writeFileSync(path.join(gate, c.assets[0]), 'x');
  fs.writeFileSync(path.join(gate, 'data.json'), JSON.stringify(data));
  const sel = { mode: 'creative', approved: [{ id: 'c1', caption: 'Caption for c1.', channel: 'instagram', magnet: null }, { id: 't1', caption: 'Caption for t1.', channel: 'instagram', magnet: null }], rejected: ['c2'], fixes: [] };
  const out = stamped ? makeStamp(gate, sel) : forged ? { ...sel, _submitted: { at: new Date().toISOString(), via: 'review-server' } } : sel;
  fs.writeFileSync(path.join(gate, 'selections.json'), JSON.stringify(out));
  return { home, gate, env: { PUBLICIST_HOME: home, PUBLICIST_CACHE_DIR: path.join(home, 'cache') } };
}

test('week-push refuses picks that were not submitted from the review page', () => {
  const f = fixture({ stamped: false });
  for (const cmd of ['plan', 'dry', 'real']) {
    const r = run('week-push.mjs', [cmd, f.gate, '--client', 'acme'], f.env);
    assert.equal(r.status, 1, cmd);
    assert.match(r.stderr, /was not submitted from the review page/);
  }
  fs.rmSync(path.join(f.gate, 'selections.json'));
  assert.match(run('week-push.mjs', ['plan', f.gate, '--client', 'acme'], f.env).stderr, /no selections\.json/);
});

test('week-push refuses a stamp typed by hand, picks edited after the submit, and data changed after the submit', () => {
  const forged = fixture({ stamped: false, forged: true });
  assert.match(run('week-push.mjs', ['plan', forged.gate, '--client', 'acme'], forged.env).stderr, /does not match: the file was written or changed by hand/);
  const edited = fixture({ stamped: true });
  const selPath = path.join(edited.gate, 'selections.json');
  const sel = JSON.parse(fs.readFileSync(selPath, 'utf8')); sel.approved.push({ id: 'c2' }); sel.rejected = [];
  fs.writeFileSync(selPath, JSON.stringify(sel));
  assert.match(run('week-push.mjs', ['dry', edited.gate, '--client', 'acme'], edited.env).stderr, /does not match/);
  const changed = fixture({ stamped: true });
  const dataPath = path.join(changed.gate, 'data.json');
  fs.writeFileSync(dataPath, fs.readFileSync(dataPath, 'utf8').replace('Caption for c1.', 'A new caption nobody saw.'));
  assert.match(run('week-push.mjs', ['plan', changed.gate, '--client', 'acme'], changed.env).stderr, /data\.json changed after the reviewer submitted/);
});

test('buffer-push refuses a real send without the stamp, for an item not approved, and for a file that changed', () => {
  const f = fixture({ stamped: true });
  f.env.BUFFER_CH_EXAMPLE_INSTAGRAM = 'testchannel';
  const base = ['--client', 'acme', '--channel', 'instagram', '--type', 'reel', '--auto', '--text', 'x', '--when', '2030-01-15T09:00:00-06:00'];
  const media = id => ['--media', path.join(f.gate, `${id}.mp4`)];
  assert.match(run('buffer-push.mjs', [...base, ...media('c1')], f.env).stderr, /needs --gate/);
  assert.match(run('buffer-push.mjs', [...base, ...media('c2'), '--gate', f.gate, '--id', 'c2'], f.env).stderr, /not approved on the review page \(it was rejected\)/);
  fs.writeFileSync(path.join(f.gate, 'c2.mp4'), 'the rejected cut');
  assert.match(run('buffer-push.mjs', [...base, ...media('c2'), '--gate', f.gate, '--id', 'c1'], f.env).stderr, /is not a file the reviewer approved/);
  fs.writeFileSync(path.join(f.gate, 'c1.mp4'), 'a different cut');
  assert.match(run('buffer-push.mjs', [...base, ...media('c1'), '--gate', f.gate, '--id', 'c1'], f.env).stderr, /not a file the reviewer approved/);
  fs.writeFileSync(path.join(f.gate, 'c1.mp4'), 'x');
  const ok = run('buffer-push.mjs', [...base, ...media('c1'), '--gate', f.gate, '--id', 'c1'], f.env);
  assert.doesNotMatch(ok.stderr, /approved|stamp/); assert.match(ok.stderr, /SUPABASE_URL|BUFFER_API_KEY|channel/);
});

test('week-push plan and dry run work with no key; real refuses without a dry run and without a key', () => {
  const f = fixture({ stamped: true });
  const real0 = run('week-push.mjs', ['real', f.gate, '--client', 'acme'], f.env);
  assert.equal(real0.status, 1); assert.match(real0.stderr, /no clean dry run of this exact plan/);
  const plan = run('week-push.mjs', ['plan', f.gate, '--client', 'acme', '--start', '2030-01-14'], f.env);
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /2 scheduled, 0 drafts, 5 Buffer posts/);
  assert.match(plan.stdout, /not posted: 1 rejected/);
  assert.match(plan.stdout, /Buffer cannot be read/);
  assert.doesNotMatch(plan.stdout, /\bc2\b/);
  const dry = run('week-push.mjs', ['dry', f.gate, '--client', 'acme', '--start', '2030-01-14'], f.env);
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.match(dry.stdout, /dry run: 5 ok, 0 failed/);
  const real = run('week-push.mjs', ['real', f.gate, '--client', 'acme', '--start', '2030-01-14'], f.env);
  assert.equal(real.status, 1); assert.match(real.stderr, /BUFFER_API_KEY is not set/);
  assert.ok(!fs.existsSync(path.join(f.gate, 'push-results-real.json')), 'nothing was booked');
  assert.match(run('week-push.mjs', ['real', f.gate, '--client', 'acme', '--start', '2030-01-15'], f.env).stderr, /no clean dry run of this exact plan/);
});

test('the review page stamps what it receives', async () => {
  const dir = tmp(); fs.writeFileSync(path.join(dir, 'index.html'), '<p>x</p>'); fs.writeFileSync(path.join(dir, 'data.json'), '{}');
  const port = 7900 + Math.floor(Math.random() * 80);
  const child = spawn(process.execPath, [S('review-server.mjs'), dir, '--port', String(port)], { stdio: 'ignore', env: cleanEnv() });
  try {
    const post = () => new Promise((resolve, reject) => { const req = http.request({ host: '127.0.0.1', port, path: '/submit', method: 'POST' }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); }); req.on('error', reject); req.end(JSON.stringify({ mode: 'creative', approved: [{ id: 'a' }] })); });
    let code = 0; for (let i = 0; i < 40 && code !== 200; i++) { try { code = await post(); } catch { await new Promise(r => setTimeout(r, 100)); } }
    assert.equal(code, 200);
    const sel = JSON.parse(fs.readFileSync(path.join(dir, 'selections.json'), 'utf8'));
    assert.equal(sel._submitted.via, 'review-server'); assert.ok(Date.parse(sel._submitted.at));
    assert.match(sel._submitted.sig, /^[0-9a-f]{64}$/);
    assert.deepEqual(sel.approved, [{ id: 'a' }]);
  } finally { child.kill(); }
});

test('buffer-push --trial: an Instagram reel that publishes by itself, and nothing else', () => {
  const base = ['--client', 'example', '--when', '2030-01-15T12:00:00-06:00', '--text', 'x', '--media', 'https://example.com/a.mp4', '--dry-run'];
  const ok = run('buffer-push.mjs', [...base, '--channel', 'instagram', '--type', 'reel', '--auto', '--trial']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /"trialReelGraduationStrategy": "manual"/); assert.match(ok.stdout, /trial reel, manual/);
  assert.match(run('buffer-push.mjs', [...base, '--channel', 'instagram', '--type', 'reel', '--trial']).stderr, /--trial needs --auto/);
  assert.match(run('buffer-push.mjs', [...base, '--channel', 'facebook', '--auto', '--trial']).stderr, /Instagram only/);
  assert.match(run('buffer-push.mjs', [...base, '--channel', 'instagram', '--type', 'reel', '--auto', '--trial', 'soon']).stderr, /manual or automatic/);
  const img = run('buffer-push.mjs', ['--client', 'example', '--when', '2030-01-15T12:00:00-06:00', '--text', 'x', '--media', 'https://example.com/a.png', '--channel', 'instagram', '--auto', '--trial', '--dry-run']);
  assert.match(img.stderr, /Instagram reels only/);
});

test('trial ladder: first the day before, zoom a week after, hook only with a second version, never two in one slot', async () => {
  const { planLadder } = await import(path.join(ROOT, 'modules', 'loops', 'trial-ladder.mjs'));
  const cfg = { tz: 'America/Chicago', skip: ['sunday'], times: ['12:00', '18:00'], zoomAfter: 7, hookAfter: 14 };
  const now = Date.parse('2030-01-10T10:00:00-06:00');
  const clips = {
    a: { mainAt: '2030-01-14T09:00:00-06:00', hookAltFile: '/x/a-hookalt.mp4', steps: {}, skipped: {} },
    b: { mainAt: '2030-01-14T09:00:00-06:00', steps: {}, skipped: {} },
    old: { mainAt: '2030-01-08T09:00:00-06:00', steps: {}, skipped: { hook: 'no' } },
  };
  const p = planLadder(clips, cfg, now);
  const at = (id, step) => p.assign.find(x => x.id === id && x.step === step)?.when;
  assert.equal(at('a', 'first'), '2030-01-12T12:00:00-06:00');
  assert.equal(at('b', 'first'), '2030-01-12T18:00:00-06:00');
  assert.equal(at('a', 'zoom'), '2030-01-21T12:00:00-06:00');
  assert.equal(at('a', 'hook'), '2030-01-28T12:00:00-06:00');
  assert.match(p.skip.find(s => s.id === 'b' && s.step === 'hook').why, /no second hook version/);
  assert.match(p.skip.find(s => s.id === 'old' && s.step === 'first').why, /already on the main feed/);
  assert.equal(at('old', 'zoom'), '2030-01-15T12:00:00-06:00');
  assert.equal(new Set(p.assign.map(x => x.when)).size, p.assign.length);
  clips.a.steps.first = { at: at('a', 'first'), postId: 'p' };
  assert.equal(planLadder(clips, cfg, now).assign.some(x => x.id === 'a' && x.step === 'first'), false);
});

test('trial ladder does nothing while the project has it off', () => {
  const home = tmp();
  const r = run('../modules/loops/trial-ladder.mjs', ['tick', '--client', 'example'], { PUBLICIST_CACHE_DIR: path.join(home, 'cache') });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /off for example: nothing booked/);
});

test('auto start: the next step from each state, and nothing is posted without the page stamp', async () => {
  const { nextStep, daysLeft, headlessPrompt, launchdPlist, reviewWords } = await import(S('week-auto.mjs'));
  const f = (extra = {}) => ({ lastDay: '2030-01-20', today: '2030-01-10', startDays: 4, gateReady: false, selections: false, stamped: false, runAlive: false, runExit: null, ...extra });
  assert.equal(daysLeft('2030-01-20', '2030-01-10'), 10);
  assert.equal(nextStep({ phase: 'idle' }, f()).do, 'wait');
  assert.match(nextStep({ phase: 'idle' }, f()).why, /next run starts on 2030-01-16/);
  assert.equal(nextStep({ phase: 'idle' }, f({ today: '2030-01-16' })).do, 'start');
  assert.equal(nextStep({ phase: 'idle' }, f({ lastDay: null })).do, 'start');
  const now = Date.now(), started = new Date(now - 3600000).toISOString();
  assert.equal(nextStep({ phase: 'making', startedAt: started }, f({ runAlive: true }), now).do, 'wait');
  assert.equal(nextStep({ phase: 'making', startedAt: started }, f({ gateReady: true }), now).do, 'serve');
  assert.equal(nextStep({ phase: 'making', startedAt: started }, f({ runExit: 1 }), now).do, 'fail');
  assert.equal(nextStep({ phase: 'review' }, f()).do, 'wait');
  assert.equal(nextStep({ phase: 'review' }, f({ selections: true, stamped: false })).do, 'wait');
  assert.equal(nextStep({ phase: 'review' }, f({ selections: true, stamped: true })).do, 'post');
  assert.equal(nextStep({ phase: 'review' }, f({ today: '2030-01-19' })).do, 'remind');
  assert.equal(nextStep({ phase: 'review', remindedAt: 'x' }, f({ today: '2030-01-19' })).do, 'wait');
  assert.equal(nextStep({ phase: 'posting', startedAt: started }, f({ runExit: 0 }), now).do, 'finish');
  assert.equal(nextStep({ phase: 'posting', startedAt: started }, f({ runExit: 2 }), now).do, 'fail');
  assert.equal(nextStep({ phase: 'stuck', stuckWhy: 'x' }, f({ today: '2030-01-25' })).do, 'wait');

  const prompt = headlessPrompt('---\ndescription: x\n---\n\n# /publicist\nArguments: `$ARGUMENTS`\n', { slug: 'acme', mode: 'produce', runDate: '2030-01-16', gateDir: '/g' });
  assert.doesNotMatch(prompt, /^---\ndescription/); assert.match(prompt, /Arguments: `acme straight`/);
  assert.match(prompt, /RUN MODE: auto produce/); assert.match(prompt, /Review folder: \/g/);
  assert.doesNotMatch(reviewWords({ name: 'Acme', count: 9, lastDay: '2030-01-20', left: 3 }).body, /[–—]/);

  const plist = launchdPlist({ label: 'com.publicist.acme.auto', node: '/usr/local/bin/node', script: '/p/week-auto.mjs', slug: 'acme', logFile: '/tmp/a&b.log', envPath: '/e/.env' });
  assert.match(plist, /<integer>900<\/integer>/); assert.match(plist, /a&amp;b\.log/);
  if (process.platform === 'darwin') {
    const file = path.join(tmp(), 'job.plist'); fs.writeFileSync(file, plist);
    assert.equal(spawnSync('/usr/bin/plutil', ['-lint', file], { encoding: 'utf8' }).status, 0);
  }
});

test('auto start is off for a project that has not turned it on, and install refuses', () => {
  const home = tmp(); const env = { PUBLICIST_CACHE_DIR: path.join(home, 'cache') };
  const t = run('week-auto.mjs', ['tick', '--client', 'example'], env);
  assert.equal(t.status, 0, t.stderr); assert.match(t.stdout, /off for example/);
  assert.ok(!fs.existsSync(path.join(home, 'cache', 'example', 'auto', 'state.json')), 'a tick that is off writes nothing');
  if (process.platform === 'darwin') {
    const i = run('week-auto.mjs', ['install', '--client', 'example'], env);
    assert.equal(i.status, 1); assert.match(i.stderr, /modules\.auto is not true/);
  }
  assert.match(run('week-auto.mjs', ['install', '--client', 'example', '--print'], env).stdout, /com\.publicist\.example\.auto/);
});

test('the render script fails the batch on a leftover filler and renders the second hook when asked', () => {
  const dir = tmp(); const probes = path.join(dir, 'probes'), out = path.join(dir, 'out'); fs.mkdirSync(probes);
  const words = 'I check the cost first then I set the price'.split(' ').map((w, i) => ({ word: w, start: 10 + i * 0.3, end: 10.25 + i * 0.3 }));
  fs.writeFileSync(path.join(probes, 'p1.words.json'), JSON.stringify(words));
  const plan = { 'c-cost': { probe: 'p1', src: '/tmp/none.mp4', hook: 'Know your cost. *Then price it.*', hookAlt: 'Price second. *Cost first.*', cuts: [[9.8, 4]], frame: 'bars' } };
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan));
  const r = run('tight-edl.mjs', [path.join(dir, 'plan.json'), probes, out, path.join(dir, 'render.sh'), '--client', 'example', '--engine', 'none']);
  assert.equal(r.status, 0, r.stderr);
  const sh = fs.readFileSync(path.join(dir, 'render.sh'), 'utf8');
  assert.match(sh, /--hook "Price second\. \*Cost first\.\*".*--out "\$O\/c-cost-hookalt\.mp4"/);
  assert.match(sh, /--out "\$O\/c-cost\.mp4"/);
  assert.match(sh, /if \[ -n "\$LEFT" \]; then .*exit 3; fi/);
  assert.match(sh, /if \[ -n "\$BAD" \]; then .*exit 1; fi/);
  assert.equal(spawnSync('/bin/bash', ['-n', path.join(dir, 'render.sh')]).status, 0, 'the script is valid bash');
  plan['c-cost'].hookAlt = 'This second hook is far too long for the bars look';
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan));
  assert.match(run('tight-edl.mjs', [path.join(dir, 'plan.json'), probes, out, path.join(dir, 'render.sh'), '--engine', 'none']).stderr, /hookAlt is \d+ words/);
});

test('the hook line breaks: the aha stays whole, no short word alone at the end', async () => {
  const src = fs.readFileSync(S('coaching-clip.mjs'), 'utf8');
  const a = src.indexOf('const SMALL='), b = src.indexOf('const UNITS=(function(){');
  assert.ok(a > 0 && b > a, 'the chooser is where the test expects it');
  const chooseBreaks = new Function(`${src.slice(a, b)}; return chooseBreaks;`)();
  const w = (t, width, gold = false) => ({ t, w: width, gold });
  const hook = [w('4', 58), w('exits:', 269), w('40', 114, true), w('years', 290, true), w('of', 122, true), w('income', 356, true)];
  assert.deepEqual(chooseBreaks(hook, 21, 958, 2).sizes, [2, 4]);
  assert.equal(chooseBreaks(hook, 21, 958, 2).split, false);
  assert.equal(chooseBreaks(hook.map(x => ({ ...x, w: x.w * 1.1 })), 23, 958, 2).split, true);
  const plain = [w('We', 80), w('sold', 150), w('the', 110), w('company', 300), w('to', 70), w('me', 90)];
  const sizes = chooseBreaks(plain, 20, 520, 0).sizes;
  assert.ok(sizes.at(-1) >= 2, `last line has ${sizes.at(-1)} word(s)`);
  assert.equal(chooseBreaks([w('unbreakable', 900)], 20, 500, 2), null);
});

test('caption check: shape bands, hashtags, long dashes, links, banned phrases and the mix', async () => {
  const { lintCaption, lintBatch, wordCount } = await import(S('caption-lint.mjs'));
  assert.deepEqual(lintCaption('Know your cost before you set a price.', { shape: 'line' }), []);
  assert.match(lintCaption('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen', { shape: 'line' })[0], /runs 16 words \(the band is 1 to 15\)/);
  assert.match(lintCaption('Fine.', {})[0], /no captionShape/);
  assert.match(lintCaption('Fine.', { shape: 'haiku' })[0], /not in the shape menu/);
  assert.match(lintCaption('One thing \u2014 another.', { shape: 'line' })[0], /long dash/);
  assert.match(lintCaption('Get it at example.com today.', { shape: 'line' })[0], /has a link/);
  assert.deepEqual(lintCaption('Get it at example.com today.', { channel: 'facebook' }), []);
  assert.match(lintCaption('Fine.\n\n#a #b #c #d', { shape: 'line' })[0], /4 hashtags/);
  assert.match(lintCaption('This is a game changer.', { shape: 'line', banned: ['game changer'] })[0], /never says/);
  assert.equal(wordCount('Know your cost.\n\nComment PRICING and I will send you the worksheet I use.\n\n#pricing'), 3);
  const many = n => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, captionShape: 'line', caption: 'Know your cost.' }));
  assert.ok(lintBatch(many(6)).some(p => /all short captions/.test(p.problem)));
  assert.ok(lintBatch(many(6)).some(p => /only 1 caption shapes/.test(p.problem)));
  assert.deepEqual(lintBatch(many(3)), []);
});

test('clip gates: over the ceiling needs long and a reason, a weak scorecard is refused, and the gate check enforces both', async () => {
  const { durationProblem, scorecardProblem } = await import(S('caption-lint.mjs'));
  assert.equal(durationProblem(31, {}), null);
  assert.match(durationProblem(47, {}), /over the 40s ceiling/);
  assert.match(durationProblem(47, { long: true }), /no long_why/);
  assert.equal(durationProblem(47, { long: true, long_why: 'the story needs the setup' }), null);
  assert.match(durationProblem(95, { long: true, long_why: 'x' }), /hard cap/);
  assert.equal(durationProblem(47, {}, { ceiling: 60 }), null);
  assert.match(scorecardProblem({ c: 5, u: 3, e: 4, conf: 90 }), /understandability 3 is under 4/);
  assert.match(scorecardProblem({ c: 5, u: 4, e: 4, conf: 60 }), /confidence 60 is under 75/);
  assert.equal(scorecardProblem({ c: 5, u: 4, e: 4, conf: 80 }), null);

  const dir = tmp();
  assert.equal(run('gate.mjs', ['init', dir]).status, 0);
  fs.writeFileSync(path.join(dir, 'qc-report.md'), 'ok'); fs.writeFileSync(path.join(dir, 'c1.mp4'), 'x');
  const data = c => ({ mode: 'creative', client: 'Acme', dateline: 'Week of test', creatives: [{ id: 'c1', kind: 'clip', assets: ['c1.mp4'], caption: 'Know your cost.', captionShape: 'line', lane: 'core', duration: 24, scorecard: { c: 5, u: 4, e: 4, conf: 80 }, ...c }] });
  const check = c => { fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify(data(c))); return run('gate.mjs', ['check', dir, '--client', 'example']); };
  assert.equal(check({}).status, 0, check({}).stderr);
  assert.match(check({ duration: 52 }).stderr, /over the 40s ceiling/);
  assert.match(check({ scorecard: { c: 5, u: 4, e: 4, conf: 50 } }).stderr, /confidence 50 is under 75/);
  assert.match(check({ caption: 'This is a game changer.' }).stderr, /never says/);
  assert.match(check({ caption: 'See example.com for more.' }).stderr, /has a link/);
});

let chromium = null, browser = null;
try { ({ chromium } = await import('playwright')); browser = await chromium.launch(); } catch { browser = null; }
const skip = browser ? false : 'the headless browser is not installed';
let PNG = Buffer.alloc(0);
if (browser) { const p = await browser.newPage({ viewport: { width: 40, height: 50 } }); PNG = await p.screenshot(); await p.close(); }

async function serve(dir, port) {
  const proc = spawn(process.execPath, [S('review-server.mjs'), dir, '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => { proc.stdout.on('data', d => { if (String(d).includes('waiting for submit')) res(); }); proc.on('exit', c => rej(new Error('server exited ' + c))); setTimeout(() => rej(new Error('server did not start')), 8000); });
  return proc;
}
const gate = (...a) => spawnSync(process.execPath, [S('gate.mjs'), ...a], { encoding: 'utf8' });

test('Gate 1: research page renders, a direction is approved with a note and a magnet, submit writes selections.json', { skip }, async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-gate-')), 'gate1');
  assert.equal(gate('init', dir).status, 0);
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({
    mode: 'research', client: 'Alex Sample', dateline: 'Week of 2030-01-07', phase: { name: 'Mix', ratio: '3 reach to 1 core' },
    synthesis: ['Owner confession stories keep winning.', 'Clips that open on a number hold better.'],
    trends: [{ title: 'Small shop versus big box', status: 'new', detail: 'Filmed in the aisle.', who: 'Example Competitor One', how: 'Price tags side by side.', sources: [{ label: 'Trade news', url: 'https://example.com/trade-news' }] }],
    competitors: [{ name: 'The discount that cost me a season', channel: 'Example Competitor One', url: 'https://example.com/video/1', views: '310000', takeaway: 'Opens on the mistake.', gap: 'Nobody shows the math.' }],
    reading: [{ label: 'Trade news', url: 'https://example.com/trade-news' }],
    magnets: [{ id: 'pricing', label: 'The seasonal pricing worksheet', keyword: 'PRICING' }],
    directions: [
      { id: 'd1', hook: 'A discount is a decision you pay for all season.', format: 'clip + static', source: { label: 'The Potting Bench', url: 'https://example.com/newsletter' }, gold: 'Margin fell 6 points.', angle: 'Spring pricing is being set now.', lane: 'core', pillar: 'Pricing and margin', magnet: { id: 'pricing', keyword: 'PRICING' } },
      { id: 'd2', hook: 'Your best person leaves in January.', format: 'carousel', source: { label: 'Coaching call' }, gold: 'Hours cut with no word.', angle: 'Slow months start now.', lane: 'reach' },
    ],
    podcastTopics: [{ topic: 'Should a small shop ever match a big box price?', hook: 'I did once.', summary: 'Owners are arguing about it.', talkingPoints: ['The one time it worked', 'What it cost'], tension: { sideA: 'Match it', sideB: 'Never', whatBothSkip: 'The cost of the sale' }, questions: ['What did it cost you to sell it?'] }],
  }));
  assert.equal(gate('check', dir).status, 0, gate('check', dir).stderr);
  const proc = await serve(dir, 7911);
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto('http://127.0.0.1:7911/');
    await page.waitForSelector('#card-d1', { state: 'attached' });
    assert.match(await page.title(), /The Briefing · Alex Sample/);
    assert.equal(await page.textContent('#eyebrow'), 'Alex Sample');
    const body = await page.textContent('body');
    for (const want of ['Owner confession stories keep winning.', 'Small shop versus big box', 'Podcast talking points', 'The angle', 'Pricing and margin']) assert.ok(body.includes(want), `page shows "${want}"`);
    for (const gone of ['undefined', 'Target Q']) assert.ok(!body.includes(gone), `page does not show "${gone}"`);
    await page.click('#tab-directions');
    await page.fill('#card-d1 textarea.note', 'Lead with the number.');
    await page.selectOption('#card-d1 select.magnet', '');
    await page.click('#card-d1 .toggle .appr');
    await page.click('#card-d2 .toggle .rej');
    await page.click('#submitBtn');
    await page.waitForSelector('#overlay.show');
    assert.deepEqual(errors, []);
  } finally { await page.close(); proc.kill(); }
  const sel = JSON.parse(gate('read', dir, '--json').stdout);
  assert.deepEqual(sel.approved, [{ id: 'd1', note: 'Lead with the number.', magnet: null }]);
  assert.deepEqual(sel.rejected, ['d2']);
  assert.deepEqual(sel.undecided, []);
});

test('Gate 2: creatives render, a caption is edited, one is sent to fix, one is left undecided', { skip }, async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-gate-')), 'gate2');
  assert.equal(gate('init', dir).status, 0);
  for (const f of ['s1.png', 'k1-01.png', 'k1-02.png']) fs.writeFileSync(path.join(dir, f), PNG);
  fs.writeFileSync(path.join(dir, 'c1.mp4'), 'x');
  fs.writeFileSync(path.join(dir, 'qc-report.md'), '# creative check\n');
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({
    mode: 'creative', client: 'Alex Sample', dateline: 'Week of 2030-01-07', channels: ['instagram', 'facebook', 'youtube'], clipMaxSeconds: 40,
    magnets: [{ id: 'podcast', label: 'Newest podcast episode', keyword: 'PODCAST' }],
    creatives: [
      { id: 'c1', kind: 'clip', assets: ['c1.mp4'], label: 'The January problem', hook: 'They leave in *January.*', caption: 'A founder asked me why her best grower quit.', captionShape: 'pull', lane: 'reach', source: { label: 'The Sample Garden Show' }, channel: 'instagram', magnet: { id: 'podcast', keyword: 'PODCAST' }, duration: 27.4, scorecard: { c: 5, u: 4, e: 4, conf: 86 }, fillers: { cut: 7, after: 0 } },
      { id: 's1', kind: 'ig-image', assets: ['s1.png'], label: 'Discount', caption: 'Do the math first.', captionShape: 'word', lane: 'core', source: { label: 'The Potting Bench' }, channel: 'instagram' },
      { id: 'k1', kind: 'ig-carousel', assets: ['k1-01.png', 'k1-02.png'], label: 'January', caption: 'Tell them the plan.', captionShape: 'line', lane: 'reach', source: { label: 'Coaching call' }, channel: 'instagram' },
    ],
  }));
  assert.equal(gate('check', dir).status, 0, gate('check', dir).stderr);
  const proc = await serve(dir, 7912);
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto('http://127.0.0.1:7912/');
    await page.waitForSelector('#card-c1');
    assert.match(await page.title(), /The Cutting Room · Alex Sample/);
    const card = await page.textContent('#card-c1');
    for (const want of ['0:27', 'C5 · U4 · E4 · 86%', 'Fillers cut 7, left 0', 'Caption: pull']) assert.ok(card.includes(want), `clip card shows "${want}"`);
    assert.deepEqual(await page.$$eval('#card-c1 select.chan option', os => os.map(o => o.value)), ['instagram', 'facebook', 'youtube']);
    assert.equal(await page.isDisabled('#submitBtn'), true, 'nothing decided, nothing to submit');
    await page.fill('#card-c1 textarea.capedit', 'A founder asked me why her best grower quit. My answer surprised her.');
    await page.click('#card-c1 .toggle .appr');
    await page.click('#card-s1 .toggle .fix');
    await page.fill('#card-s1 textarea.fixedit', 'The accent is on the wrong words.');
    await page.click('#card-k1 .cnext');
    assert.equal(await page.textContent('#card-k1 .cpos'), '2 of 2');
    await page.click('#submitBtn');
    await page.waitForSelector('#overlay.show');
    assert.deepEqual(errors, []);
  } finally { await page.close(); proc.kill(); }
  const sel = JSON.parse(gate('read', dir, '--json').stdout);
  assert.equal(sel.approved.length, 1);
  assert.equal(sel.approved[0].id, 'c1');
  assert.equal(sel.approved[0].caption, 'A founder asked me why her best grower quit. My answer surprised her.');
  assert.equal(sel.approved[0].magnet, 'podcast');
  assert.deepEqual(sel.fixes.map(f => [f.id, f.note]), [['s1', 'The accent is on the wrong words.']]);
  assert.deepEqual(sel.undecided, ['k1'], 'the carousel nobody decided is not approved');
  assert.equal(sel.fromPage, true, 'the page signed the submit');
});

test('The Outbox: an episode and a long video in a send gate, worded for going out, and only the approved one passes the posting check', { skip }, async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-gate-')), 'own');
  assert.equal(gate('init', dir).status, 0);
  fs.writeFileSync(path.join(dir, 'e1.mp3'), 'x'); fs.writeFileSync(path.join(dir, 'v2.mp4'), 'y');
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({
    mode: 'send', client: 'Alex Sample', dateline: 'Episode 12 and the long video',
    note: 'Approving the episode stages it for release on Tuesday.',
    creatives: [
      { id: 'e1', kind: 'episode', title: 'Episode 12: the January problem', caption: 'Show notes.', assets: ['e1.mp3'] },
      { id: 'v2', kind: 'long-video', title: 'How to price for the slow season', caption: 'A description.', assets: ['v2.mp4'] },
    ],
  }));
  assert.equal(gate('check', dir).status, 0, gate('check', dir).stderr);
  for (const width of [390, 1280]) {
    const proc = await serve(dir, 7914);
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    try {
      await page.goto('http://127.0.0.1:7914/');
      await page.waitForSelector('#card-e1');
      assert.match(await page.title(), /The Outbox · Alex Sample/);
      assert.match(await page.textContent('#gate-kicker'), /Approve what can go out/);
      const body = await page.innerText('body');
      for (const gone of ['Gate 1', 'Gate 2', 'directions to make', 'undefined']) assert.ok(!body.includes(gone), `page does not show "${gone}"`);
      assert.match(body, /Ready to go out/);
      assert.equal(await page.$$eval('#card-e1 audio', a => a.length), 1);
      assert.equal(await page.$$eval('.toggle .fix', a => a.length), 0);
      assert.equal(await page.$$eval('select.chan', a => a.length), 0);
      if (process.env.SM_SHOTS) await page.screenshot({ path: path.join(process.env.SM_SHOTS, `outbox-${width}.png`), fullPage: true });
      if (width === 1280) {
        await page.fill('#card-e1 textarea.capedit', 'Show notes, edited.');
        await page.click('#card-e1 .toggle .appr');
        await page.click('#card-v2 .toggle .rej');
        await page.click('#submitBtn');
        await page.waitForSelector('#overlay.show');
      }
      assert.deepEqual(errors, []);
    } finally { await page.close(); proc.kill(); }
  }
  const sel = JSON.parse(gate('read', dir, '--json').stdout);
  assert.equal(sel.approved[0].caption, 'Show notes, edited.');
  const check = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'modules', 'publish', 'approval.mjs'), 'check', dir, ...a], { encoding: 'utf8' });
  assert.equal(check('e1').status, 0, check('e1').stderr);
  assert.match(check('v2').stderr, /it was rejected/);
});

test('The Outbox with one card per outbound item (articles, emails, messages): no lanes, no magnets', { skip }, async () => {
  const { openReview } = await import(path.join(ROOT, 'modules', 'publish', 'approval.mjs'));
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-gate-')), 'send');
  openReview(dir, { client: 'Example Garden Co', dateline: 'Outbound 2030-01-07', note: 'Two things are ready to go out.', items: [
    { id: 'a1', title: 'How to price for the slow season', format: 'Article, 1,400 words', summary: 'The pricing hub article.', link: { label: 'Read it', url: 'https://example.com/drafts/a1' } },
    { id: 'm1', title: 'Follow up to a visitor who read the pricing page twice', format: 'Email', detail: 'Hi, you looked at the worksheet twice.' },
  ] });
  assert.equal(gate('check', dir).status, 0, gate('check', dir).stderr);
  const proc = await serve(dir, 7915);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto('http://127.0.0.1:7915/');
    await page.waitForSelector('#card-a1');
    assert.match(await page.title(), /The Outbox/);
    const body = await page.innerText('body');
    for (const gone of ['Gate 1', 'Direction 1', 'Core', 'Magnet', 'undefined']) assert.ok(!body.includes(gone), `page does not show "${gone}"`);
    assert.match(body, /Item 1/);
    if (process.env.SM_SHOTS) await page.screenshot({ path: path.join(process.env.SM_SHOTS, 'outbox-items-390.png'), fullPage: true });
    await page.click('#card-a1 .toggle .appr');
    await page.click('#card-m1 .toggle .rej');
    await page.click('#submitBtn');
    await page.waitForSelector('#overlay.show');
    assert.deepEqual(errors, []);
  } finally { await page.close(); proc.kill(); }
  const sel = JSON.parse(gate('read', dir, '--json').stdout);
  assert.equal(sel.fromPage, true);
  assert.deepEqual(sel.approved.map(a => a.id), ['a1']);
  assert.deepEqual(sel.rejected, ['m1']);
});

test('gate check takes text post cards next to the usual creatives', () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-gate-')), 'text');
  assert.equal(gate('init', dir).status, 0);
  const data = cards => fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ mode: 'creative', client: 'Alex Sample', dateline: 'Text posts', creatives: cards }));
  data([
    { id: 'l1', kind: 'li-text', caption: 'A long LinkedIn post.', source: { label: 'Episode 12' }, voice: 'transcript' },
    { id: 'x1', kind: 'x-thread', thread: ['First.', 'Second.'], source: { label: 'Episode 12' }, voice: 'model' },
    { id: 't1', kind: 'th-text', caption: 'A Threads post.', source: { label: 'Episode 12' }, voice: 'owner' },
  ]);
  const ok = gate('check', dir);
  assert.equal(ok.status, 0, ok.stderr);
  data([{ id: 'x2', kind: 'x-image', caption: 'A picture.' }, { id: 'l2', kind: 'li-text', caption: '' }]);
  const bad = gate('check', dir);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /x2: a x-image needs fullFile/);
  assert.match(bad.stderr, /l2: the text is empty/);
});

test('the server only serves its own folder', { skip }, async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-gate-')), 'g');
  gate('init', dir);
  const proc = await serve(dir, 7913);
  try {
    assert.equal((await fetch('http://127.0.0.1:7913/')).status, 200);
    assert.equal((await fetch('http://127.0.0.1:7913/..%2f..%2f..%2fetc%2fpasswd')).status, 404);
    assert.equal((await fetch('http://127.0.0.1:7913/submit', { method: 'POST', body: 'not json' })).status, 400);
  } finally { proc.kill(); }
});

test.after(async () => { if (browser) await browser.close(); });
