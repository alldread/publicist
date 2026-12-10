// End to end, offline: tiny clips generated with ffmpeg into a temp brand folder, transcripts beside them (the
// sidecar engine), then scan -> transcribe -> tag (a stand in for Claude) -> build the catalog -> search, in process
// and through the command line. Nothing is written outside the temp folder; nothing is sent anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOD = path.resolve(HERE, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-library-'));
const ENV = { SOCIAL_MACHINE_ENV: path.join(TMP, 'none.env'), SOCIAL_MACHINE_HOME: TMP, SOCIAL_MACHINE_CACHE_DIR: path.join(TMP, 'cache') };
Object.assign(process.env, ENV);
for (const k of ['OPENAI_API_KEY', 'GROQ_API_KEY', 'GPU_HOST', 'SOCIAL_MACHINE_CLIENT']) delete process.env[k];
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;

const PROJECT = path.join(TMP, 'projects', 'demo');
const BRAND = `name: Alex Sample
brand_name: Example Garden Co
content:
  pillars: [Pricing and margin, Seasonal cash flow]
posting:
  timezone: America/Chicago
library:
  roots:
    - { path: footage, name: footage }
  sources:
    - { match: "Course/", slug: course, label: Pricing course, kind: course, order: number }
    - { match: "Events/", slug: events, label: Live events, kind: event }
  vocabulary: "Example Garden Co, hanging baskets, bedding annuals"
paths:
  tags: catalogs/tags
  footage_catalog: catalogs/footage.md
`;

// what each clip "says": [seconds, words]
const SCRIPTS = {
  'Course/1 - Bundles.mp4': [70, ['Price the bundle and never the flat.', 'A flat of annuals costs eleven dollars and sells for twelve.', 'Pair it with soil and fertilizer.', 'The bundle holds the margin.', 'Matching the big box price loses money.', 'So raise the bundle price in spring.', 'Customers see the value.']],
  'Course/2 - Spring cash.mp4': [70, ['Spring cash comes in early.', 'Spend it late, after Mother\'s Day.', 'Keep three months of payroll aside.', 'Seasonal cash flow decides the winter.', 'Order perennials on terms.', 'Pay the nursery in June.', 'That is the whole trick.']],
  'Events/2026-04-02/Q and A.mov': [40, ['Somebody asks about hiring for the spring rush.', 'Hire in February, train in March.', 'Seasonal staff need one clear job.', 'That is how you keep them.']],
};

function srt(seconds, sentences) {
  const step = seconds / sentences.length;
  const t = (s) => { const ms = Math.round(s * 1000); return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
  return sentences.map((s, i) => `${i + 1}\n${t(i * step)} --> ${t((i + 1) * step - 0.2)}\n${s}\n`).join('\n');
}

test('fixture library: scan, transcribe, tag, build and search', { skip: hasFfmpeg ? false : 'ffmpeg and ffprobe are not installed' }, async () => {
  fs.mkdirSync(PROJECT, { recursive: true });
  fs.writeFileSync(path.join(PROJECT, 'brand.yaml'), BRAND);
  for (const [n, [rel, [secs, lines]]] of Object.entries(SCRIPTS).entries()) {
    const file = path.join(PROJECT, 'footage', rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${['green', 'blue', 'red'][n]}:s=64x36:d=${secs}:r=2`, '-f', 'lavfi', '-i', `sine=f=${220 + 110 * n}:d=${secs}`, '-shortest', '-c:v', 'mpeg4', '-c:a', 'aac', '-b:a', '32k', file]);
    assert.equal(r.status, 0, String(r.stderr));
    fs.writeFileSync(file.replace(/\.[^.]+$/, '.srt'), srt(secs, lines));
  }
  // a byte identical copy in another folder: the catalog keeps one
  fs.mkdirSync(path.join(PROJECT, 'footage', 'Backup'), { recursive: true });
  fs.copyFileSync(path.join(PROJECT, 'footage', 'Course/1 - Bundles.mp4'), path.join(PROJECT, 'footage', 'Backup', 'bundles copy.mp4'));

  const { loadProject } = await import('../../../lib/env.mjs');
  const F = await import('../footage.mjs');
  const { tagItem } = await import('../tag.mjs');
  const S = await import('../search.mjs');
  const project = await loadProject('demo');
  const ctx = F.context(project);

  // scan
  const inv = F.scan(ctx);
  assert.equal(inv.totals.files, 4);
  assert.equal(inv.totals.dupes, 1, 'the backup copy is a duplicate');
  assert.equal(inv.totals.items, 3);
  const items = F.itemsOf(inv);
  assert.deepEqual(items.map((f) => f.id).sort(), ['course-001', 'course-002', 'events-001']);
  assert.equal(items.find((f) => f.id === 'course-001').where, 'footage/Course/1 - Bundles.mp4');
  fs.mkdirSync(ctx.dir, { recursive: true });
  fs.writeFileSync(ctx.inventory, JSON.stringify(inv));
  // ids are frozen: a rescan keeps them
  assert.deepEqual(F.itemsOf(F.scan(ctx)).map((f) => f.id).sort(), ['course-001', 'course-002', 'events-001']);

  // transcribe from the sidecar transcripts
  for (const f of items) await F.transcribeItem(ctx, f, { engine: 'sidecar' });
  const ready = F.readyItems(ctx, inv);
  assert.equal(ready.length, 3);

  // tag: a stand in for Claude that answers from the stamped lines (and gets one stamp wrong the first time)
  let first = true;
  for (const r of ready) {
    const lines = fs.readFileSync(r.tagtxt, 'utf8');
    const stamps = lines.trim().split('\n').map((l) => l.slice(0, 5));
    const words = lines.toLowerCase();
    const pillar = words.includes('cash') ? 'Seasonal cash flow' : 'Pricing and margin';
    const ask = async () => {
      const moments = r.item_kind === 'long'
        ? [{ start: first ? '00:01' : stamps[0], end: stamps[2], title: words.includes('bundle') ? 'Price the bundle, never the flat' : 'Spend spring cash late', why: 'A whole idea with numbers.', pillar }]
        : [{ start: stamps[0], end: stamps[stamps.length - 1], title: 'Hire in February', why: 'One clear rule.', pillar }];
      first = false;
      return JSON.stringify({ topic: `What ${r.title} teaches`, keywords: words.includes('bundle') ? ['bundle pricing', 'margin', 'annuals', 'big box', 'spring'] : words.includes('payroll') ? ['seasonal cash flow', 'payroll', 'perennials', 'terms', 'winter'] : ['hiring', 'seasonal staff', 'spring rush', 'training', 'retention'], pillars: [pillar], speaker: 'self', moments, skip: false, take_of: 'hiring', take_quality: 'clean' });
    };
    const inv2 = F.itemsOf(inv).find((f) => f.id === r.id);
    const res = await tagItem(r, { brief: 'brief', lines, ask, validate: (t) => F.validateTag(t, inv2, stamps, ctx) });
    assert.ok(res.ok, `${r.id}: ${res.errors.join('; ')}`);
    fs.mkdirSync(path.dirname(r.out), { recursive: true });
    fs.writeFileSync(r.out, JSON.stringify(res.tag, null, 2));
  }
  assert.equal(F.readyItems(ctx, inv).length, 0, 'everything tagged');

  // build the catalog note and the manifest
  const man = F.buildManifest(ctx, inv);
  assert.equal(man.totals.tagged, 3);
  fs.writeFileSync(ctx.manifest, JSON.stringify(man));
  const note = F.renderNote(man, ctx);
  fs.mkdirSync(path.dirname(ctx.note), { recursive: true });
  fs.writeFileSync(ctx.note, note);
  assert.match(note, /# Footage library: Alex Sample/);
  assert.match(note, /`@00:00 to 00:40` Price the bundle, never the flat/);
  assert.match(note, /Backup\/bundles copy\.mp4` is a copy of `course-001`/);
  assert.ok(ctx.note.startsWith(PROJECT), 'the catalog lives in the brand folder');

  // search, in process
  const hits = S.find(S.documents(S.sources(project)), 'spring cash payroll', { k: 3 });
  assert.equal(hits[0].id, 'course-002');
  assert.equal(hits[0].type, 'moment');
  assert.equal(hits[0].where, 'footage/Course/2 - Spring cash.mp4');

  // and through the command line, with no keys at all
  const env = { PATH: process.env.PATH, HOME: TMP, ...ENV };
  const cli = spawnSync(process.execPath, [path.join(MOD, 'search.mjs'), 'bundle margin', '--client', 'demo', '--json'], { env, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout)[0].id, 'course-001');
  const build = spawnSync(process.execPath, [path.join(MOD, 'footage.mjs'), 'build', '--client', 'demo'], { env, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  assert.match(build.stdout, /tagged 3/);
  const dry = spawnSync(process.execPath, [path.join(MOD, 'footage.mjs'), 'transcribe', '--client', 'demo', '--engine', 'openai', '--dry-run', '--force'], { env, encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /3 files/);
});

test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
