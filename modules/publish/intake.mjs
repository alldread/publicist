#!/usr/bin/env node
/**
 * intake.mjs: notice a new recording in the brand's recordings folder, wait until it is finished, then
 * hand it on: copy it to where the edit runs (this computer, or the GPU box) and start the edit command the
 * brand names. Off unless the brand says modules.intake: true. It never posts anything.
 *
 *   intake.mjs scan   --client <slug>                 the takes newer than the high water mark: ready, skipped, recording
 *   intake.mjs run    --client <slug> [--dry-run] [--now] [--only "<file>"]
 *                                                     hand on each ready take, one at a time, inside the window
 *   intake.mjs status --client <slug>                 one line per take handed on or failing
 *
 * Settings (brand.yaml, intake:):
 *   folder       where recordings land (an OBS folder, a synced folder). Read only: nothing there is moved or deleted.
 *   window       "21:00-07:00": copies only run in these hours (brand zone), so a big copy never slows the day.
 *   min_minutes, min_mb_per_minute   below these a take is a test and is skipped (defaults 4 and 100).
 *   send_to      local (default) or gpu (the GPU box from lib/gpu.mjs, into GPU_WORKDIR/intake/)
 *   dest         for local: where the copy goes (default <cache>/<slug>/intake)
 *   on_new       a command run after each copy, with {file} and {slug} filled in (quoted for you), for
 *                example the long form module's edit command. Empty: the owner is notified instead.
 * The first run ever sets the high water mark to now, so old recordings already in the folder are never sent.
 * A take that fails is tried again next run; after 3 failures one notification goes out.
 * State: <cache>/<slug>/state/intake.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadProject, projectGet, moduleOn, clientSlug, cacheDir, tool, wantsHelp } from '../../lib/env.mjs';
import { defaultZone } from '../../lib/clock.mjs';
import { jsonStore } from '../../lib/store.mjs';
import { notify } from '../../lib/notify.mjs';
import { hasGpuHost, gpuCopyTo, gpuWorkdir } from '../../lib/gpu.mjs';
import { describeTakes, newTakes, inWindow, parseWindow, gb, RULES } from './intake-lib.mjs';

const USAGE = 'usage: intake.mjs scan|run|status --client <slug> [--dry-run] [--now] [--only "<file>"]';
const MAX_FAILS = 3;
const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** The on_new command with {file} and {slug} filled in, each quoted for the shell. */
export function fillCommand(template, vars) {
  return String(template).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? shq(vars[k]) : m));
}

function seconds(file) {
  const r = spawnSync(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8', timeout: 60000 });
  const s = Number((r.stdout || '').trim());
  return Number.isFinite(s) && s > 0 ? s : NaN;
}

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return; }
  const cmd = argv[0]; const dry = argv.includes('--dry-run');
  const only = (() => { const i = argv.indexOf('--only'); return i >= 0 ? argv[i + 1] : null; })();
  const project = await loadProject(clientSlug(argv));
  const cfg = projectGet(project, 'intake', {}) || {};
  const tz = defaultZone(project);
  const store = jsonStore('intake', { slug: project.slug });
  const state = store.read({ highWater: null, takes: {} });
  if (cmd === 'status') { for (const [n, t] of Object.entries(state.takes)) console.log(`${n.padEnd(32)} ${t.status}${t.error ? `  (${t.error})` : ''}`); if (!Object.keys(state.takes).length) console.log('nothing handed on yet'); return; }
  if (!moduleOn(project, 'intake', 'intake.enabled')) { console.log(`intake is off for ${project.slug} (set modules.intake: true and intake.folder in brand.yaml)`); return; }
  const folder = String(cfg.folder || '').replace(/^~(?=\/|$)/, process.env.HOME);
  if (!folder || !fs.existsSync(folder)) throw new Error(`the recordings folder ${folder || '(intake.folder is empty)'} does not exist`);
  const now = Date.now() / 1000;
  if (state.highWater == null) { state.highWater = now; if (!dry) store.write(state); console.log('first run: only recordings made from now on are picked up'); }
  const rules = { ...RULES, minMinutes: Number(cfg.min_minutes ?? RULES.minMinutes), minMbPerMin: Number(cfg.min_mb_per_minute ?? RULES.minMbPerMin) };
  const rows = fs.readdirSync(folder).filter(n => !n.startsWith('.')).map(name => { const st = fs.statSync(path.join(folder, name)); return st.isFile() ? { name, size: st.size, mtime: st.mtimeMs / 1000 } : null; }).filter(Boolean);
  let takes = describeTakes(rows, { now, tz, rules });
  // a take whose name carries no time needs its length measured once
  for (const t of takes.filter(t => t.kind === 'waiting')) { const r = rows.find(x => x.name === t.name); if (r) r.seconds = seconds(path.join(folder, t.name)); }
  takes = newTakes(describeTakes(rows, { now, tz, rules }), state.highWater).filter(t => !only || t.name === only);
  if (cmd === 'scan') { for (const t of takes) console.log(`${t.kind.padEnd(9)} ${t.name.padEnd(32)} ${t.minutes ?? '?'} min, ${gb(t.size)}${t.why ? `  (${t.why})` : ''}${state.takes[t.name] ? `  [${state.takes[t.name].status}]` : ''}`); if (!takes.length) console.log('no new recordings'); return; }
  if (cmd !== 'run') { console.error(USAGE); process.exit(1); }
  const window = parseWindow(cfg.window || '21:00-07:00');
  if (!argv.includes('--now') && !inWindow(new Date(), { ...window, tz })) { console.log(`outside the copy window (${cfg.window || '21:00-07:00'}); nothing copied`); return; }
  for (const t of takes.filter(t => t.kind === 'ready' && !['done', 'given-up'].includes(state.takes[t.name]?.status))) {
    const src = path.join(folder, t.name);
    const toGpu = cfg.send_to === 'gpu';
    if (toGpu && !hasGpuHost()) throw new Error('intake.send_to is gpu but GPU_HOST is not set in the env file');
    const dest = toGpu ? `${gpuWorkdir()}/intake/${t.name}` : path.join(String(cfg.dest || path.join(cacheDir(project.slug), 'intake')).replace(/^~(?=\/|$)/, process.env.HOME), t.name);
    const after = cfg.on_new ? fillCommand(cfg.on_new, { file: dest, slug: project.slug }) : null;
    if (dry) { console.log(`would copy ${t.name} (${gb(t.size)}) to ${toGpu ? 'the GPU box' : dest}${after ? `, then run: ${after}` : ', then notify the owner'}`); continue; }
    const rec = state.takes[t.name] || { fails: 0 };
    try {
      if (toGpu) { const r = await gpuCopyTo(src, dest); if (r.code !== 0) throw new Error(`the copy to the GPU box failed: ${(r.stderr || '').slice(0, 160)}`); }
      else { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(src, dest); if (fs.statSync(dest).size !== t.size) throw new Error('the copy came out short'); }
      if (after) { const r = spawnSync('/bin/sh', ['-c', after], { stdio: 'inherit', timeout: 6 * 3600e3 }); if (r.status !== 0) throw new Error(`the edit command exited ${r.status}`); }
      else await notify({ title: 'New recording ready', body: `${t.name} (${t.minutes} min) is copied and ready to edit.`, kind: 'info' });
      state.takes[t.name] = { status: 'done', at: new Date().toISOString(), dest };
      console.log(`handed on ${t.name}`);
    } catch (e) {
      rec.fails = (rec.fails || 0) + 1; rec.error = e.message; rec.status = rec.fails >= MAX_FAILS ? 'given-up' : 'failed';
      state.takes[t.name] = rec;
      console.error(`${t.name}: ${e.message}`);
      if (rec.fails === MAX_FAILS) await notify({ title: 'A recording could not be picked up', body: `${t.name}: ${e.message}. It was tried ${MAX_FAILS} times.`, kind: 'failed' });
    }
    store.write(state);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(`[intake] ${e.message}`); process.exit(1); });
}
