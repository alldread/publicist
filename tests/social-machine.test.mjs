// Tests that need no keys and no network: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = name => path.join(ROOT, 'scripts', name);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cw-test-'));
// a clean environment: an env file that does not exist, so no real key can leak into a test
const cleanEnv = (extra = {}) => {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, SOCIAL_MACHINE_ENV: path.join(os.tmpdir(), 'cw-no-such-env-file'), ...extra };
  return env;
};
const run = (script, args, env = {}) => spawnSync(process.execPath, [S(script), ...args], { encoding: 'utf8', env: cleanEnv(env) });

test('every script answers --help without a key', () => {
  for (const f of ['buffer-push.mjs', 'buffer-cli.mjs', 'caption-lint.mjs', 'catalog-coaching.mjs', 'catalog-episodes.mjs', 'clip-master.mjs', 'coaching-clip.mjs', 'doctor.mjs',
    'drive-archive.mjs', 'gate.mjs', 'ig-render.mjs', 'new-project.mjs', 'podcast-clip.mjs', 'review-server.mjs', 'riverside.mjs', 'schedule.mjs',
    'supabase-gc.mjs', 'tight-edl.mjs', 'transcribe-words.mjs', 'trial-ladder.mjs', 'vimeo.mjs', 'week-auto.mjs', 'week-push.mjs']) {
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
  assert.equal(projectKey(p, 'channels.instagram.buffer_channel_env'), '');   // not set here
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
  assert.equal(offsetAt('America/Los_Angeles', '2030-03-11', '09:00'), '-07:00');   // the day after the spring change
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
  assert.deepEqual(out.scheduled.map(s => s.date), ['2030-01-11', '2030-01-12', '2030-01-14', '2030-01-15', '2030-01-16', '2030-01-17']);   // the 13th is a Sunday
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
  assert.match(run('buffer-push.mjs', [...base, '--when', '2030-01-15T09:00:00']).stderr, /not ISO 8601/);   // no offset
  assert.match(run('buffer-push.mjs', [...base, '--when', '2030-01-15T09:00:00-06:00']).stderr, /needs --media/);
  assert.match(run('buffer-push.mjs', ['--client', 'example', '--channel', 'youtube', '--text', 'x', '--media', 'https://example.com/a.mp4', '--when', '2030-01-15T09:00:00-06:00', '--dry-run']).stderr, /needs --title/);
  assert.match(run('buffer-push.mjs', ['--client', 'example', '--channel', 'threads', '--text', 'x', '--when', '2030-01-15T09:00:00-06:00', '--dry-run']).stderr, /has no channel "threads"/);
  assert.match(run('buffer-push.mjs', [...base, '--when', '2030-01-15T09:00:00-06:00', '--media', 'https://example.com/a.png', '--auto', '--notify']).stderr, /cannot be used together/);
  // a draft by default; a reminder post with --notify; YouTube carries the project's category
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

  // no submit yet: read must refuse, loudly
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ mode: 'creative', client: 'Alex Sample', dateline: 'Week of 2030-01-07', creatives: [] }));
  const none = g('read', dir);
  assert.equal(none.status, 2);
  assert.match(none.stderr, /NO SELECTIONS/);

  // a bad creative gate
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ mode: 'creative', client: 'Alex Sample', dateline: 'Week of 2030-01-07', creatives: [
    { id: 'c1', kind: 'clip', assets: ['c1.mp4'], caption: 'A caption.', captionShape: 'line' },
    { id: 'r1', kind: 'clip', assets: ['r1.mp4'], caption: '', captionShape: 'essay', defaultTime: '2030-01-08T09:00' },
    { id: 'c1', kind: 'video', assets: [], caption: 'x', captionShape: 'line' },
  ] }));
  const bad = g('check', dir);
  assert.equal(bad.status, 1);
  for (const want of [/asset "c1\.mp4" is not in the gate folder/, /a clip needs duration/, /a clip needs scorecard/, /the caption is empty/, /captionShape must be one of/,
    /no posting time at this gate/, /id "c1" is used twice/, /kind must be one of/, /qc-report\.md is missing/]) assert.match(bad.stderr, want);

  // a good one
  for (const f of ['c1.mp4', 's1.png']) fs.writeFileSync(path.join(dir, f), 'x');
  fs.writeFileSync(path.join(dir, 'qc-report.md'), '# check\n');
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ mode: 'creative', client: 'Alex Sample', dateline: 'Week of 2030-01-07', creatives: [
    { id: 'c1', kind: 'clip', assets: ['c1.mp4'], caption: 'A caption.', captionShape: 'line', duration: 27, scorecard: { c: 5, u: 4, e: 4, conf: 86 } },
    { id: 's1', kind: 'ig-image', assets: ['s1.png'], caption: 'Another.', captionShape: 'question' },
    { id: 's2', kind: 'ig-image', assets: ['s1.png'], caption: 'Third.', captionShape: 'word' },
  ] }));
  assert.equal(g('check', dir).status, 0);

  // the reviewer approved one, rejected one and never touched the third: the third is NOT approved
  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify({ mode: 'creative', approved: [{ id: 'c1', caption: 'Edited.', channel: 'instagram', magnet: null }], rejected: ['s1'], fixes: [], submittedAt: '2030-01-07T18:00:00Z' }));
  const read = g('read', dir, '--json');
  assert.equal(read.status, 0, read.stderr);
  const sel = JSON.parse(read.stdout);
  assert.deepEqual(sel.approved.map(a => a.id), ['c1']);
  assert.equal(sel.approved[0].caption, 'Edited.');
  assert.deepEqual(sel.undecided, ['s2']);

  // init again clears the old choices
  spawnSync(process.execPath, [S('gate.mjs'), 'init', dir]);
  assert.ok(!fs.existsSync(path.join(dir, 'selections.json')));
});

test('new-project: starts a client folder with renamed variable names and an empty ledger', () => {
  const home = tmp();
  const r = run('new-project.mjs', ['harbor-dental', '--name', 'Harbor Dental'], { SOCIAL_MACHINE_HOME: home });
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
  // the new project loads and schedules
  const s = run('schedule.mjs', ['--client', 'harbor-dental', '--clips', '2', '--text', '1', '--start', '2030-01-11', '--json'], { SOCIAL_MACHINE_HOME: home });
  assert.equal(s.status, 0, s.stderr);
  // and a second run refuses to overwrite it
  assert.equal(run('new-project.mjs', ['harbor-dental'], { SOCIAL_MACHINE_HOME: home }).status, 1);
  assert.equal(run('new-project.mjs', ['Bad Slug'], { SOCIAL_MACHINE_HOME: home }).status, 1);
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
  assert.deepEqual(kept, 'I check the cost first then I set the price'.split(' '));   // "the the" and "you know" are gone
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
  // patterns are built from pieces so this file does not match them itself
  const bad = [new RegExp('s' + 'k-[A-Za-z0-9]{20,}'), new RegExp('ey' + 'J[A-Za-z0-9_-]{20,}'), new RegExp('supabase' + '\\.co\\b'), new RegExp('drive\\.google' + '\\.com'),
    new RegExp('@' + 'gmail'), new RegExp('/' + 'Users/[a-z]+/'), /\b[0-9a-f]{32,}\b/, /[A-Za-z0-9+/]{48,}={0,2}/];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.name === 'node_modules' || e.name === '.git') ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of walk(ROOT)) {
    if (/package-lock\.json$/.test(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const re of bad) assert.doesNotMatch(text, re, `${path.relative(ROOT, f)} matches ${re}`);
  }
});
