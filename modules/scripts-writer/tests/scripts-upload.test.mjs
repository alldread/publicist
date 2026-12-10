// The rules, the length and overlap checks, and the Google Doc gate. Keyless and offline: a fake gws records calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { scriptProblems, parseCues, lengthBand, at, spokenText, scriptConfig } from '../script-rules.mjs';
import { mdToHtml, spokenWords, normWords, stripIntro, comparePair, overlapReport, lengthRows, uploadAllowed } from '../scripts-upload.mjs';
import { CFG, INTRO, goodScript, para, tmp, runScript, FIX } from './helpers.mjs';

// ---------------------------------------------------------------- script-rules

test('scriptProblems: a good script passes; headings, dashes, banned words and length are caught', () => {
  const s = goodScript();
  assert.deepEqual(scriptProblems(s, { rules: CFG.rules }), []);
  assert.ok(scriptProblems(s.replace('## HOOK / INTRO (read as written)', '## START'), {}).some((p) => /HOOK/.test(p)));
  assert.ok(scriptProblems(s.replace('## SKELETON (riff this)', '## NOTES'), {}).some((p) => /SKELETON/.test(p)));
  assert.ok(scriptProblems(s.replace('The numbers just did not make sense.', 'It was big — really big.'), {}).some((p) => /dash/.test(p)));
  assert.ok(scriptProblems(s.replace('The numbers just did not make sense.', 'It was big - really big.'), {}).some((p) => /hyphen as a dash/.test(p)));
  assert.deepEqual(scriptProblems(s.replace('The numbers just did not make sense.', 'A well-known shop.'), {}), [], 'a hyphen inside a word is fine by default');
  assert.ok(scriptProblems(s.replace('The numbers just did not make sense.', 'A well-known shop.'), { noHyphens: true }).some((p) => /hyphen inside a word/.test(p)));
  assert.ok(scriptProblems(s.replace('The numbers just did not make sense.', 'We always win.'), { rules: CFG.rules }).some((p) => /never says/.test(p)));
  assert.ok(scriptProblems(s, { banned: [{ re: /\bspring order\b/i, why: 'no spring order talk' }] }).some((p) => /spring order/.test(p)));
  const n = spokenWords(s);
  assert.deepEqual(scriptProblems(s, { targetWords: n }), []);
  assert.ok(scriptProblems(s, { targetWords: n * 3 }).some((p) => /spoken words/.test(p)));
  assert.deepEqual(scriptProblems(s.replace('The numbers just did not make sense.', 'It was big — really big.'), { rules: { ...CFG.rules, noDashes: false } }), [], 'a brand that allows dashes is not held to it');
});

test('cues are optional; when asked for they are numbered in order and limited to the tools given', () => {
  const s = goodScript();
  assert.ok(scriptProblems(s, { cues: true }).some((p) => /no cue lines/.test(p)));
  const cued = s.replace('The numbers just did not make sense.', '[EDITOR: G01 · number · on "numbers" · $40,000 | lost]\nThe numbers just did not make sense.')
    .replace('They wanted us', '[EDITOR: G03 · list · on "wanted" · Two things | a | b]\nThey wanted us');
  const { cues, errors } = parseCues(cued);
  assert.equal(cues.length, 2);
  assert.match(errors[0], /should be G02/);
  assert.ok(scriptProblems(cued, { cues: ['number'] }).some((p) => /tool "list" is not allowed/.test(p)));
  assert.equal(spokenWords(cued), spokenWords(s), 'cue lines are never spoken');
});

test('length bands scale with the speaker pace', () => {
  assert.deepEqual(lengthBand(175), { thin: 1700, long: 2700, wpm: 175 });
  assert.equal(at(1700, 140), 1360);
  assert.equal(lengthBand(200).long, 3086);
});

test('scriptConfig: defaults with no brand, files and lists read from a brand', async () => {
  const d = scriptConfig(null);
  assert.equal(d.wpm, 175); assert.equal(d.intro, ''); assert.deepEqual(d.pointers, []);
  assert.equal(d.docs.enabled, false); assert.equal(d.docs.share, 'none');
  const { loadProject } = await import('../../../lib/env.mjs');
  process.env.SOCIAL_MACHINE_HOME = path.join(FIX, 'home');
  const c = scriptConfig(await loadProject('sample'));
  assert.equal(c.intro, INTRO, 'the intro is read from the file the brand names');
  assert.match(c.voiceText, /How Alex talks/);
  assert.deepEqual(c.rules.neverWords, ['always']);
  assert.equal(c.privateCalls, true);
  assert.equal(c.links.length, 1);
});

// ---------------------------------------------------------------- the teleprompter HTML

test('mdToHtml: the read is large, the skeleton small, scaffolding dropped, the brand accent on headings', () => {
  const html = mdToHtml(goodScript(), 'T', { accent: '#E0A526' });
  assert.match(html, /<h2 style="[^"]*#E0A526[^"]*">HOOK \/ INTRO/);
  assert.match(html, /font-size:16pt[^>]*>The numbers just did not make sense/);
  assert.match(html, /<li style="[^"]*13pt[^"]*">the account everybody tries to land/);
  assert.ok(!html.includes('Instagram Reel'), 'the Platform block is dropped');
  assert.ok(!html.includes('<script'), 'nothing runs in a Doc');
  assert.ok(html.includes('&lt;') || !goodScript().includes('<'), 'text is escaped');
});

// ---------------------------------------------------------------- length and overlap

test('lengthRows: words, minutes and THIN or LONG per script', () => {
  const rows = lengthRows([{ name: 'ok', md: goodScript() }, { name: 'thin', md: goodScript().replace(para(60, 'One'), '').replace(para(60, 'Two'), '') }, { name: 'long', md: goodScript().replace(para(60, 'One'), para(300, 'Long')) }], 175);
  assert.equal(rows.find((r) => r.name === 'long').flag, 'LONG');
  assert.equal(rows.find((r) => r.name === 'thin').flag, 'THIN');
  assert.ok(rows[0].words <= rows[1].words, 'shortest first');
});

test('overlap: a copied passage fails, the canonical intro never counts', () => {
  const words = (md) => stripIntro(normWords(spokenText(md)), INTRO);
  const shared = 'when the biggest buyer in town asks you to hold last spring prices for the whole season you should walk away politely';
  const a = { name: 'A', words: words(goodScript().replace('The numbers just did not make sense.', `${shared}.`)) };
  const b = { name: 'B', words: words(goodScript().replace(/One|Two|Three/g, 'Other').replace('The numbers just did not make sense.', `${shared}.`)) };
  const c = { name: 'C', words: normWords(`${INTRO} ${para(30, 'Fresh')}`) };
  const d = { name: 'D', words: stripIntro(normWords(`${INTRO} ${para(30, 'Novel')}`), INTRO) };
  const r = comparePair(a, b);
  assert.ok(r.run.len >= 12, 'the shared sentence is found');
  const rows = overlapReport([a, b]);
  assert.equal(rows[0].status, 'FAIL');
  assert.equal(comparePair({ words: stripIntro(c.words, INTRO) }, d).run.len, 0, 'two scripts that share only the intro do not fail');
  assert.ok(comparePair(c, { words: normWords(`${INTRO} ${para(30, 'Novel')}`) }).run.len >= 12, 'without stripping, the intro would have failed them');
});

test('cli: length and overlap read the brand folder for the date', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, '2026-11-17'));
  fs.writeFileSync(path.join(dir, '2026-11-17', 'YouTube - 2026-11-17 - First.md'), goodScript());
  fs.writeFileSync(path.join(dir, '2026-11-17', 'YouTube - 2026-11-17 - Second.md'), goodScript());
  let r = runScript('scripts-upload.mjs', ['length', '--date', '2026-11-17', '--client', 'sample'], { env: { SM_SCRIPTS_DIR: dir } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /First/); assert.match(r.stdout, /175 words a minute/);
  r = runScript('scripts-upload.mjs', ['overlap', '--date', '2026-11-17', '--client', 'sample'], { env: { SM_SCRIPTS_DIR: dir } });
  assert.equal(r.status, 1, 'two copies of one script fail');
  assert.match(r.stdout, /FAIL/);
  r = runScript('scripts-upload.mjs', ['length', '--date', '2026-11-18', '--client', 'sample'], { env: { SM_SCRIPTS_DIR: dir } });
  assert.equal(r.status, 1);
});

// ---------------------------------------------------------------- the upload gate (the only outbound step)

test('uploadAllowed: only brand enabled AND --upload, never with --dry-run', () => {
  const on = { docs: { enabled: true } }, off = { docs: { enabled: false } };
  assert.equal(uploadAllowed(on, ['--upload']).ok, true);
  assert.equal(uploadAllowed(on, []).ok, false);
  assert.equal(uploadAllowed(off, ['--upload']).ok, false);
  assert.equal(uploadAllowed(on, ['--upload', '--dry-run']).ok, false);
});

function uploadSandbox() {
  const dir = tmp(), work = tmp('sw-cwd-');
  fs.mkdirSync(path.join(dir, '2026-11-17'));
  const file = path.join(dir, '2026-11-17', 'YouTube - 2026-11-17 - First.md');
  fs.writeFileSync(file, goodScript());
  const log = path.join(work, 'gws.log');
  return { dir, work, file, log, env: { SM_SCRIPTS_DIR: dir, GWS_BIN: path.join(FIX, 'bin', 'gws'), FAKE_GWS_LOG: log } };
}
const calls = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

test('upload refuses without scripts.docs.enabled, even with --upload: gws is never started', () => {
  const sb = uploadSandbox();
  const r = runScript('scripts-upload.mjs', ['upload', '--date', '2026-11-17', '--client', 'sample', '--upload'], { env: sb.env, cwd: sb.work });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DRY RUN \(scripts.docs.enabled is not true/);
  assert.deepEqual(calls(sb.log), []);
  assert.equal(fs.readFileSync(sb.file, 'utf8'), goodScript(), 'the script is untouched');
});

test('upload refuses without --upload, even when the brand enables Docs', () => {
  const sb = uploadSandbox();
  const r = runScript('scripts-upload.mjs', ['upload', '--date', '2026-11-17', '--client', 'sample-docs'], { env: sb.env, cwd: sb.work });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DRY RUN \(--upload was not given\)/);
  assert.match(r.stdout, /private to the owner/);
  assert.deepEqual(calls(sb.log), []);
});

test('with both, it uploads through gws, writes the Doc link back, and shares nothing by default', () => {
  const sb = uploadSandbox();
  const r = runScript('scripts-upload.mjs', ['upload', '--date', '2026-11-17', '--client', 'sample-docs', '--upload'], { env: sb.env, cwd: sb.work });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const got = calls(sb.log);
  assert.ok(got.some((a) => a[2] === 'copy'), 'the HTML is copied into a Doc');
  assert.ok(!got.some((a) => a[1] === 'permissions'), 'no sharing unless the brand asks for it');
  assert.match(fs.readFileSync(sb.file, 'utf8'), /^> Google Doc: https:\/\/docs\.google\.com\/document\/d\/DOC1\/edit$/m);
  assert.ok(fs.existsSync(path.join(sb.dir, '2026-11-17', 'uploads.json')));
  assert.deepEqual(fs.readdirSync(sb.work).filter((f) => f.startsWith('.scripts-html-')), [], 'the temp HTML is cleaned up');
});
