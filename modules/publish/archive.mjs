#!/usr/bin/env node
/**
 * archive.mjs: after a long video is public, keep its finals somewhere safe and free the disk.
 *
 *   archive.mjs plan  <gateDir> --id <id> --client <slug>    print what would be copied and deleted, with sizes
 *   archive.mjs apply <gateDir> --id <id> --client <slug>    do it, stopping at the first thing that is not right
 *
 * Finals: the long video, the clips the item lists (item.clips) and its thumbnail. They are copied to
 * archive.finals_folder/<YYYY-MM-DD> <title>/ and each copy is checked (same size, same sha256).
 * Only then are the item's working files (item.work) deleted, and only those inside this brand's cache or its
 * weeks folder. The recordings folder and the finals' own sources are never touched.
 * It refuses a video that was not scheduled by youtube.mjs (no published record) or is not public yet.
 * watch.mjs runs apply by itself archive.after_days (default 7) after a video went public.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadProject, projectGet, clientSlug, cacheDir, wantsHelp } from '../../lib/env.mjs';
import { makeClock, defaultZone } from '../../lib/clock.mjs';
import { jsonStore } from '../../lib/store.mjs';
import { archivePlan, gb } from './intake-lib.mjs';

const USAGE = 'usage: archive.mjs plan|apply <gateDir> --id <id> --client <slug>';
const sha = f => new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
const sizeOf = p => { try { const s = fs.statSync(p); if (!s.isDirectory()) return s.size; return fs.readdirSync(p).reduce((n, x) => n + sizeOf(path.join(p, x)), 0); } catch { return 0; } };

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || argv.length < 2) { console.log(USAGE); return; }
  const [cmd, gateArg] = argv;
  const id = (() => { const i = argv.indexOf('--id'); return i >= 0 ? argv[i + 1] : null; })();
  if (!['plan', 'apply'].includes(cmd) || !id) { console.error(USAGE); process.exit(1); }
  const gateDir = path.resolve(gateArg);
  const project = await loadProject(clientSlug(argv));
  const finalsDir = String(projectGet(project, 'archive.finals_folder', '') || '').replace(/^~(?=\/|$)/, process.env.HOME);
  if (!finalsDir) throw new Error('archive.finals_folder is not set in brand.yaml, so there is nowhere to keep the finals');
  const data = JSON.parse(fs.readFileSync(path.join(gateDir, 'data.json'), 'utf8'));
  const item = (data.creatives || []).find(c => c.id === id);
  if (!item) throw new Error(`"${id}" is not in ${gateDir}`);
  const pub = jsonStore('youtube-schedule', { slug: project.slug }).read([]).find(r => r.gateDir === gateDir && r.id === id);
  if (!pub) throw new Error(`"${id}" was never scheduled by youtube.mjs, so it is not archived`);
  const clock = makeClock(defaultZone(project));
  const weeks = (() => { try { return project.path('output'); } catch { return null; } })();
  const plan = archivePlan(item, { gateDir, finalsDir, date: clock.ymd(new Date(Date.parse(pub.publishAt))), deletableRoots: [cacheDir(project.slug), ...(weeks ? [weeks] : [])] });
  console.log(`finals to ${plan.dest}`);
  for (const c of plan.copies) console.log(`  copy   ${path.basename(c.from)} (${gb(sizeOf(c.from))})${fs.existsSync(c.from) ? '' : '  MISSING'}`);
  for (const d of plan.del) console.log(`  delete ${d.path} (${gb(sizeOf(d.path))}, ${d.why})`);
  for (const k of plan.keep) console.log(`  keep   ${k.path} (${k.why})`);
  if (cmd === 'plan') return;
  if (Date.parse(pub.publishAt) > Date.now()) throw new Error('the video is not public yet; nothing archived');
  const done = jsonStore('archived', { slug: project.slug });
  const archived = done.read({});
  if (archived[`${gateDir}|${id}`]) { console.log('already archived'); return; }
  for (const c of plan.copies) if (!fs.existsSync(c.from)) throw new Error(`a final is missing: ${c.from}; nothing deleted`);
  fs.mkdirSync(plan.dest, { recursive: true });
  for (const c of plan.copies) {
    if (!fs.existsSync(c.to) || fs.statSync(c.to).size !== fs.statSync(c.from).size) fs.copyFileSync(c.from, c.to);
    if (fs.statSync(c.to).size !== fs.statSync(c.from).size || (await sha(c.to)) !== (await sha(c.from))) throw new Error(`the copy of ${path.basename(c.from)} does not match the original; nothing deleted`);
  }
  for (const d of plan.del) fs.rmSync(d.path, { recursive: true, force: true });
  archived[`${gateDir}|${id}`] = { at: new Date().toISOString(), dest: plan.dest, freed: plan.del.map(d => d.path) };
  done.write(archived);
  console.log(`archived: ${plan.copies.length} finals checked, ${plan.del.length} working folders deleted`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(`[archive] ${e.message}`); process.exit(1); });
}
