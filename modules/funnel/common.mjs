import fs from 'node:fs';
import path from 'node:path';
import { loadProject, projectGet, cacheDir } from '../../lib/env.mjs';
import { makeClock, defaultZone } from '../../lib/clock.mjs';
import { buildRegistry } from './lib.mjs';
import { openReview, readApproval, requireApproved, markUsed, serveHint } from './approval.mjs';

export const readJson = (f, fallback = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
export function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

export function parseFlags(argv, switches = []) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') { flags.help = true; continue; }
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const [k, inline] = a.slice(2).split('=');
    if (inline !== undefined) flags[k] = inline;
    else if (switches.includes(k) || k === 'help' || k === 'dry-run') flags[k] = true;
    else { flags[k] = argv[i + 1]; i++; }
  }
  return { flags, pos };
}

export async function funnelContext() {
  const project = await loadProject();
  const flowsFile = path.join(project.dir, 'funnel', 'flows.json');
  const registry = buildRegistry(project.data, readJson(flowsFile, {}) || {});
  const clock = makeClock(defaultZone(project));
  const dir = path.join(cacheDir(project.slug), 'funnel');
  return { project, registry, clock, dir, flowsFile, funnel: projectGet(project, 'funnel', {}) || {} };
}

export function testUsers(project) {
  return (projectGet(project, 'funnel.test_users', []) || []).map((s) => String(s).trim().replace(/^@/, '').toLowerCase()).filter(Boolean);
}

export const log = (tag) => (...a) => console.log(`[${tag}]`, ...a);
export const warn = (tag) => (...a) => console.error(`[${tag}]`, ...a);

export function proposeRound(dir, { client, dateline, note, items }) {
  openReview(dir, { client, dateline, note, items });
  fs.writeFileSync(path.join(dir, 'payloads.json'), JSON.stringify(Object.fromEntries(items.map((i) => [i.id, i.payload])), null, 2));
  return { dir, count: items.length, serve: serveHint(dir) };
}

export async function sendApproved(dir, send, { dryRun = false, say = console.log } = {}) {
  const payloads = readJson(path.join(dir, 'payloads.json'), null);
  if (!payloads) throw new Error(`no payloads.json in ${dir}: this folder was not made by a funnel script`);
  const r = readApproval(dir);
  if (!r.submitted) throw new Error(`nothing was submitted on the review page in ${dir} yet. Open it (${serveHint(dir)}), decide, press Submit, then run this again`);
  if (!r.stamped) throw new Error(r.why);
  const out = { sent: [], refused: [], failed: [], rejected: [...r.rejected] };
  for (const [id, payload] of Object.entries(payloads)) {
    if (!r.approved.has(id)) continue;
    try { requireApproved(dir, id, payload); }
    catch (e) { out.refused.push({ id, why: e.message }); say(`refused ${id}: ${e.message}`); continue; }
    if (dryRun) { say(`[dry-run] would send ${id}`); out.sent.push(id); continue; }
    let res;
    try { res = await send(payload, id); } catch (e) { res = { ok: false, why: e.message }; }
    if (res && res.ok) { markUsed(dir, id); out.sent.push(id); say(`sent ${id}`); }
    else { out.failed.push({ id, why: (res && res.why) || 'failed' }); say(`not sent ${id}: ${(res && res.why) || 'failed'}`); }
  }
  return out;
}

export function newReviewDir(baseDir, clock, what) {
  const root = path.join(baseDir, 'reviews');
  fs.mkdirSync(root, { recursive: true });
  const stem = `${clock.ymd()}-${what}`;
  let n = 1;
  while (fs.existsSync(path.join(root, `${stem}-${n}`))) n++;
  return path.join(root, `${stem}-${n}`);
}
