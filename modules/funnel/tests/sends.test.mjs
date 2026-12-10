// Every funnel action that reaches a real person refuses to run without a signed approval from the
// review page, sends each approved item once, and works in --dry-run with no keys. Offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FUNNEL = path.resolve(HERE, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-sends-'));
process.env.SOCIAL_MACHINE_STAMP_KEY_FILE = path.join(root, 'stamp.key');
process.env.SOCIAL_MACHINE_ENV = path.join(root, 'no-env-file');
const { proposeRound, sendApproved } = await import('../common.mjs');
const { makeStamp, stampKey } = await import('../../publish/approval.mjs');
stampKey({ create: true });   // the key the review page makes on its first submit

const items = [
  { id: 'm1', title: 'Add tag kw_pricing', format: 'ManyChat', payload: { action: 'tag', subscriber: '1', tag: 'kw_pricing' } },
  { id: 'm2', title: 'Send flow', format: 'ManyChat', payload: { action: 'send-flow', subscriber: '2', flow: 'ns' } },
  { id: 'm3', title: 'Set a field', format: 'ManyChat', payload: { action: 'set-field', subscriber: '3', field: 'f', value: 1 } },
];
const round = () => { const dir = fs.mkdtempSync(path.join(root, 'round-')); proposeRound(dir, { client: 'Example Garden Co', dateline: 'Test', items }); return dir; };
const stamp = (dir, picks) => fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify(makeStamp(dir, picks)));
const recorder = () => { const calls = []; const fn = async (p, id) => { calls.push(id); return id === 'm3' ? { ok: false, why: 'the API said no' } : { ok: true }; }; return { calls, fn }; };
const quiet = () => {};

test('nothing goes out before the page is submitted, or when the submit was typed by hand', async () => {
  const dir = round();
  const r = recorder();
  await assert.rejects(sendApproved(dir, r.fn, { say: quiet }), /nothing was submitted/);
  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify({ approved: [{ id: 'm1' }] }));
  await assert.rejects(sendApproved(dir, r.fn, { say: quiet }), /no review page stamp/);
  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify({ approved: [{ id: 'm1' }], _submitted: { via: 'review-server', at: 'now', sig: 'f'.repeat(64) } }));
  await assert.rejects(sendApproved(dir, r.fn, { say: quiet }), /does not match/);
  // a genuine stamp, then someone adds an item to the approved list by hand
  stamp(dir, { approved: [{ id: 'm1' }] });
  const sel = JSON.parse(fs.readFileSync(path.join(dir, 'selections.json'), 'utf8'));
  sel.approved.push({ id: 'm2' });
  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify(sel));
  await assert.rejects(sendApproved(dir, r.fn, { say: quiet }), /does not match/);
  assert.deepEqual(r.calls, []);
});

test('only approved, unchanged items go, each once; a failed one can be tried again', async () => {
  const dir = round();
  stamp(dir, { approved: [{ id: 'm1' }, { id: 'm3' }], rejected: ['m2'] });
  const dry = recorder();
  const d = await sendApproved(dir, dry.fn, { dryRun: true, say: quiet });
  assert.deepEqual(d.sent, ['m1', 'm3']);
  assert.deepEqual(dry.calls, [], 'a dry run calls nothing');

  const r = recorder();
  const out = await sendApproved(dir, r.fn, { say: quiet });
  assert.deepEqual(r.calls, ['m1', 'm3']);
  assert.deepEqual(out.sent, ['m1']);
  assert.deepEqual(out.failed.map((f) => f.id), ['m3']);
  assert.deepEqual(out.rejected, ['m2']);

  const again = recorder();
  const out2 = await sendApproved(dir, again.fn, { say: quiet });
  assert.deepEqual(again.calls, ['m3'], 'm1 already went out; m3 failed so it may be tried again');
  assert.match(out2.refused[0].why, /already went out/);

  // the payload on disk changed after the approval: refused
  const payloads = JSON.parse(fs.readFileSync(path.join(dir, 'payloads.json'), 'utf8'));
  payloads.m3.value = 2;
  fs.writeFileSync(path.join(dir, 'payloads.json'), JSON.stringify(payloads));
  const changed = recorder();
  const out3 = await sendApproved(dir, changed.fn, { say: quiet });
  assert.deepEqual(changed.calls, []);
  assert.ok(out3.refused.some((x) => x.id === 'm3' && /changed after it was shown/.test(x.why)));
});

// --- the command line scripts, keyless -------------------------------------------------------------------

const env = {
  PATH: process.env.PATH, HOME: process.env.HOME,
  SOCIAL_MACHINE_ENV: path.join(root, 'no-env-file'),
  SOCIAL_MACHINE_CACHE_DIR: path.join(root, 'cache'),
  SOCIAL_MACHINE_STAMP_KEY_FILE: path.join(root, 'stamp.key'),
  FUNNEL_DB: 'local',
};
const node = (script, args) => spawnSync(process.execPath, [path.join(FUNNEL, script), ...args, '--client', 'example'], { env, encoding: 'utf8' });
const reviewDirIn = (out) => (out.match(/--review "([^"]+)"/) || [])[1];

test('manychat: a tag or flow for a person is a review card first, and never runs unapproved', () => {
  let r = node('manychat.mjs', ['tag', '12345', 'kw_pricing', '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\[dry-run\] would ask the owner: Add tag kw_pricing/);

  r = node('manychat.mjs', ['send-flow', '12345', 'content2026_1']);
  assert.equal(r.status, 0, r.stderr);
  const dir = reviewDirIn(r.stdout);
  assert.ok(dir && fs.existsSync(path.join(dir, 'payloads.json')));
  r = node('manychat.mjs', ['send-flow', '--review', dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nothing was submitted/);

  fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify(makeStamp(dir, { approved: [{ id: 'mc-send-flow-12345' }] })));
  r = node('manychat.mjs', ['send-flow', '--review', dir, '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /would send mc-send-flow-12345/);
  r = node('manychat.mjs', ['send-flow', '--review', dir]);
  assert.equal(r.status, 2, 'approved, but with no key it stops before calling ManyChat');
  assert.match(r.stderr, /MANYCHAT_API_KEY is not set/);
});

test('newsletter retry: failed subscribes become review cards; no retry runs unapproved', () => {
  const rows = path.join(root, 'leads.json');
  fs.writeFileSync(rows, JSON.stringify([
    { id: 'l1', email: 'reader@mail.test', email_norm: 'reader@mail.test', magnet: 'pricing', newsletter_status: 'error', newsletter_tries: 1, created_at: '2026-12-08T10:00:00Z' },
    { id: 'l2', email: 'done@mail.test', email_norm: 'done@mail.test', magnet: 'pricing', newsletter_status: 'subscribed', newsletter_tries: 1 },
    { id: 'l3', email: 'tired@mail.test', email_norm: 'tired@mail.test', magnet: 'pricing', newsletter_status: 'error', newsletter_tries: 5 },
  ]));
  let r = node('db.mjs', ['import', 'leads', rows]);
  assert.equal(r.status, 0, r.stderr);
  r = node('newsletter.mjs', ['retry']);
  assert.equal(r.status, 0, r.stderr);
  const dir = reviewDirIn(r.stdout);
  const payloads = JSON.parse(fs.readFileSync(path.join(dir, 'payloads.json'), 'utf8'));
  assert.deepEqual(Object.keys(payloads), ['lead-l1']);
  assert.equal(payloads['lead-l1'].request.email, 'reader@mail.test');
  assert.ok(!r.stdout.includes('reader@mail.test'), 'the log masks the email');
  r = node('newsletter.mjs', ['retry', '--review', dir, '--dry-run']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nothing was submitted/);
  r = node('newsletter.mjs', ['retry', '--review', dir]);
  assert.equal(r.status, 2, 'no key: refuses before anything');
});

test('every nightly script runs in --dry-run with no keys and no database', () => {
  for (const [script, args, codes] of [
    ['ig-metrics.mjs', ['all', '--dry-run'], [0, 3]],
    ['funnel-state.mjs', ['run', '--dry-run'], [0]],
    ['links.mjs', ['--list'], [0]],
    ['manychat.mjs', ['whoami', '--dry-run'], [0]],
    ['newsletter.mjs', ['check', '--dry-run'], [0]],
  ]) {
    const r = node(script, args);
    assert.ok(codes.includes(r.status), `${script} ${args.join(' ')} exited ${r.status}: ${r.stderr}`);
  }
});
