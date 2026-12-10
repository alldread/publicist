// The doors to the outside: articles onto the site and text changes on YouTube or a podcast host go
// out only when approved on the review page (signed stamp), unchanged since shown, and never twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-search-'));
process.env.SOCIAL_MACHINE_STAMP_KEY_FILE = path.join(root, 'stamp.key');
process.env.SOCIAL_MACHINE_ENV = path.join(root, 'no-env-file');
const { stageReview, publishApproved } = await import('../articles-publish.mjs');
const { planChanges, applyApproved } = await import('../youtube.mjs');
const { makeStamp, stampKey } = await import('../../publish/approval.mjs');
stampKey({ create: true });

const stamp = (dir, approved, rejected = []) => fs.writeFileSync(path.join(dir, 'selections.json'),
  JSON.stringify(makeStamp(dir, { approved: approved.map((id) => ({ id })), rejected })));
const md = (title) => `---\ntitle: "${title}"\n---\n\nBody of ${title}.\n`;
const older = '---\ntitle: "Older"\n---\n\nYou set your winter cash aside early.\n';
const olderLinked = older.replace('winter cash', '[winter cash](/blog/winter-cash)');

function setup() {
  const dir = fs.mkdtempSync(path.join(root, 'review-'));
  const content = fs.mkdtempSync(path.join(root, 'site-'));
  fs.writeFileSync(path.join(content, 'older.md'), older);
  const drafts = { 'winter-cash': md('Winter cash'), 'spring-pricing': md('Spring pricing') };
  stageReview(dir, { client: 'Example Garden Co', dateline: 'Test', articles: [
    { slug: 'winter-cash', title: 'Winter cash', markdown: drafts['winter-cash'], inbound: [{ file: 'older.md', before: older, after: olderLinked, phrase: 'winter cash' }] },
    { slug: 'spring-pricing', title: 'Spring pricing', markdown: drafts['spring-pricing'] },
  ] });
  return { dir, content, drafts, draftOf: (slug) => drafts[slug] ?? null };
}

test('publish refuses everything before the page is submitted', () => {
  const s = setup();
  const r = publishApproved({ dir: s.dir, contentDir: s.content, draftOf: s.draftOf });
  assert.deepEqual(r.published, []);
  assert.ok(!fs.existsSync(path.join(s.content, 'winter-cash.md')));
});

test('publish refuses a selections file typed by hand or edited after the stamp', () => {
  const s = setup();
  fs.writeFileSync(path.join(s.dir, 'selections.json'), JSON.stringify({ approved: [{ id: 'winter-cash' }], _submitted: { via: 'review-server' } }));
  let r = publishApproved({ dir: s.dir, contentDir: s.content, draftOf: s.draftOf, only: ['winter-cash'] });
  assert.equal(r.published.length, 0); assert.match(r.refused[0].reason, /does not match|stamp/);
  stamp(s.dir, ['winter-cash']);
  const sel = JSON.parse(fs.readFileSync(path.join(s.dir, 'selections.json'), 'utf8'));
  sel.approved.push({ id: 'spring-pricing' });
  fs.writeFileSync(path.join(s.dir, 'selections.json'), JSON.stringify(sel));
  r = publishApproved({ dir: s.dir, contentDir: s.content, draftOf: s.draftOf });
  assert.equal(r.published.length, 0); assert.match(r.refused[0].reason, /does not match/);
});

test('publish copies only approved, unchanged articles, adds the planned link, and never twice', () => {
  const s = setup();
  stamp(s.dir, ['winter-cash'], ['spring-pricing']);
  const dry = publishApproved({ dir: s.dir, contentDir: s.content, draftOf: s.draftOf, dry: true });
  assert.deepEqual(dry.published, ['winter-cash']);
  assert.ok(!fs.existsSync(path.join(s.content, 'winter-cash.md')), 'a dry run writes nothing');
  const r = publishApproved({ dir: s.dir, contentDir: s.content, draftOf: s.draftOf });
  assert.deepEqual(r.published, ['winter-cash']);
  assert.equal(fs.readFileSync(path.join(s.content, 'winter-cash.md'), 'utf8'), s.drafts['winter-cash']);
  assert.equal(fs.readFileSync(path.join(s.content, 'older.md'), 'utf8'), olderLinked);
  assert.ok(!fs.existsSync(path.join(s.content, 'spring-pricing.md')), 'a rejected article stays out');
  const again = publishApproved({ dir: s.dir, contentDir: s.content, draftOf: s.draftOf });
  assert.deepEqual(again.published, []); assert.match(again.refused[0].reason, /already/);
});

test('publish refuses an article changed after it was shown', () => {
  const s = setup();
  stamp(s.dir, ['winter-cash']);
  s.drafts['winter-cash'] += '\nA sentence added after the review.\n';
  const r = publishApproved({ dir: s.dir, contentDir: s.content, draftOf: s.draftOf });
  assert.deepEqual(r.published, []); assert.match(r.refused[0].reason, /changed after it was shown/);
});

test('publish skips the link edit when the older post changed since the review opened', () => {
  const s = setup();
  stamp(s.dir, ['winter-cash']);
  fs.writeFileSync(path.join(s.content, 'older.md'), older + '\nA new paragraph by hand.\n');
  const r = publishApproved({ dir: s.dir, contentDir: s.content, draftOf: s.draftOf });
  assert.deepEqual(r.published, ['winter-cash']);
  assert.equal(r.skippedLinks[0].reason, 'that post changed since the review opened');
  assert.ok(!fs.readFileSync(path.join(s.content, 'older.md'), 'utf8').includes('](/blog/winter-cash)'));
});

const rows = [
  { channel: 'main', id: 'vid1', title: 'Pricing spring plants', oldDescription: 'Old one.', newDescription: 'Old one.\n\nRead the full breakdown: https://example.com/blog/x', why: 'adds a link' },
  { channel: 'main', id: 'vid2', title: 'Winter cash', oldDescription: 'Old two.', newDescription: 'Old two.\n\nGo deeper on this topic: https://example.com/topics/y', why: 'adds a link' },
];
function ytSetup(live) {
  const dir = fs.mkdtempSync(path.join(root, 'yt-'));
  planChanges(dir, { client: 'Example Garden Co', dateline: 'Test', rows });
  const writes = [];
  const opts = { dir, journal: path.join(dir, 'applied.jsonl'), getLive: async (r) => ({ snippet: { description: live[r.id] } }), write: async (r, l, text) => { writes.push([r.id, text]); live[r.id] = text; } };
  return { dir, writes, opts };
}

test('YouTube writes happen only for stamped approvals whose live text still matches, journaled first', async () => {
  const live = { vid1: 'Old one.', vid2: 'Edited by hand since.' };
  const s = ytSetup(live);
  let r = await applyApproved(s.opts);
  assert.deepEqual(r.written, []); assert.equal(s.writes.length, 0);
  stamp(s.dir, ['vid1', 'vid2']);
  r = await applyApproved(s.opts);
  assert.deepEqual(r.written, ['vid1']);
  assert.match(r.refused.find((x) => x.id === 'vid2').reason, /live text changed/);
  assert.equal(fs.readFileSync(s.opts.journal, 'utf8').trim().split('\n').length, 1);
  r = await applyApproved(s.opts);
  assert.deepEqual(r.written, []); assert.equal(s.writes.length, 1, 'never twice');
});

test('a changed plan after the submit approves nothing', async () => {
  const live = { vid1: 'Old one.', vid2: 'Old two.' };
  const s = ytSetup(live);
  stamp(s.dir, ['vid1']);
  const plan = JSON.parse(fs.readFileSync(path.join(s.dir, 'plan.json'), 'utf8'));
  plan.rows[0].newDescription = 'Something else entirely.';
  fs.writeFileSync(path.join(s.dir, 'plan.json'), JSON.stringify(plan));
  const r = await applyApproved(s.opts);
  assert.deepEqual(r.written, []); assert.match(r.refused[0].reason, /changed after it was shown/);
});
