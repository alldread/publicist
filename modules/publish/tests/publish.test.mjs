// Publishing: the approval stamp on every poster, every dry run, and the pure rules. No keys, no network.
import { ROOT, tmp, cleanEnv, runNode, makeGate, STAMP_KEY_FILE } from './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const P = name => path.join('modules', 'publish', name);
const imp = name => import(path.join(ROOT, 'modules', 'publish', name));

// a throwaway brand with the publish settings filled in
function brand(extra = '') {
  const home = tmp('sm-home-');
  const dir = path.join(home, 'projects', 'acme'); fs.mkdirSync(dir, { recursive: true });
  const base = fs.readFileSync(path.join(ROOT, 'projects', 'example', 'brand.yaml'), 'utf8').replace(/^slug: example/m, 'slug: acme');
  fs.writeFileSync(path.join(dir, 'brand.yaml'), `${base}\npublish:\n  youtube:\n    day: saturday\n    time: "09:00"\n    launch_swap_minutes: 60\n  phone:\n    enabled: false\n${extra}`);
  return { SOCIAL_MACHINE_HOME: home };
}

test('every publishing script answers --help without a key', () => {
  for (const f of ['approval.mjs', 'youtube.mjs', 'youtube-studio.mjs', 'instagram.mjs', 'reminders.mjs', 'watch.mjs', 'intake.mjs', 'archive.mjs', 'phone/phone.mjs']) {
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
  // a stamp typed by hand
  assert.match(verifyStamp(await makeGate({ items, approve: ['a'], stamped: 'forged' })).why, /written or changed by hand/);
  // no submit at all
  assert.match(verifyStamp(await makeGate({ items, approve: ['a'], stamped: null })).why, /no selections\.json/);
  assert.match(verifyStamp(await makeGate({ items, approve: ['a'], stamped: false })).why, /carries no stamp/);
  // the picks edited after the submit
  const edited = await makeGate({ items, approve: ['a'] });
  const sp = path.join(edited, 'selections.json'); const s = JSON.parse(fs.readFileSync(sp, 'utf8')); s.approved.push({ id: 'b' }); fs.writeFileSync(sp, JSON.stringify(s));
  assert.match(verifyStamp(edited).why, /written or changed by hand/);
  // the data changed after the submit
  const stale = await makeGate({ items, approve: ['a'] });
  fs.writeFileSync(path.join(stale, 'data.json'), fs.readFileSync(path.join(stale, 'data.json'), 'utf8').replace('"x"', '"changed"'));
  assert.match(verifyStamp(stale).why, /data\.json changed after the reviewer submitted/);
  // the file changed after the submit
  const swapped = await makeGate({ items, approve: ['a'] });
  fs.writeFileSync(path.join(swapped, 'a.mp4'), 'another cut');
  assert.throws(() => requireApproval({ gateDir: swapped, id: 'a', file: path.join(swapped, 'a.mp4') }), /changed after approval/);
  // a file made from an approved one is checked through its source
  assert.equal(requireApproval({ gateDir: good, id: 'a', file: '/tmp/zoomed.mp4', source: path.join(good, 'a.mp4') }).item.id, 'a');
  // a different stamp key (another computer, or a key made up to sign by hand) does not verify
  const other = makeStamp; // same function, different key below
  const key = fs.readFileSync(STAMP_KEY_FILE, 'utf8');
  fs.writeFileSync(STAMP_KEY_FILE, 'f'.repeat(64));
  try { assert.match(verifyStamp(good).why, /does not match/); } finally { fs.writeFileSync(STAMP_KEY_FILE, key); }
  assert.ok(other);
});

test('the chat escape hatch is loud and written down', async () => {
  const gate = await makeGate({ items: [{ id: 'a', kind: 'clip', assets: ['a.mp4'], caption: 'x' }], stamped: null });
  const cache = tmp('sm-cache-');
  const r = runNode(P('approval.mjs'), ['check', gate, 'a'], { SOCIAL_MACHINE_CACHE_DIR: cache });
  assert.equal(r.status, 1); assert.match(r.stderr, /NOT APPROVED: no selections\.json/);
  const { requireApproval } = await imp('approval.mjs');
  process.env.SOCIAL_MACHINE_CACHE_DIR = cache;
  requireApproval({ gateDir: gate, id: 'a', allowChat: true });
  assert.ok(fs.readdirSync(cache, { recursive: true }).some(f => String(f).endsWith('approvals-by-chat.jsonl')));
});

test('youtube: the weekly slot in the brand zone, across a clock change, one a week', async () => {
  const { nextSlot, slotConfig } = await imp('youtube.mjs');
  const cfg = slotConfig({ day: 'saturday', time: '09:00' }, 'America/Chicago');
  const s1 = nextSlot({ now: new Date('2030-03-06T12:00:00Z'), config: cfg });             // a Wednesday
  assert.equal(s1.date, '2030-03-09'); assert.equal(s1.publishAt, '2030-03-09T15:00:00.000Z');   // still standard time
  const s2 = nextSlot({ now: new Date('2030-03-06T12:00:00Z'), config: cfg, taken: [s1.publishAt] });
  assert.equal(s2.date, '2030-03-16'); assert.equal(s2.publishAt, '2030-03-16T14:00:00.000Z');   // daylight time: an hour earlier in UTC
  assert.equal(nextSlot({ now: new Date('2030-03-09T14:30:00Z'), config: cfg }).date, '2030-03-16');   // under two hours away: next week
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
  // approved and unchanged: the approval passes and only the missing sign in stops it
  assert.match(runNode(P('youtube.mjs'), [...up, '--gate', gate, '--id', 'v1'], env).stderr, /no YouTube sign in|OAuth client/);
  const sch = runNode(P('youtube.mjs'), ['schedule', gate, '--id', 'v1', '--client', 'acme', '--dry-run'], env);
  assert.equal(sch.status, 0, sch.stderr); assert.match(sch.stdout, /the review page approved this gate/); assert.match(sch.stdout, /Saturday/);
  const forged = await makeGate({ items: [{ id: 'v1', kind: 'long-video', title: 'T', caption: 'x', assets: ['v1.mp4'] }], approve: ['v1'], stamped: 'forged' });
  assert.match(runNode(P('youtube.mjs'), ['schedule', forged, '--id', 'v1', '--client', 'acme'], env).stderr, /written or changed by hand/);
  assert.match(runNode(P('youtube.mjs'), ['make-public', 'abc', '--client', 'acme', '--gate', forged, '--id', 'v1'], env).stderr, /written or changed by hand/);
  assert.match(runNode(P('youtube.mjs'), ['thumbnail', 'abc', '--client', 'acme', '--file', path.join(gate, 'v1.png')], env).stderr, /needs --gate/);
});

test('youtube reply: only the approved reply, to the comment it answers', async () => {
  const env = brand();
  const gate = await makeGate({ items: [{ id: 'q1', kind: 'reply', caption: 'Price the slow month first.', context: { comment: 'How?', commentId: 'C1' } }], approve: ['q1'] });
  const base = ['reply', '--client', 'acme', '--parent', 'C1', '--gate', gate, '--id', 'q1'];
  assert.equal(runNode(P('youtube.mjs'), ['reply', '--client', 'acme', '--parent', 'C1', '--text', 'Anything.', '--dry-run'], env).status, 0);
  assert.match(runNode(P('youtube.mjs'), [...base, '--text', 'Something the reviewer never saw.'], env).stderr, /not the reply the reviewer approved/);
  assert.match(runNode(P('youtube.mjs'), ['reply', '--client', 'acme', '--parent', 'C2', '--gate', gate, '--id', 'q1', '--text', 'Price the slow month first.'], env).stderr, /answers comment C1, not C2/);
  assert.match(runNode(P('youtube.mjs'), [...base, '--text', 'Price the slow month first.'], env).stderr, /no YouTube sign in|OAuth client/);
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
  assert.equal(ok.status, 2); assert.match(ok.stderr, /Instagram is not set up/);       // approved: only the missing token stops it
});

test('phone: an entry needs an approved reel and a draft name that matches its day', async () => {
  const { phoneEntry } = await imp('phone/phone.mjs');
  const e = phoneEntry({ gateDir: '/g', id: 'r1', date: '2030-01-14', draftName: '0114 pricing', caption: 'Know your cost before you set a price.' });
  assert.equal(e.draft, '0114'); assert.equal(e.status, 'drafted'); assert.match(e.captionStart, /^Know your cost/);
  assert.throws(() => phoneEntry({ gateDir: '/g', id: 'r1', date: '2030-01-14', draftName: '0115 pricing', caption: 'Know your cost before you set a price.' }), /starts 0115/);
  assert.throws(() => phoneEntry({ gateDir: '/g', id: 'r1', date: '2030-01-14', draftName: 'pricing', caption: 'Long enough caption here.' }), /MMDD name/);
  const env = brand();
  const gate = await makeGate({ items: [{ id: 'r1', kind: 'reel', assets: ['r1.mp4'], caption: 'Know your cost before you set a price.' }, { id: 'i1', kind: 'ig-image', assets: ['i1.png'], caption: 'An image caption here.' }], approve: ['r1', 'i1'] });
  const add = id => ['add', '--client', 'acme', '--gate', gate, '--id', id, '--date', '2030-01-14', '--draft-name', '0114 pricing', '--dry-run'];
  const ok = runNode(P('phone/phone.mjs'), add('r1'), env);
  assert.equal(ok.status, 0, ok.stderr); assert.match(ok.stdout, /dry-run OK/);
  assert.match(runNode(P('phone/phone.mjs'), add('i1'), env).stderr, /the phone posts reels only/);
  const forged = await makeGate({ items: [{ id: 'r1', kind: 'reel', assets: ['r1.mp4'], caption: 'x' }], approve: ['r1'], stamped: 'forged' });
  assert.match(runNode(P('phone/phone.mjs'), ['add', '--client', 'acme', '--gate', forged, '--id', 'r1', '--date', '2030-01-14', '--draft-name', '0114 x'], env).stderr, /written or changed by hand/);
  assert.match(runNode(P('phone/phone.mjs'), ['run', '--client', 'acme'], env).stdout, /phone posting is off/);
  // the python driver itself refuses to run without the node front door
  const py = spawnSync('python3', [path.join(ROOT, P('phone/phone-publish.py'))], { encoding: 'utf8' });
  if (!py.error) assert.equal(py.status, 1);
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
  const now = Date.parse('2030-01-10T15:00:00Z');                                       // a Thursday
  const posts = [{ id: 'e', status: 'error', dueAt: '2030-01-09T15:00:00Z', text: 'x' }, { id: 'l', status: 'scheduled', dueAt: '2030-01-10T12:00:00Z', text: 'y' }, { id: 'ok', status: 'scheduled', dueAt: '2030-01-11T12:00:00Z', text: 'z' }];
  assert.deepEqual(postFindings('instagram', posts, now).map(f => f.key), ['err:e', 'late:l']);
  assert.equal(quietFinding('tiktok', [], now, 5, '2030-01').length, 1);
  assert.equal(quietFinding('tiktok', posts, now, 5, '2030-01').length, 0);
  const cfg = { dow: 6, hh: 9, mm: 0, tz: 'America/Chicago' };
  assert.match(slotFinding([], now, cfg, 2)[0].line, /2030-01-12/);
  assert.equal(slotFinding([{ publishAt: '2030-01-12T15:00:00Z' }], now, cfg, 2).length, 0);
  assert.equal(slotFinding([], Date.parse('2030-01-07T15:00:00Z'), cfg, 2).length, 0);   // Monday: too early to worry
  assert.equal(archiveDue([{ gateDir: 'g', id: 'a', publishAt: '2030-01-01T00:00:00Z' }, { gateDir: 'g', id: 'b', publishAt: '2030-01-09T00:00:00Z' }], {}, now, 7).length, 1);
  assert.equal(recordingFinding(now - 9 * 86400e3, now, 8, '2030-01-01').length, 1);
  const f = [{ key: 'a', line: 'A' }, { key: 'b', line: 'B' }];
  assert.deepEqual(fresh(f, ['a']).news.map(x => x.key), ['b']);
});

test('intake: finished takes only, new ones only, inside the window; archive keeps finals and cleans only its own folders', async () => {
  const L = await imp('intake-lib.mjs');
  const tz = 'America/Chicago';
  const start = Date.parse('2030-01-14T16:00:00Z') / 1000;                                // 10:00 in Chicago
  const rows = [
    { name: '2030-01-14 10-00-00.mkv', size: 9e9, mtime: start + 1800 }, { name: '2030-01-14 10-00-00.mp4', size: 9e9, mtime: start + 1800 },   // 30 min, big: ready
    { name: '2030-01-14 11-00-00.mkv', size: 1e9, mtime: start + 3700 },                                                                      // still recording
    { name: '2030-01-14 12-00-00.mp4', size: 5e7, mtime: start + 7400 },                                                                      // 3 min: a test
    { name: 'notes.txt', size: 1, mtime: start },
    { name: 'phone clip.mov', size: 3e9, mtime: start + 9000, seconds: 900 },                                                                 // no time in the name, measured: ready
  ];
  const takes = L.describeTakes(rows, { now: start + 20000, tz });
  assert.deepEqual(takes.map(t => [t.name, t.kind]), [['2030-01-14 10-00-00.mp4', 'ready'], ['2030-01-14 11-00-00.mp4', 'recording'], ['2030-01-14 12-00-00.mp4', 'skipped'], ['phone clip.mov', 'ready']]);
  assert.equal(L.describeTakes(rows, { now: start + 1850, tz })[0].kind, 'recording');     // changed a minute ago
  assert.deepEqual(L.newTakes(takes, start + 60).map(t => t.name), ['2030-01-14 11-00-00.mp4', '2030-01-14 12-00-00.mp4', 'phone clip.mov']);
  assert.throws(() => L.newTakes(takes, null), /no high water mark/);
  assert.equal(L.inWindow(new Date('2030-01-15T04:00:00Z'), { start: '21:00', end: '07:00', tz }), true);   // 22:00 local
  assert.equal(L.inWindow(new Date('2030-01-14T18:00:00Z'), { start: '21:00', end: '07:00', tz }), false);  // noon local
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
  const on = { ...p, data: { ...p.data, trials: { enabled: true }, replies: { enabled: true }, jobs: { auto: true, trials: false } } };
  const jobs = buildJobs(on, { platform: 'darwin', node: '/usr/local/bin/node', localTz: 'America/Chicago' });
  assert.ok(jobs.every(j => j.label === `com.socialmachine.example.${j.job}`));
  assert.deepEqual(jobs.filter(j => j.wanted).map(j => j.job).sort(), ['auto', 'replies']);   // the jobs block wins
  assert.equal(isWanted(p, JOBS.find(j => j.job === 'replies')), false);
  const cl = jobs.find(j => j.job === 'cliploop');
  assert.deepEqual(cl.times, [{ Hour: 6, Minute: 15 }, { Hour: 13, Minute: 0 }]);
  assert.match(cl.plist, /<key>StartCalendarInterval<\/key>/); assert.match(cl.plist, /--client<\/string>\n {4}<string>example/);
  assert.match(jobs.find(j => j.job === 'replies').plist, /<integer>120<\/integer>/);
  const own = buildJobs({ ...p, data: { ...p.data, loops: { clip_loop: { run_times: ['05:00'] } } } }, { platform: 'darwin', node: '/n', localTz: 'America/Chicago' });
  assert.deepEqual(own.find(j => j.job === 'cliploop').times, [{ Hour: 5, Minute: 0 }]);            // the brand's own run times win
  assert.deepEqual(localTimes(['06:15'], 'America/Chicago', 'America/New_York', new Date('2030-01-14T12:00:00Z')), [{ Hour: 7, Minute: 15 }]);
  assert.match(cronLine({ args: ['/n', '/s'], when: { every: 2 }, logFile: '/l' }), /^\*\/2 \* \* \* \* '\/n' '\/s' >> '\/l' 2>&1$/);
  assert.match(cronLine({ args: ['/n'], when: { at: [] }, times: [{ Hour: 6, Minute: 15 }, { Hour: 13, Minute: 15 }], logFile: '/l' }), /^15 6,13 \* \* \* /);
  if (process.platform === 'darwin') {
    const f = path.join(tmp('sm-plist-'), 'job.plist'); fs.writeFileSync(f, cl.plist);
    assert.equal(spawnSync('/usr/bin/plutil', ['-lint', f], { encoding: 'utf8' }).status, 0);
  }
  const before = fs.existsSync(path.join(process.env.HOME, 'Library', 'LaunchAgents')) ? fs.readdirSync(path.join(process.env.HOME, 'Library', 'LaunchAgents')).filter(f => f.includes('socialmachine.acme')).length : 0;
  const pr = runNode('modules/loops/schedule-jobs.mjs', ['print', '--client', 'acme'], brand('replies:\n  enabled: true\n'));
  assert.equal(pr.status, 0, pr.stderr); assert.match(pr.stdout, /com\.socialmachine\.acme\.replies/);
  const after = fs.existsSync(path.join(process.env.HOME, 'Library', 'LaunchAgents')) ? fs.readdirSync(path.join(process.env.HOME, 'Library', 'LaunchAgents')).filter(f => f.includes('socialmachine.acme')).length : 0;
  assert.equal(after, before, 'print installs nothing');
});

test('the throwaway stamp key is the one in use (never the real one)', () => {
  assert.equal(cleanEnv().SOCIAL_MACHINE_STAMP_KEY_FILE, STAMP_KEY_FILE);
  assert.ok(!STAMP_KEY_FILE.includes('.config'));
});
