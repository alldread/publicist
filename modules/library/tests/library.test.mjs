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
const ENV = { PUBLICIST_ENV: path.join(TMP, 'none.env'), PUBLICIST_HOME: TMP, PUBLICIST_CACHE_DIR: path.join(TMP, 'cache') };
Object.assign(process.env, ENV);
for (const k of ['OPENAI_API_KEY', 'GROQ_API_KEY', 'GPU_HOST', 'PUBLICIST_CLIENT']) delete process.env[k];
const { parseDate, inZone, sourceOf, titleOf, normStem, sortKey, dedupe, groupSessions, assignIds, parseAstats, pickChannels, toTagtxt, mmss, toSec, validateTag, voiceShare, voiceCheck, cutShards, suspectNames, promptEcho } = await import('../footage.mjs');
const { chunkPlan, stitchChunks, toVtt, toSrt, parseCaptions } = await import('../transcribe.mjs');
const { tagItem, speakerRuns, validateEpisodeTag } = await import('../tag.mjs');
const { pickWide, transcriptText, keepUsed, unused, parseChapters } = await import('../bank.mjs');
const { find } = await import('../search.mjs');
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
  fs.mkdirSync(path.join(PROJECT, 'footage', 'Backup'), { recursive: true });
  fs.copyFileSync(path.join(PROJECT, 'footage', 'Course/1 - Bundles.mp4'), path.join(PROJECT, 'footage', 'Backup', 'bundles copy.mp4'));

  const { loadProject } = await import('../../../lib/env.mjs');
  const F = await import('../footage.mjs');
  const { tagItem } = await import('../tag.mjs');
  const S = await import('../search.mjs');
  const project = await loadProject('demo');
  const ctx = F.context(project);

  const inv = F.scan(ctx);
  assert.equal(inv.totals.files, 4);
  assert.equal(inv.totals.dupes, 1, 'the backup copy is a duplicate');
  assert.equal(inv.totals.items, 3);
  const items = F.itemsOf(inv);
  assert.deepEqual(items.map((f) => f.id).sort(), ['course-001', 'course-002', 'events-001']);
  assert.equal(items.find((f) => f.id === 'course-001').where, 'footage/Course/1 - Bundles.mp4');
  fs.mkdirSync(ctx.dir, { recursive: true });
  fs.writeFileSync(ctx.inventory, JSON.stringify(inv));
  assert.deepEqual(F.itemsOf(F.scan(ctx)).map((f) => f.id).sort(), ['course-001', 'course-002', 'events-001']);

  for (const f of items) await F.transcribeItem(ctx, f, { engine: 'sidecar' });
  const ready = F.readyItems(ctx, inv);
  assert.equal(ready.length, 3);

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

  const hits = S.find(S.documents(S.sources(project)), 'spring cash payroll', { k: 3 });
  assert.equal(hits[0].id, 'course-002');
  assert.equal(hits[0].type, 'moment');
  assert.equal(hits[0].where, 'footage/Course/2 - Spring cash.mp4');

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

const ctx = {
  sources: [
    { slug: 'events', label: 'Live events', kind: 'event', order: 'time', test: (p) => p.startsWith('Events/') },
    { slug: 'course', label: 'Pricing course', kind: 'course', order: 'number', test: (p) => p.startsWith('Course/') },
  ],
};
const PILLARS = ['Pricing and margin', 'Seasonal cash flow'];
const mk = (where, duration_s, bytes) => ({ where, rel_path: where.slice(where.indexOf('/') + 1), ext: where.split('.').pop().toLowerCase(), duration_s, bytes, audio: { channels: 2, streams: 1 }, source: sourceOf(where, ctx).slug });

test('dates: camera and recorder file names, container times in the brand zone, folders, file times', () => {
  assert.deepEqual(parseDate('x/DJI_20260402101530_0001_D.MP4', null, null), { date: '2026-04-02', time: '10:15:30', source: 'filename' });
  assert.deepEqual(parseDate('x/2026-04-02 10-25-32.mkv', null, null), { date: '2026-04-02', time: '10:25:32', source: 'filename' });
  assert.equal(parseDate('x/NINJVP_S001_S001_T004.MOV', '2026-04-02T09:00:00.000000Z', null).time, '09:00:00');
  const c = parseDate('Events/clip.mov', '2026-04-02T15:00:00Z', null, { timezone: 'America/Chicago' });
  assert.deepEqual([c.date, c.time, c.source], ['2026-04-02', '10:00:00', 'container']);
  assert.equal(parseDate('Course 2024/render 2026.mp4', '2026-01-05T10:00:00Z', null).source, 'folder', 'the folder year wins over a later render');
  assert.equal(parseDate('Events/Mar 24/x.mp4', null, null).date, '2024-03');
  assert.equal(parseDate('x.mp4', null, Date.parse('2026-05-01T12:00:00Z'), { timezone: 'UTC' }).source, 'mtime');
  assert.equal(inZone('2026-03-08T10:30:00Z', 'America/Chicago').time, '05:30:00', 'daylight saving handled');
});

test('names: sources from the brand, top folder otherwise; titles; stems; sort order', () => {
  assert.equal(sourceOf('footage/Events/2026-04-02/a.mov', ctx).kind, 'event');
  assert.deepEqual(sourceOf('footage/Odds/b.mp4', ctx), { slug: 'odds', label: 'Odds', kind: 'misc', order: 'time' });
  assert.equal(titleOf('x/NINJVP_S001_S001_T012.MOV'), 'Take 12');
  assert.equal(titleOf('x/2 - Spring cash.mp4'), '2 - Spring cash');
  assert.equal(normStem('a/3 Thing - Screen.mp4'), normStem('b/3 Thing - Face.mov'));
  const a = { order: 'number', leaf: 'Course', rel_path: 'Course/10 - Ten.mp4' }, b = { order: 'number', leaf: 'Course', rel_path: 'Course/2 - Two.mp4' };
  assert.ok(sortKey(b)[1] < sortKey(a)[1], 'lesson 2 before lesson 10');
});

test('duplicates: audio sidecars, same name and length, raw copies', () => {
  const files = [
    mk('footage/Events/DJI_1_0021_D.MP4', 600.1, 9e8),
    mk('footage/Events/DJI_1_0021_D.WAV', 600.1, 2e8),
    mk('footage/Course/1 - Intro.mp4', 300.5, 1e8),
    mk('footage/Course/Final/1 - Intro.mov', 300.47, 9e8),
    mk('footage/Course/5 Lesson.mp4', 500.0, 1e8),
    mk('footage/Course/raw/2022-07-12 10-25-32.mkv', 500.3, 3e8),
    mk('footage/Course/3 Thing - Face.mp4', 90.0, 5e7),
    mk('footage/Course/3 Thing - Screen.mp4', 90.1, 4e7),
  ];
  dedupe(files, { rawDirs: /(^|\/)(raw)(\/|$)/i });
  const by = (w) => files.find((f) => f.where === w);
  assert.equal(by('footage/Events/DJI_1_0021_D.WAV').skip, 'sidecar');
  assert.equal(by('footage/Events/DJI_1_0021_D.MP4').audio_sidecar, 'footage/Events/DJI_1_0021_D.WAV');
  assert.equal(by('footage/Course/1 - Intro.mp4').dupe_of, 'footage/Course/Final/1 - Intro.mov', 'the higher bitrate master is kept');
  assert.equal(by('footage/Course/raw/2022-07-12 10-25-32.mkv').dupe_rule, 'raw-copy');
  assert.equal(by('footage/Course/3 Thing - Screen.mp4').dupe_of, 'footage/Course/3 Thing - Face.mp4');
});

test('duplicates: renamed byte identical copies collapse by fingerprint, same size different bytes do not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-fp-'));
  const buf = Buffer.alloc(3_000_000, 7), other = Buffer.from(buf); other[2_999_999] = 9;
  const [a, b, c] = ['a', 'b', 'c'].map((n) => path.join(dir, `${n}.mp4`));
  fs.writeFileSync(a, buf); fs.writeFileSync(b, buf); fs.writeFileSync(c, other);
  const files = [{ ...mk('footage/Old/x.mp4', 497, 3e6), abs: a }, { ...mk('footage/New/C0001.MP4', 497, 3e6), abs: b }, { ...mk('footage/New/C0002.MP4', 497, 3e6), abs: c }];
  dedupe(files);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(files.filter((f) => f.dupe_rule === 'fingerprint').length, 1);
  assert.equal(files[2].dupe_of, undefined);
});

test('sessions and frozen ids', () => {
  const t = (where, date, time, dur) => ({ where, rel_path: where, source: 'events', source_label: 'Live events', kind: 'event', order: 'time', date, time, duration_s: dur });
  const items = [t('Events/a.mov', '2026-04-02', '09:00:00', 200), t('Events/b.mov', '2026-04-02', '09:05:00', 60), t('Events/c.mov', '2026-04-02', '15:00:00', 100), t('Events/d.mov', '2026-04-03', '10:00:00', 50)];
  assignIds(items, ['events-007']);
  assert.deepEqual(items.map((i) => i.id), ['events-008', 'events-009', 'events-010', 'events-011'], 'new ids follow the highest one ever used');
  const sessions = groupSessions(items);
  assert.deepEqual(sessions.map((s) => s.id), ['events/2026-04-02', 'events/2026-04-02-2', 'events/2026-04-03']);
});

test('audio: the live stereo pair, a single lav otherwise, silence is null', () => {
  const pair = 'Channel: 1\nRMS level dB: -93.4\nChannel: 2\nRMS level dB: -93.3\nChannel: 3\nRMS level dB: -20.61\nChannel: 4\nRMS level dB: -20.59\n';
  assert.deepEqual(pickChannels(parseAstats(pair)), [2, 3]);
  assert.deepEqual(pickChannels(parseAstats('Channel: 1\nRMS level dB: -20.7\nChannel: 2\nRMS level dB: -86\nChannel: 3\nRMS level dB: -23.2\n')), [0]);
  assert.equal(pickChannels(parseAstats('Channel: 1\nRMS level dB: -inf\n')), null);
});

test('transcripts: overlapping pieces stitch without doubles; captions round trip; stamped lines', () => {
  const p = chunkPlan(1197.1);
  assert.deepEqual(p[0], { i: 0, start: 0, len: 605, owns: [0, 600] });
  assert.equal(p[1].start, 595);
  const segs = stitchChunks([
    { start: 0, owns: [0, 600], segments: [{ start: 1, end: 4, text: 'first' }, { start: 597, end: 601, text: 'straddle' }, { start: 601, end: 604, text: 'tail seen twice' }] },
    { start: 595, owns: [600, Infinity], segments: [{ start: 2, end: 6, text: 'straddle' }, { start: 6, end: 9, text: 'tail seen twice' }] },
  ]);
  assert.deepEqual(segs.map((s) => s.text), ['first', 'straddle', 'tail seen twice']);
  assert.deepEqual(parseCaptions(toSrt(segs)).map((s) => s.start), segs.map((s) => s.start));
  assert.deepEqual(parseCaptions(toVtt(segs)).map((s) => s.text), segs.map((s) => s.text));
  const long = [];
  for (let t = 0; t < 6100; t += 4) long.push({ start: t, end: t + 4, text: t % 12 === 0 ? 'Ends here.' : 'more words' });
  const lines = toTagtxt(long).trim().split('\n');
  assert.ok(lines.every((l) => /^\d{2,3}:\d{2}  \S/.test(l)));
  assert.equal(mmss(6002), '100:02');
  assert.deepEqual(toTagtxt([{ start: 590, end: 594, text: 'before.' }, { start: 745, end: 749, text: 'after.' }]).trim().split('\n'), ['09:50  before.', '12:25  after.']);
});

const stamps = ['00:00', '00:13', '00:27', '00:41', '00:55', '01:08', '01:21', '01:35', '01:48', '02:02', '02:15', '02:29', '02:43', '02:56', '03:10', '03:24', '03:38', '03:52', '04:05'];
const item = { id: 'events-005', duration_s: 258.5, kind: 'event' };
const good = () => ({
  id: 'events-005', kind: 'long', read_to: '04:05', topic: 'How to price a spring bundle so the margin holds', speaker: 'self',
  keywords: ['bundle pricing', 'margin', 'spring', 'flats', 'annuals', 'discounting', 'big box', 'soil', 'fertilizer', 'value'],
  pillars: ['Pricing and margin'],
  moments: [
    { start: '00:13', end: '01:08', title: 'Price the bundle, never the flat', why: 'A complete idea with a landing line.', pillar: 'Pricing and margin' },
    { start: '01:21', end: '02:43', title: 'Why matching the big box price loses money', why: 'Concrete numbers.', pillar: 'Pricing and margin' },
    { start: '02:56', end: '03:52', title: 'Spring cash comes early, spend it late', why: 'Standalone.', pillar: 'Seasonal cash flow' },
    { start: '03:24', end: '04:05', title: 'A fourth', why: 'Standalone.', pillar: 'Seasonal cash flow' },
  ], skip: false,
});
const opts = { pillars: PILLARS, publicNames: ['Alex Sample'], persona: 'Alex Sample' };

test('validator: a good tag passes; invented stamps, wrong pillars, uppercase keywords and unread files fail', () => {
  assert.deepEqual(validateTag(good(), item, stamps, opts).errors, []);
  let t = good(); t.moments[0].start = '159:00';
  assert.ok(validateTag(t, item, stamps, opts).errors.some((e) => /not the stamp of any transcript line/.test(e)), 'a line number is not a stamp');
  t = good(); t.moments[0].end = '01:00';
  assert.ok(!validateTag(t, item, stamps, opts).ok, 'a computed stamp fails');
  t = good(); t.pillars = ['Marketing'];
  assert.ok(validateTag(t, item, stamps, opts).errors.some((e) => /not one of/.test(e)));
  t = good(); t.keywords[0] = 'Bundle Pricing';
  assert.ok(validateTag(t, item, stamps, opts).errors.some((e) => /lowercase/.test(e)));
  t = good(); t.read_to = '03:52';
  assert.ok(validateTag(t, item, stamps, opts).errors.some((e) => /read the whole file/.test(e)));
  t = good(); t.moments[1].end = '01:35';
  assert.ok(validateTag(t, item, stamps, opts).errors.some((e) => /20 s to 6 min/.test(e)));
});

test('validator: skips, other speakers, one line takes, and audience names in event tags', () => {
  const skip = { id: item.id, kind: 'long', read_to: '04:05', skip: true, reason: 'b-roll', topic: 'crowd shots', keywords: [], pillars: [], moments: [] };
  assert.ok(validateTag(skip, item, stamps, opts).ok);
  assert.ok(!validateTag({ ...skip, reason: 'boring' }, item, stamps, opts).ok);
  assert.ok(validateTag({ ...good(), speaker: 'other', moments: [] }, item, stamps, opts).ok);
  const take = { id: 'takes-003', duration_s: 17, kind: 'takes' };
  const tt = { id: 'takes-003', kind: 'take', read_to: '00:00', topic: 'Hook read', speaker: 'self', keywords: ['bundle', 'spring', 'margin', 'flats', 'price'], pillars: ['Pricing and margin'], moments: [{ start: '00:00', end: '00:00', title: 'Hook', why: 'whole take', pillar: 'Pricing and margin' }], skip: false };
  assert.deepEqual(validateTag(tt, take, ['00:00'], opts).errors, []);
  const named = good(); named.moments[0].why = 'Answering Jordan Blake about his nursery in town.';
  const r = validateTag(named, item, stamps, opts);
  assert.ok(r.ok && r.warns.some((w) => /Jordan Blake/.test(w)));
  assert.deepEqual(suspectNames('Talking with Alex Sample today.', ['Alex Sample']), []);
});

test('voice check: a moment on someone else fails, mixed warns', () => {
  const windows = [];
  for (let t = 0; t < 180; t += 4) windows.push({ start: t, end: t + 4, sim: t >= 60 && t < 120 ? 0.15 : 0.62, label: t >= 60 && t < 120 ? 'other' : 'self' });
  const speaker = { self_share: 0.67, spoken_s: 180, windows };
  assert.equal(voiceShare(speaker, 0, 60).share, 1);
  assert.equal(voiceShare(speaker, 0, 4), null);
  const r = voiceCheck({ speaker: 'self', moments: [{ start: '00:00', end: '00:55' }, { start: '01:05', end: '01:55' }, { start: '00:30', end: '01:30' }] }, speaker, 'Alex');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /moment 2 .*not Alex/);
  assert.ok(r.warns.some((w) => /moment 3 .*mixed/.test(w)));
  assert.deepEqual(speakerRuns(speaker), ['00:00 to 01:00 self', '01:00 to 02:00 other', '02:00 to 03:00 self']);
});

test('shards: one source per batch, 90 minutes or 40 items, a small tail folds in', () => {
  const its = Array.from({ length: 45 }, (_, i) => ({ id: `e-${i}`, source: 'events', session: 'events/d1', seq: i, duration_s: 60 }));
  its.push({ id: 'c-1', source: 'course', session: 'course/main', seq: 1, duration_s: 300 });
  const sh = cutShards(its);
  assert.deepEqual(sh.map((s) => [s.source, s.items.length]), [['events', 45], ['course', 1]]);
});

test('tagger: the mechanical fields are set, a bad answer is sent back with its errors and fixed', async () => {
  const lines = stamps.map((s) => `${s}  words about bundles`).join('\n');
  const prompts = [];
  const answers = [
    JSON.stringify({ ...good(), id: 'wrong', read_to: '01:00', moments: [{ ...good().moments[0], start: '00:14' }, ...good().moments.slice(1)] }),
    JSON.stringify(good()),
  ];
  const r = await tagItem({ ...item, item_kind: 'long', title: 'Spring' }, { brief: 'BRIEF', lines, ask: async (p) => { prompts.push(p); return `Here you go:\n${answers.shift()}`; }, validate: (t) => validateTag(t, item, stamps, opts) });
  assert.ok(r.ok, r.errors.join('; '));
  assert.equal(r.rounds, 1);
  assert.equal(r.tag.id, 'events-005');
  assert.equal(r.tag.read_to, '04:05');
  assert.match(prompts[1], /00:14" is not the stamp/);
  const never = await tagItem({ ...item, item_kind: 'long', title: 'x' }, { brief: 'B', lines, ask: async () => 'no json here', validate: () => ({ ok: true }) });
  assert.equal(never.ok, false);
});

test('episode tags: stamps must exist, pillars from the brand', () => {
  const t = { topic: 'x', keywords: ['a b', 'c', 'd'], pillars: ['Pricing and margin'], moments: [{ start: '00:13', end: '00:41', pillar: 'Pricing and margin' }] };
  assert.ok(validateEpisodeTag(t, stamps, PILLARS).ok);
  assert.ok(!validateEpisodeTag({ ...t, moments: [{ start: '00:14', end: '00:41', pillar: 'Pricing and margin' }] }, stamps, PILLARS).ok);
});

test('prompt echo: the transcriber repeating its vocabulary is caught', () => {
  const vocab = 'Example Garden Co. hanging baskets, bedding annuals, perennials, mulch, potting soil, fertilizer.';
  assert.ok(promptEcho('hanging baskets, bedding annuals, perennials, mulch, potting soil', vocab));
  assert.ok(!promptEcho('we sold hanging baskets in May', vocab));
});

const chapters = [{ t: 0, title: 'Hook' }, { t: 51, title: 'Two shops' }, { t: 110, title: 'The test' }, { t: 172, title: 'Your check' }, { t: 263, title: 'The number' }, { t: 320, title: 'Spring' }, { t: 377, title: 'Price' }, { t: 461, title: 'Why' }, { t: 535, title: 'More' }];
test('bank: a wide section of whole chapters, the words with chapter marks, used pieces stay used', () => {
  const w = pickWide(chapters, 608);
  assert.ok(w.t1 - w.t0 >= 180 && w.t1 - w.t0 <= 330);
  assert.notEqual(w.t0, 0);
  assert.equal(pickWide([{ t: 0, title: 'a' }], 120), null);
  assert.equal(transcriptText([{ start: 0.1, text: 'We sold out.' }, { start: 51.2, text: 'Two shops.' }], chapters.slice(0, 2)), '[0:00] Hook\nWe sold out.\n\n[0:51] Two shops\nTwo shops.\n');
  assert.deepEqual(parseChapters('0:00 Hook\n1:02:03 Late'), [{ t: 0, title: 'Hook' }, { t: 3723, title: 'Late' }]);
  const fresh = keepUsed([{ id: 'a' }, { id: 'b' }], { pieces: [{ id: 'a', used: '2026-12-10' }] });
  assert.deepEqual(unused({ pieces: fresh }).map((p) => p.id), ['b']);
});

test('search: a moment on the topic beats the file it came from', () => {
  const docs = [
    { kind: 'footage', type: 'file', id: 'a', topic: 'Bundles', text: 'bundle pricing margin flats' },
    { kind: 'footage', type: 'moment', id: 'a', title: 'Price the bundle', text: 'price the bundle not the flat margin' },
    { kind: 'podcast', type: 'moment', id: 'p1', title: 'Hiring for spring', text: 'hiring seasonal staff spring rush' },
  ];
  const hits = find(docs, 'bundle margin', { k: 5 });
  assert.deepEqual(hits.map((h) => `${h.type}:${h.id}`), ['moment:a']);
  assert.equal(find(docs, 'seasonal staff', { kind: 'footage' }).length, 0);
});
