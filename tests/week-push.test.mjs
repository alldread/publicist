// Scheduling, trial reels and auto start. No keys and no network: node --test tests/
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
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cw-push-'));
// a throwaway review stamp key for this test process and every child it starts (never the real one)
const STAMP_KEY_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-stamp-')), 'review-stamp.key');
process.env.PUBLICIST_STAMP_KEY_FILE = STAMP_KEY_FILE;
const { makeStamp } = await import(path.join(ROOT, 'modules', 'publish', 'approval.mjs'));
const cleanEnv = (extra = {}) => ({ PATH: process.env.PATH, HOME: process.env.HOME, PUBLICIST_ENV: path.join(os.tmpdir(), 'cw-no-such-env-file'), PUBLICIST_STAMP_KEY_FILE: STAMP_KEY_FILE, ...extra });
const run = (script, args, env = {}) => spawnSync(process.execPath, [S(script), ...args], { encoding: 'utf8', env: cleanEnv(env) });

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
  // the reviewer narrowed the channels at the gate: it can remove a channel, never add one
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
  assert.equal(t.instagram, c.caption);                                            // keyword sentence stays, before the hashtags
  assert.equal(t.firstComment, 'The worksheet is free. Comment PRICING.');
  assert.doesNotMatch(t.instagram, /https?:/);
  assert.match(t.facebook, /The seasonal pricing worksheet is here: https:\/\/example\.com\/pricing-worksheet$/);
  assert.doesNotMatch(t.facebook, /Comment PRICING/);
  assert.match(t.youtube, /https:\/\/example\.com\/pricing-worksheet$/);
  assert.match(t.tiktok, /is at example\.com\/pricing-worksheet$/);
  // no magnet: the sentence is stripped everywhere
  const bare = textsFor(c, { magnet: null, ctaLines: cta });
  assert.doesNotMatch(bare.instagram, /PRICING\./); assert.equal(bare.firstComment, '');
  // the reviewer swapped the magnet: one of the new magnet's own lines is used
  assert.match(textsFor(c, { magnet: MAGNETS[1], ctaLines: cta }).instagram, /Comment PODCAST and I will send you the newest episode\./);
  assert.equal(textsFor({ caption: 'New this week. The link is in my bio.' }, { facebookLink: 'https://example.com' }).facebook, 'New this week. https://example.com.');
});

test('keywords: about one in three, never back to back, never on a silent reel, the reviewer wins', async () => {
  const { rotateMagnets } = await import(S('week-push.mjs'));
  const row = (id, magnetId, extra = {}) => ({ id, kind: 'clip', magnetId, keyword: magnetId && magnetId.toUpperCase(), pinned: false, draft: false, ...extra });
  const r = rotateMagnets([row('a', 'pricing'), row('b', 'podcast'), row('c', null), row('d', 'pricing'), row('e', null), row('f', 'pricing'), row('g', 'pricing', { kind: 'reel' }), row('x', 'pricing', { draft: true })]);
  assert.deepEqual([...r.keep], ['a', 'd', 'f']);                                   // 7 scheduled -> at most 3
  assert.match(r.dropped.find(d => d.id === 'b').why, /before it already carries/);
  assert.match(r.dropped.find(d => d.id === 'g').why, /silent reel/);
  assert.match(r.dropped.find(d => d.id === 'x').why, /extras carry none/);
  const pinned = rotateMagnets([row('a', 'pricing'), row('b', 'podcast', { pinned: true }), row('c', 'pricing')]);
  assert.deepEqual([...pinned.keep], ['b']);                                        // one of three, and it is the one the reviewer chose
});

test('plan: books around taken days and skip days, follows the order, dates extras last, and is stable', async () => {
  const { buildPlan, guardPlan, planHash, assignDays } = await import(S('week-push.mjs'));
  assert.deepEqual(assignDays(3, { start: '2030-01-11', skip: ['sunday'], taken: ['2030-01-12'] }), ['2030-01-11', '2030-01-14', '2030-01-15']);   // Sat taken, Sun skipped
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
  assert.equal(extra.ymd, '2030-01-17');                                            // a draft dated the last scheduled day
  assert.ok(b.plan.filter(p => p.id === 'x1').every(p => p.mode === 'draft'));
  assert.equal(b.plan.filter(p => p.id === 'c1').length, 3);                        // instagram, facebook, youtube
  const ig = b.plan.find(p => p.id === 'c1' && p.channel === 'instagram');
  assert.equal(ig.firstComment, 'The worksheet is free. Comment PRICING.');
  assert.equal(b.plan.find(p => p.id === 'c1' && p.channel === 'youtube').title, 'Title c1');
  guardPlan(b.plan, { skip: ['sunday'] });
  assert.equal(planHash(b.plan), planHash(buildPlan(data, sel, opts).plan));
  assert.notEqual(planHash(b.plan), planHash(buildPlan(data, sel, { ...opts, start: '2030-01-13' }).plan));
  // only what was approved is in the plan
  assert.deepEqual([...new Set(buildPlan(data, approve('c2'), opts).plan.map(p => p.id))], ['c2']);
  assert.throws(() => buildPlan(data, approve('nope'), opts), /not in data\.json/);
  // a trial reel winner going round again is booked to Instagram only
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

// a throwaway client and gate folder for the command line tests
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
  f.env.BUFFER_CH_EXAMPLE_INSTAGRAM = 'testchannel';                               // so the channel resolves and the approval check is reached
  const base = ['--client', 'acme', '--channel', 'instagram', '--type', 'reel', '--auto', '--text', 'x', '--when', '2030-01-15T09:00:00-06:00'];
  const media = id => ['--media', path.join(f.gate, `${id}.mp4`)];
  assert.match(run('buffer-push.mjs', [...base, ...media('c1')], f.env).stderr, /needs --gate/);
  assert.match(run('buffer-push.mjs', [...base, ...media('c2'), '--gate', f.gate, '--id', 'c2'], f.env).stderr, /not approved on the review page \(it was rejected\)/);
  fs.writeFileSync(path.join(f.gate, 'c2.mp4'), 'the rejected cut');            // a different file from c1's
  assert.match(run('buffer-push.mjs', [...base, ...media('c2'), '--gate', f.gate, '--id', 'c1'], f.env).stderr, /is not a file the reviewer approved/);
  fs.writeFileSync(path.join(f.gate, 'c1.mp4'), 'a different cut');
  assert.match(run('buffer-push.mjs', [...base, ...media('c1'), '--gate', f.gate, '--id', 'c1'], f.env).stderr, /not a file the reviewer approved/);
  // approved and unchanged: the stamp passes, and only the missing key stops it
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
  assert.match(plan.stdout, /2 scheduled, 0 drafts, 5 Buffer posts/);             // an image to 2 channels, a clip to 3
  assert.match(plan.stdout, /not posted: 1 rejected/);
  assert.match(plan.stdout, /Buffer cannot be read/);                              // said plainly, never silently
  assert.doesNotMatch(plan.stdout, /\bc2\b/);
  const dry = run('week-push.mjs', ['dry', f.gate, '--client', 'acme', '--start', '2030-01-14'], f.env);
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.match(dry.stdout, /dry run: 5 ok, 0 failed/);
  const real = run('week-push.mjs', ['real', f.gate, '--client', 'acme', '--start', '2030-01-14'], f.env);
  assert.equal(real.status, 1); assert.match(real.stderr, /BUFFER_API_KEY is not set/);
  assert.ok(!fs.existsSync(path.join(f.gate, 'push-results-real.json')), 'nothing was booked');
  // a different start is a different plan: the old dry run no longer counts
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
    assert.match(sel._submitted.sig, /^[0-9a-f]{64}$/);                             // signed with this computer's stamp key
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
  const now = Date.parse('2030-01-10T10:00:00-06:00');                              // a Thursday
  const clips = {
    a: { mainAt: '2030-01-14T09:00:00-06:00', hookAltFile: '/x/a-hookalt.mp4', steps: {}, skipped: {} },   // Monday
    b: { mainAt: '2030-01-14T09:00:00-06:00', steps: {}, skipped: {} },
    old: { mainAt: '2030-01-08T09:00:00-06:00', steps: {}, skipped: { hook: 'no' } },
  };
  const p = planLadder(clips, cfg, now);
  const at = (id, step) => p.assign.find(x => x.id === id && x.step === step)?.when;
  assert.equal(at('a', 'first'), '2030-01-12T12:00:00-06:00');                      // Saturday: Sunday is skipped
  assert.equal(at('b', 'first'), '2030-01-12T18:00:00-06:00');                      // the same slot is never used twice
  assert.equal(at('a', 'zoom'), '2030-01-21T12:00:00-06:00');
  assert.equal(at('a', 'hook'), '2030-01-28T12:00:00-06:00');
  assert.match(p.skip.find(s => s.id === 'b' && s.step === 'hook').why, /no second hook version/);
  assert.match(p.skip.find(s => s.id === 'old' && s.step === 'first').why, /already on the main feed/);
  assert.equal(at('old', 'zoom'), '2030-01-15T12:00:00-06:00');
  assert.equal(new Set(p.assign.map(x => x.when)).size, p.assign.length);
  // a step already booked is not planned again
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
  assert.equal(nextStep({ phase: 'review' }, f({ selections: true, stamped: false })).do, 'wait');    // a hand written file is ignored
  assert.equal(nextStep({ phase: 'review' }, f({ selections: true, stamped: true })).do, 'post');
  assert.equal(nextStep({ phase: 'review' }, f({ today: '2030-01-19' })).do, 'remind');
  assert.equal(nextStep({ phase: 'review', remindedAt: 'x' }, f({ today: '2030-01-19' })).do, 'wait');
  assert.equal(nextStep({ phase: 'posting', startedAt: started }, f({ runExit: 0 }), now).do, 'finish');
  assert.equal(nextStep({ phase: 'posting', startedAt: started }, f({ runExit: 2 }), now).do, 'fail');
  assert.equal(nextStep({ phase: 'stuck', stuckWhy: 'x' }, f({ today: '2030-01-25' })).do, 'wait');   // a stuck loop never starts another run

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
  // the chooser lives inside the page coaching-clip.mjs builds; pull it out and run it here
  const src = fs.readFileSync(S('coaching-clip.mjs'), 'utf8');
  const a = src.indexOf('const SMALL='), b = src.indexOf('// the hook\'s words as units');
  assert.ok(a > 0 && b > a, 'the chooser is where the test expects it');
  const chooseBreaks = new Function(`${src.slice(a, b)}; return chooseBreaks;`)();
  const w = (t, width, gold = false) => ({ t, w: width, gold });
  // "4 exits: *40 years of income*": greedy gives "4 exits: 40 years / of income"
  const hook = [w('4', 58), w('exits:', 269), w('40', 114, true), w('years', 290, true), w('of', 122, true), w('income', 356, true)];
  assert.deepEqual(chooseBreaks(hook, 21, 958, 2).sizes, [2, 4]);
  assert.equal(chooseBreaks(hook, 21, 958, 2).split, false);
  // too wide for the aha on one line at this size: reported as a split, so the caller tries a smaller size first
  assert.equal(chooseBreaks(hook.map(x => ({ ...x, w: x.w * 1.1 })), 23, 958, 2).split, true);
  // no short word left alone on the last line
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
  // the keyword sentence and the hashtag line do not count against the band
  assert.equal(wordCount('Know your cost.\n\nComment PRICING and I will send you the worksheet I use.\n\n#pricing'), 3);
  const many = n => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, captionShape: 'line', caption: 'Know your cost.' }));
  assert.ok(lintBatch(many(6)).some(p => /all short captions/.test(p.problem)));
  assert.ok(lintBatch(many(6)).some(p => /only 1 caption shapes/.test(p.problem)));
  assert.deepEqual(lintBatch(many(3)), []);                                         // too small a batch to judge the mix
});

test('clip gates: over the ceiling needs long and a reason, a weak scorecard is refused, and the gate check enforces both', async () => {
  const { durationProblem, scorecardProblem } = await import(S('clip-rules.mjs'));
  assert.equal(durationProblem(31, {}), null);
  assert.match(durationProblem(47, {}), /over the 40s ceiling/);
  assert.match(durationProblem(47, { long: true }), /no long_why/);
  assert.equal(durationProblem(47, { long: true, long_why: 'the story needs the setup' }), null);
  assert.match(durationProblem(95, { long: true, long_why: 'x' }), /hard cap/);
  assert.equal(durationProblem(47, {}, { ceiling: 60 }), null);                     // the project's own ceiling wins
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
  assert.match(check({ caption: 'This is a game changer.' }).stderr, /never says/);   // the example client's own banned phrase
  assert.match(check({ caption: 'See example.com for more.' }).stderr, /has a link/);
});
