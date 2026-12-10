#!/usr/bin/env node
// run.mjs <footage> [<footage> ...] --client <slug>: one talking head recording in, a finished YouTube video, its
// vertical shorts, the title, description, chapters and six thumbnails out. Nothing is posted.
//
//   node modules/long-form/run.mjs talk.mp4 --client example
//   node modules/long-form/run.mjs cam-a.mp4 cam-b.mov --client example --look fullframe --shorts 2
//   node modules/long-form/run.mjs --job talk-20261209 --client example            (resume, or run again after a note)
//   node modules/long-form/run.mjs --job talk-20261209 --client example --note "shorter intro" --steps plan,cutout,render
//
// Options:
//   --job <id>       the job to make or resume (default: the first file's name and today's date)
//   --look <look>    studio | loft | gallery | paper | ink | split (the speaker cut out on a stage) | fullframe | letterbox
//                    (default: brand.yaml long_form.look, else ink)
//   --shorts <n>     how many vertical shorts the planner picks, 0 to 10 (default: long_form.shorts, else 3)
//   --steps <list>   which steps to run, in order (default: ingest,plan,cutout,render,extras)
//   --note "<text>"  a change for the whole job (a redo); the next plan keeps what the note does not name
//   --plan-only      stop after the plan (ingest and plan only), to read edit.long.json before anything renders
//
// Steps (each one is its own script, run as `node <step>.mjs <job> --client <slug>`, and resumes where it stopped):
//   ingest   probe, sync two cameras by sound, words with times, the ums      -> words.json, marks.json
//   plan     one Claude call picks the cut, the shorts, the cards; code checks -> edit.long.json, edit.shorts.json
//   cutout   bases per video, the room plate, the speaker's matte              -> bases.json, cutout.json
//   render   voice master, studio render, previews, loudness                  -> out/*.mp4, outputs.json
//   extras   meta.json (title, description, chapters) and the thumbnails      -> meta.json, thumbs/
// Later, by hand: slides.mjs (place a slide deck), overlays.mjs --force (redraft the graphics), splice-head.mjs (a new
// opening without a full render), vert-plan.mjs (vertical clips from the finished long video).
//
// Job folder: <cache>/<client>/long-form/<job>/ (cache: ~/.cache/social-machine, SOCIAL_MACHINE_CACHE_DIR moves it).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { clientSlug, wantsHelp } from '../../lib/env.mjs';
import { jobDir, footageDir, readJSON, writeJSON, newJobId, checkId, LOOKS, MODULE } from './lib/job.mjs';
import { loadSettings } from './lib/settings.mjs';

const STEPS = ['ingest', 'plan', 'cutout', 'render', 'extras'];
const MEDIA = /\.(mp4|mov|m4v|mkv|webm|avi|mts|m2ts|mxf|wav|mp3|m4a|aac|flac)$/i;
const argv = process.argv.slice(2);

function usage(code = 0) {
  const head = fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1);
  const end = head.findIndex((l) => !l.startsWith('//'));
  console.log(head.slice(0, end).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(code);
}
if (wantsHelp(argv)) usage(0);

const VAL = new Set(['--client', '--job', '--look', '--shorts', '--steps', '--note']);
const opt = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : null; };
const files = argv.filter((a, i) => !a.startsWith('--') && !VAL.has(argv[i - 1]));
const die = (m) => { console.error(`[long-form] ${m}`); process.exit(1); };

const slug = clientSlug(argv);
if (!slug) die('no client given: pass --client <slug>');
process.env.SOCIAL_MACHINE_CLIENT = slug;   // the steps read it through clientSlug()

let settings;
try { settings = await loadSettings(); } catch (e) { die(e.message); }

// ---- the job ----
const sources = [];
for (const f of files) {
  const abs = path.resolve(f);
  if (!fs.existsSync(abs)) die(`no such file: ${f}`);
  if (fs.statSync(abs).isDirectory()) for (const n of fs.readdirSync(abs).sort()) { if (MEDIA.test(n) && !n.startsWith('.')) sources.push(path.join(abs, n)); }
  else if (MEDIA.test(abs)) sources.push(abs);
  else die(`not a video or audio file: ${f}`);
}
let id;
try { id = checkId(opt('job') || (sources[0] ? newJobId(sources[0]) : '')); } catch (e) { die(sources.length ? e.message : 'give the footage (a file or a folder), or --job <id> to resume one'); }
const dir = jobDir(id, slug);
const jobFile = path.join(dir, 'job.json');
const job = readJSON(jobFile, null) || { id, client: slug, created: new Date().toISOString(), files: [] };
if (!sources.length && !job.files.length) die(`job "${id}" has no footage yet: give the files`);
if (opt('look')) { if (!LOOKS.includes(opt('look'))) die(`--look must be one of ${LOOKS.join(', ')}`); job.look = opt('look'); }
job.look ||= LOOKS.includes(settings.look) ? settings.look : 'ink';
if (opt('shorts') != null) job.shorts = Math.max(0, Math.min(10, Math.round(Number(opt('shorts')) || 0)));
job.shorts ??= settings.shorts;
if (opt('note') != null) job.note = opt('note');

// footage: links to the originals (never moved, never changed); a name clash gets a number
fs.mkdirSync(footageDir(id, slug), { recursive: true });
for (const src of sources) {
  if (job.files.some((f) => f.path === src)) continue;
  let name = path.basename(src).replace(/[^A-Za-z0-9._-]+/g, '-');
  for (let k = 2; job.files.some((f) => f.name === name); k++) name = name.replace(/(\.[^.]+)$/, `-${k}$1`);
  const link = path.join(footageDir(id, slug), name);
  fs.rmSync(link, { force: true });
  fs.symlinkSync(src, link);
  job.files.push({ name, path: src });
}
writeJSON(jobFile, job);

let steps = (opt('steps') || STEPS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
if (argv.includes('--plan-only')) steps = ['ingest', 'plan'];
const bad = steps.filter((s) => !STEPS.includes(s));
if (bad.length) die(`unknown step ${bad.join(', ')} (the steps are ${STEPS.join(', ')})`);

// ---- run the steps ----
const bar = (p) => `${'#'.repeat(Math.round(p * 20)).padEnd(20, '.')}`;
function step(name, k) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(MODULE, `${name}.mjs`), id, '--client', slug], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let err = '', buf = '';
    c.stdout.on('data', (d) => {
      buf += d; const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) {
        const m = l.match(/^PROGRESS ([\d.]+) (.*)$/);
        if (m) process.stdout.write(`[${k + 1}/${steps.length} ${name}] ${bar(Number(m[1]))} ${m[2]}\n`);
        else if (l.trim()) process.stdout.write(`${l}\n`);
      }
    });
    c.stderr.on('data', (d) => { err = (err + d).slice(-8000); process.stderr.write(d); });
    c.on('close', (code) => resolve({ code, err }));
  });
}

console.log(`[long-form] job ${id} (${slug}): ${job.files.length} file(s), look ${job.look}, ${job.shorts} short(s); folder ${dir}`);
const t0 = Date.now();
for (const [k, name] of steps.entries()) {
  const r = await step(name, k);
  if (r.code !== 0) {
    const why = r.err.trim().split('\n').filter((l) => !l.startsWith('[long-form]')).pop() || `exit ${r.code}`;
    console.error(`\n[long-form] stopped at ${name}: ${why}\nFix that, then run again (finished work is kept): node ${path.relative(process.cwd(), path.join(MODULE, 'run.mjs'))} --job ${id} --client ${slug}${steps.join(',') !== STEPS.join(',') ? ` --steps ${steps.slice(k).join(',')}` : ''}`);
    process.exit(1);
  }
}
const outputs = readJSON(path.join(dir, 'outputs.json'), []);
console.log(`\n[long-form] done in ${Math.round((Date.now() - t0) / 60000)} min. ${outputs.length ? `${outputs.length} video(s) in ${path.join(dir, 'out')}` : `plan in ${path.join(dir, 'edit.long.json')}`}${fs.existsSync(path.join(dir, 'meta.json')) ? `; title and chapters in ${path.join(dir, 'meta.json')}` : ''}`);
