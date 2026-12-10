#!/usr/bin/env node
/**
 * yt-graphics.mjs: pre-render every graphic in a YouTube script before the speaker records it.
 * The method: modules/long-form/rules/youtube-visuals.md. The studio's composition: modules/studio/src/youtube/YTGraphic.tsx.
 *
 *   node yt-graphics.mjs check  <script.md>                       pacing report against rules/youtube-visuals.md
 *   node yt-graphics.mjs plan   <script.md> --dir <videoDir>      writes <videoDir>/plan.json and cues.md
 *   node yt-graphics.mjs render <videoDir> [--only G07,G08] [--stills-only]
 *        renders <videoDir>/graphics/Gnn-<tool>.mp4 and graphics/stills/Gnn-<tool>.png through the studio's render
 *        command (lib/studio.mjs). Images in cues (proof, story) are paths relative to <videoDir>.
 */
import fs from 'node:fs';
import path from 'node:path';
import { planScript, checkPlan, cueSheet } from './yt-graphics-core.mjs';
import { studioRender } from '../lib/studio.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };

function loadPlan(script) {
  const md = fs.readFileSync(script, 'utf8');
  const plan = planScript(md);
  const title = (md.match(/^#\s+(.*)/m) || [, path.basename(script, '.md')])[1];
  return { md, plan, title };
}

if (cmd === 'check' || cmd === 'plan') {
  const script = argv[1];
  if (!script || !fs.existsSync(script)) { console.error('usage: yt-graphics.mjs check|plan <script.md> [--dir <videoDir>]'); process.exit(1); }
  const { md, plan, title } = loadPlan(script);
  const { stats, problems } = checkPlan(plan, md);
  console.log(`${title}\n  ${stats.minutes} min, ${stats.cues} graphics, first minute ${stats.firstMinute}, body ${stats.bodyPerMin}/min, the speaker on screen ${stats.facePct}%, numbers on screen ${stats.numbersCoveredPct}% of ${stats.numberSentences}, maps ${stats.maps}`);
  for (const p of problems) console.log(`  ! ${p}`);
  if (!problems.length) console.log('  pacing OK');
  if (cmd === 'plan') {
    const dir = flag('dir');
    if (!dir || dir === true) { console.error('plan needs --dir <videoDir>'); process.exit(1); }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({ title, script: path.resolve(script), ...plan, stats }, null, 1));
    fs.writeFileSync(path.join(dir, 'cues.md'), cueSheet(plan, title));
    console.log(`  wrote ${path.join(dir, 'plan.json')} and cues.md`);
  }
  process.exit(plan.errors.length ? 2 : 0);
}

if (cmd !== 'render') { console.error('usage: yt-graphics.mjs check|plan|render ...'); process.exit(1); }

const dir = path.resolve(argv[1] || '');
const planPath = path.join(dir, 'plan.json');
if (!fs.existsSync(planPath)) { console.error(`no plan.json in ${dir}; run plan first`); process.exit(1); }
const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
const only = flag('only') && flag('only') !== true ? new Set(String(flag('only')).split(',').map((s) => s.trim().toUpperCase())) : null;
const stillsOnly = argv.includes('--stills-only');
const file = (p) => (!p || /^https?:/.test(p) || path.isAbsolute(p) ? p : path.join(dir, p));

const outDir = path.join(dir, 'graphics');
fs.mkdirSync(path.join(outDir, 'stills'), { recursive: true });
let n = 0;
for (const c of plan.cues) {
  if (only && !only.has(c.id)) continue;
  if (c.src && !/^https?:/.test(c.src) && !fs.existsSync(file(c.src))) throw new Error(`missing image ${file(c.src)}`);
  const base = `${c.id}-${c.kind}`;
  const propsFile = path.join(outDir, `${base}.props.json`);
  fs.writeFileSync(propsFile, JSON.stringify({ slug: `yt-${path.basename(dir)}-${base}`.replace(/[^a-z0-9_-]+/gi, '-'), ...c, fps: 30, src: c.src ? file(c.src) : undefined }));
  // the still is the settled frame: half a second before the end (a beside graphic's exit fade comes after)
  await studioRender(propsFile, { props: true, composition: 'YTGraphic', out: path.join(outDir, 'stills', `${base}.png`), args: ['--still', String(Math.max(0, c.duration - 0.55))] });
  if (!stillsOnly) await studioRender(propsFile, { props: true, composition: 'YTGraphic', out: path.join(outDir, `${base}.mp4`) });
  fs.rmSync(propsFile, { force: true });
  n++;
  process.stderr.write(`[yt] ${base} ${c.placement !== 'full' ? 'beside' : 'full'} ${c.duration.toFixed(1)}s\n`);
}
console.log(`rendered ${n} graphics into ${outDir}`);
