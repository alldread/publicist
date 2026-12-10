// The scripts shelf page: one local HTML file, newest batch first, nothing deployed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { collect, parseScript, hookBlurb, descriptionOf, renderArchive } from '../scripts-archive.mjs';
import { goodScript, tmp, runScript } from './helpers.mjs';

function shelf() {
  const dir = tmp();
  for (const [date, name, doc] of [['2026-11-10', 'Older One', ''], ['2026-11-17', 'Newer One', 'https://docs.google.com/document/d/DOC1/edit'], ['2026-11-17', 'Another New One', '']]) {
    fs.mkdirSync(path.join(dir, date), { recursive: true });
    const md = goodScript().replace('# We Spent Nine Months Chasing the Biggest Account in Town', `# ${name}`).replace('> Google Doc: (filled in by scripts-upload.mjs)', `> Google Doc: ${doc || '(filled in by scripts-upload.mjs)'}`);
    fs.writeFileSync(path.join(dir, date, `YouTube - ${date} - ${name}.md`), md);
  }
  fs.writeFileSync(path.join(dir, '2026-11-17', 'notes.md'), '# not a script');
  fs.writeFileSync(path.join(dir, 'requests.json'), '{}');
  return dir;
}

test('parseScript: title, question, category, Doc link, blurb and description', () => {
  const s = parseScript(goodScript(), { file: '/x/YouTube - 2026-11-17 - A.md', date: '2026-11-17' });
  assert.equal(s.title, 'We Spent Nine Months Chasing the Biggest Account in Town');
  assert.equal(s.category, 'Operating');
  assert.equal(s.question, 'Should a garden center take a big account if the terms leave almost no profit?');
  assert.equal(s.docUrl, '', 'the placeholder is not a link');
  assert.equal(s.idea, 'the-big-account');
  assert.match(hookBlurb(goodScript()), /^We spent six to nine months/);
  assert.match(descriptionOf(goodScript()), /^Alex Sample explains/);
  assert.ok(!descriptionOf(goodScript()).includes('Editor Notes'));
});

test('collect: only script files, newest date first', () => {
  const items = collect(shelf());
  assert.deepEqual(items.map((i) => i.title), ['Another New One', 'Newer One', 'Older One']);
  assert.equal(items[1].docUrl, 'https://docs.google.com/document/d/DOC1/edit');
});

test('renderArchive: one section per date, a Doc link or the local file, a copy button, everything escaped', () => {
  const items = collect(shelf());
  items[0].title = 'Tom <b>&</b> "Co"';
  const html = renderArchive(items, { name: 'Alex Sample', generated: new Date('2026-11-17T15:00:00Z') });
  assert.match(html, /^<!doctype html>/);
  assert.equal((html.match(/<section /g) || []).length, 2);
  assert.ok(html.indexOf('November 17') < html.indexOf('November 10'), 'newest first');
  assert.match(html, /Open Doc<span class="visually-hidden"> for /);
  assert.match(html, /href="file:\/\//);
  assert.match(html, /data-copy="Alex Sample explains/);
  assert.ok(html.includes('Tom &lt;b&gt;&amp;&lt;/b&gt; &quot;Co&quot;'));
  assert.ok(!html.includes('<b>&</b>'));
  const empty = renderArchive([], {});
  assert.match(empty, /No scripts yet/);
});

test('cli: build writes the page into the scripts folder and deploys nothing', () => {
  const dir = shelf();
  const r = runScript('scripts-archive.mjs', ['build', '--client', 'sample'], { env: { SM_SCRIPTS_DIR: dir } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /3 scripts across 2 date/);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(html, /--accent: #E0A526/, 'the brand colors are used');
  assert.match(html, /Fraunces/);
});
