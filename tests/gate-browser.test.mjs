// The two review gates, driven in a real headless browser against the real server.
// Skipped when the headless browser is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = name => path.join(ROOT, 'scripts', name);
// the review server signs each submit; give it a throwaway stamp key (children inherit this), never the real one
process.env.PUBLICIST_STAMP_KEY_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-stamp-')), 'review-stamp.key');

let chromium = null, browser = null;
try { ({ chromium } = await import('playwright')); browser = await chromium.launch(); } catch { browser = null; }
const skip = browser ? false : 'the headless browser is not installed';
// a small real PNG for the image cards, made by the browser itself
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
    await page.selectOption('#card-d1 select.magnet', '');          // the reviewer clears the proposed magnet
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
  const { openReview } = await import(path.join(ROOT, 'modules', 'funnel', 'approval.mjs'));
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
