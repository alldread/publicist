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
process.env.SOCIAL_MACHINE_STAMP_KEY_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-stamp-')), 'review-stamp.key');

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

test('A gate of replies, an episode and a recut: each card shows what is judged, and only the approved one passes the posting check', { skip }, async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-gate-')), 'own');
  assert.equal(gate('init', dir).status, 0);
  fs.writeFileSync(path.join(dir, 'e1.mp3'), 'x'); fs.writeFileSync(path.join(dir, 'r2.mp4'), 'y');
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({
    mode: 'creative', client: 'Alex Sample', dateline: 'Replies and the episode',
    creatives: [
      { id: 'q1', kind: 'reply', caption: 'Start with the cost of the slow month, then set the price.', context: { platform: 'YouTube', comment: 'How do you price for the slow season?', author: 'A viewer', videoTitle: 'Pricing in January', url: 'https://example.com/v/1' } },
      { id: 'e1', kind: 'episode', title: 'Episode 12: the January problem', caption: 'Show notes.', assets: ['e1.mp3'] },
      { id: 'r2', kind: 'recut', title: 'New hook', caption: 'A caption.', assets: ['r2.mp4'], duration: 21 },
    ],
  }));
  assert.equal(gate('check', dir).status, 0, gate('check', dir).stderr);
  const proc = await serve(dir, 7914);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto('http://127.0.0.1:7914/');
    await page.waitForSelector('#card-q1');
    assert.match(await page.textContent('#card-q1'), /How do you price for the slow season\?/);
    assert.match(await page.textContent('#card-q1'), /Comment reply/);
    assert.equal(await page.$$eval('#card-e1 audio', a => a.length), 1);
    if (process.env.SM_SHOTS) await page.screenshot({ path: path.join(process.env.SM_SHOTS, 'own-kinds-phone.png'), fullPage: true });
    await page.click('#card-q1 .toggle .appr');
    await page.click('#card-e1 .toggle .rej');
    await page.click('#submitBtn');
    await page.waitForSelector('#overlay.show');
    assert.deepEqual(errors, []);
  } finally { await page.close(); proc.kill(); }
  const check = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'modules', 'publish', 'approval.mjs'), 'check', dir, ...a], { encoding: 'utf8' });
  assert.equal(check('q1').status, 0, check('q1').stderr);
  assert.match(check('e1').stderr, /it was rejected/);
  assert.match(check('r2').stderr, /nobody approved it/);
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
