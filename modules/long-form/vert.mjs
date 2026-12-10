#!/usr/bin/env node
// vert.mjs <job> <name> "<first words> >> <last words>" ["<first words> >> <last words>" ...] --client <slug>
//          [--plan-only] [--still <s>] [--style stack|letterbox|room|push|cutout] [--visuals <file.json>] [--title <t>]
// A vertical clip (30 to 90 s) cut from a finished YouTube edit. Nothing is planned or cut out again: each range is a
// stretch of the long video's own timeline, found by its first and last words, and the studio's LongVert composition
// lays the long plan's slides, definitions, key lines and words out for a phone. vert-plan.mjs picks the ranges.
//   out: <job>/out/vert-<name>.mp4, a 540x960 copy and a frame sheet in <job>/out/preview/
import fs from 'node:fs';
import path from 'node:path';
import { jobDir, outDir, readJSON, writeJSON, logosDir } from './lib/job.mjs';
import { media, exists } from './lib/media.mjs';
import { studioRender } from './lib/studio.mjs';
import { norm, normWords, findPhrase, rangeSeg, placeVisuals, BUSY_PER_MIN } from './lib/vert-rules.mjs';

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith('--')));
const stillAt = argv.includes('--still') ? Number(argv[argv.indexOf('--still') + 1]) : null;
const styleArg = argv.includes('--style') ? argv[argv.indexOf('--style') + 1] : null;   // stack | letterbox | room | push | cutout
// the moves, each optional (left out, the clip cycles through them): --words settle|pop|mark|one|type, --graphic rise|side|pop|drop|wipe, --shot wide|punch|drift|left|tight|right
const VAL = ['--client', '--still', '--style', '--words', '--graphic', '--shot', '--title', '--visuals', '--outro'];
const opt = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : null);
const moves = Object.fromEntries([['words', opt('--words')], ['graphic', opt('--graphic')], ['shot', opt('--shot')]].filter(([, v]) => v));
const pos = argv.filter((a, i) => !a.startsWith('--') && !VAL.includes(argv[i - 1]) && argv[i - 1] !== '--client');
const [id, name, ...ranges] = pos;
if (!id || !name || !ranges.length) { console.error('usage: vert.mjs <job> <name> "<first words> >> <last words>" ... [--plan-only] [--still <s>]'); process.exit(2); }

const dir = jobDir(id);
const plan = readJSON(path.join(dir, 'plan.long.json'));
const W = normWords(plan.words);
/** The index of the first word of a phrase, searched from `from`. */
const find = (phrase, from = 0) => findPhrase(W, phrase, from);
const segs = [];
for (const r of ranges) {
  const [a, b] = r.split('>>').map((x) => x.trim());
  const i = find(a), j = find(b, i) + norm(b).split(' ').length - 1;
  // lead in a breath before the first word (the clip's own first word is on screen at frame 0: no empty first frame); out just after the last, never into the next word
  const { t0, t1, seg } = rangeSeg(plan.words, i, j, !segs.length, plan.duration);
  segs.push(seg);
  console.log(`range: ${t0.toFixed(1)} to ${t1.toFixed(1)} s (${(t1 - t0).toFixed(1)} s) "${plan.words.slice(i, i + 6).map((w) => w.word).join(' ')} ... ${plan.words.slice(j - 4, j + 1).map((w) => w.word).join(' ')}"`);
}
const total = segs.reduce((n, [a, b]) => n + (b - a), 0);
console.log(`clip: ${total.toFixed(1)} s in ${segs.length} piece(s)`);
if (total < 25 || total > 95) console.log(`WARNING: ${total.toFixed(1)} s is outside 30 to 90 s`);

// the footage a clip plays: the base with an even clock (media-ops even), made once per job. A clip starts in the
// middle of the video, and the plain base's clock can run ahead of its frames there, so the voice came in late.
const even = String(plan.base).replace(/(\.m)?\.mp4$/, '.even.mp4');
if (!flags.has('--plan-only') && !exists(even)) {
  console.log('making the even clock copy of the footage (once per job)...');
  await media(['even', plan.base, even, String(plan.fps || 30)], { timeout: 40 * 60000 });
}
plan.base = even;
// the clip's own visuals: --visuals <file.json>, a list of { at: "<words>", end?: "<words>" | hold?: seconds, kind, ... }
// (kinds in LongVert.tsx: number, stamp, line, list, versus, bars). `at` and `end` are found by the words inside the
// clip's ranges, in order; a list's or bars' `ats` (one phrase per row) become seconds after the start. A visual ends
// where `end` starts, or after `hold` seconds (3 by default), and never runs past its range.
let visuals;
if (opt('--visuals')) {
  // time to read it: 2.6 s at least, and 1 s
  // plus 0.3 s a word for longer ones. A visual that cannot have it is cut from the list or given a later end.
  // The maths lives in lib/vert-rules.mjs, shared with the planner (vert-plan.mjs).
  const placed = placeVisuals(plan.words, segs, readJSON(path.resolve(opt('--visuals'))));
  visuals = placed.visuals;
  if (placed.short.length) throw new Error(`not enough time to read:\n  ${placed.short.join('\n  ')}`);
  if (placed.perMin > BUSY_PER_MIN) throw new Error(`too busy: ${visuals.length} visuals in ${total.toFixed(0)} s (one every ${(total / visuals.length).toFixed(1)} s; keep it to one every 4.5 s or slower)`);
  console.log(`visuals: ${visuals.length}, on screen ${visuals.reduce((n, v) => n + v.t1 - v.t0, 0).toFixed(1)} s of ${total.toFixed(1)} s`);
}
const slug = `lf-${id}-vert-${name}`.replace(/[^a-z0-9_-]+/gi, '-');
const file = path.join(dir, `plan.vert.${name}.json`);
// every logo a visual names, as an absolute file the studio copies in (LongVert reads clip.logos[name])
const LOGOS = await logosDir();
const logoNames = [...new Set((visuals || []).flatMap((v) => [v.logo, v.left?.logo, v.right?.logo, ...(v.bars || []).map((b) => b.logo)]).filter(Boolean))];
const logos = Object.fromEntries(logoNames.map((n) => [n, path.join(LOGOS, `${n}.png`)]).filter(([, f]) => fs.existsSync(f)));
writeJSON(file, { ...plan, slug, clip: { segs, ...(Object.keys(logos).length ? { logos } : {}), ...(styleArg ? { style: styleArg } : {}), ...(opt('--title') ? { title: opt('--title') } : {}), ...(Object.keys(moves).length ? { moves } : {}), ...(visuals ? { visuals } : {}), ...(opt('--outro') ? { outro: { video: opt('--outro') } } : {}) } });
if (flags.has('--plan-only')) process.exit(0);

const O = outDir(id);
fs.mkdirSync(path.join(O, 'preview'), { recursive: true });
const onLine = (l) => { if (/^\[studio\]/.test(l)) console.log(l); };
if (stillAt != null) {
  const png = path.join(O, 'preview', `vert-${name}-${stillAt}.png`);
  await studioRender(file, { composition: 'LongVert', out: png, args: ['--still', String(stillAt)], onLine });
  console.log(png);
  process.exit(0);
}
const final = path.join(O, `vert-${name}.mp4`);
await studioRender(file, { composition: 'LongVert', out: final, onLine });
if (!exists(final)) throw new Error('the clip did not come out of the render');
const prev = path.join(O, 'preview', `vert-${name}.mp4`), sheet = path.join(O, 'preview', `vert-${name}.sheet.jpg`);
await media(['preview', final, prev, '540', '960']);
await media(['sheet', final, sheet, '8', '180']);
console.log(`done: ${final}\npreview: ${prev}\nsheet: ${sheet}`);
