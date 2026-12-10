// The approval step every outbound action in search and funnel goes through. Offline, no keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openReview, readApproval, requireApproved, markUsed, fingerprint, cardFor } from '../approval.mjs';
import { makeStamp } from '../../publish/approval.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sm-approval-'));
process.env.PUBLICIST_STAMP_KEY_FILE = path.join(tmp(), 'stamp.key');
const items = [
  { id: 'a1', title: 'First thing', format: 'Article', payload: { body: 'hello' } },
  { id: 'a2', title: 'Second thing', format: 'Email', payload: { body: 'world' } },
];
const submit = (dir, sel) => fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify(sel));

test('openReview writes a send mode page the plugin gate accepts', () => {
  const dir = tmp();
  openReview(dir, { client: 'Example Garden Co', dateline: 'Review 2026-12-09', items });
  const d = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  assert.equal(d.mode, 'send');
  assert.deepEqual(d.directions.map((x) => [x.id, x.hook, x.lane, x.format]), [['a1', 'First thing', 'core', 'Article'], ['a2', 'Second thing', 'core', 'Email']]);
  assert.ok(fs.existsSync(path.join(dir, 'index.html')));
  assert.throws(() => cardFor({ id: 'bad id', title: 'x' }), /letters, digits/);
  assert.throws(() => openReview(dir, { client: 'x', dateline: 'y', items: [items[0], items[0]] }), /used twice/);
});

test('nothing is approved until the stamped page is submitted', () => {
  const dir = tmp();
  openReview(dir, { client: 'Example Garden Co', dateline: 'R', items });
  assert.throws(() => requireApproved(dir, 'a1', items[0].payload), /nothing was submitted/);
  submit(dir, { approved: [{ id: 'a1' }], rejected: ['a2'] });          // typed by hand, no stamp
  assert.equal(readApproval(dir).approved.size, 0);
  assert.throws(() => requireApproved(dir, 'a1', items[0].payload), /no stamp/);
});

test('a stamped approval sends exactly what was shown, once', () => {
  const dir = tmp();
  openReview(dir, { client: 'Example Garden Co', dateline: 'R', items });
  submit(dir, { approved: [{ id: 'a1' }], rejected: ['a2'], _submitted: { via: 'review-server', at: 'now' } });
  assert.equal(readApproval(dir).stamped, false);
  submit(dir, makeStamp(dir, { approved: [{ id: 'a1', note: 'fine' }], rejected: ['a2'] }));
  const r = readApproval(dir);
  assert.deepEqual([...r.approved], ['a1']);
  assert.deepEqual([...r.rejected], ['a2']);
  assert.equal(r.notes.a1, 'fine');
  assert.ok(requireApproved(dir, 'a1', { body: 'hello' }));
  assert.throws(() => requireApproved(dir, 'a2', items[1].payload), /not approved/);
  assert.throws(() => requireApproved(dir, 'a1', { body: 'hello, changed' }), /changed after it was shown/);
  markUsed(dir, 'a1');
  assert.throws(() => requireApproved(dir, 'a1', { body: 'hello' }), /already went out/);
});

test('fingerprint ignores key order', () => {
  assert.equal(fingerprint({ a: 1, b: [1, { c: 2, d: 3 }] }), fingerprint({ b: [1, { d: 3, c: 2 }], a: 1 }));
  assert.notEqual(fingerprint({ a: 1 }), fingerprint({ a: 2 }));
});
