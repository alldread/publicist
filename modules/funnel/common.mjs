/**
 * common.mjs: what every funnel script shares and that touches the outside world a little:
 * the brand's link registry, the funnel's own folders, the flags, and the approval round for
 * anything that reaches a real person.
 *
 * Where funnel files live:
 *   <brand folder>/funnel/flows.json       ManyChat flow ids per magnet (written by manychat.mjs flows)
 *   <brand folder>/funnel/visitor-personas.json   the visitor types and their follow up emails
 *   <cache>/<brand>/funnel/                slice.json, reviews/, media cache, run state
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadProject, projectGet, cacheDir } from '../../lib/env.mjs';
import { makeClock, defaultZone } from '../../lib/clock.mjs';
import { buildRegistry } from './lib.mjs';
import { openReview, readApproval, requireApproved, markUsed, serveHint } from './approval.mjs';
import { verifyStamp } from '../publish/approval.mjs';

export const readJson = (f, fallback = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
export function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

/** Simple flag parser: --name value, --switch, and positionals. `switches` lists the flags that take no value. */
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

/** The brand, its registry and its clock. */
export async function funnelContext() {
  const project = await loadProject();
  const flowsFile = path.join(project.dir, 'funnel', 'flows.json');
  const registry = buildRegistry(project.data, readJson(flowsFile, {}) || {});
  const clock = makeClock(defaultZone(project));
  const dir = path.join(cacheDir(project.slug), 'funnel');
  return { project, registry, clock, dir, flowsFile, funnel: projectGet(project, 'funnel', {}) || {} };
}

/** Handles and emails that are tests: never counted, never followed up. From brand.yaml funnel.test_users. */
export function testUsers(project) {
  return (projectGet(project, 'funnel.test_users', []) || []).map((s) => String(s).trim().replace(/^@/, '').toLowerCase()).filter(Boolean);
}

export const log = (tag) => (...a) => console.log(`[${tag}]`, ...a);
export const warn = (tag) => (...a) => console.error(`[${tag}]`, ...a);

/**
 * The approval round for messages to real people. Two calls of the same script:
 *
 *   1. propose: items -> a review folder (one card each) and the serve command. Nothing is sent.
 *   2. send:    for each item, refuse unless the stamped review page approved exactly this content and
 *               it has not gone out before; then send it and record it.
 *
 * items: [{ id, title, format, summary, detail, payload }]. `payload` is the exact thing that will be
 * sent; the approval is tied to it.
 */
export function proposeRound(dir, { client, dateline, note, items }) {
  openReview(dir, { client, dateline, note, items });
  fs.writeFileSync(path.join(dir, 'payloads.json'), JSON.stringify(Object.fromEntries(items.map((i) => [i.id, i.payload])), null, 2));
  return { dir, count: items.length, serve: serveHint(dir) };
}

/**
 * Send what was approved. `send(payload, id)` does the real work and returns { ok, why }.
 * Returns { sent, refused, failed, rejected }. With dryRun nothing is sent and nothing is marked.
 */
export async function sendApproved(dir, send, { dryRun = false, say = console.log } = {}) {
  const payloads = readJson(path.join(dir, 'payloads.json'), null);
  if (!payloads) throw new Error(`no payloads.json in ${dir}: this folder was not made by a funnel script`);
  const r = readApproval(dir);
  if (!r.submitted) throw new Error(`nothing was submitted on the review page in ${dir} yet. Open it (${serveHint(dir)}), decide, press Submit, then run this again`);
  if (!r.stamped) throw new Error(`the choices in ${dir} carry no review page stamp, so nothing counts as approved. Submit them from the page itself`);
  // the review page signs what it writes with this computer's stamp key: a selections.json typed or
  // edited by hand, or a page whose cards changed after the submit, approves nothing
  const v = verifyStamp(dir);
  if (!v.ok) throw new Error(v.why);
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

/** A fresh review folder under the brand's cache: <cache>/funnel/reviews/<YYYY-MM-DD>-<what>-<n>. */
export function newReviewDir(baseDir, clock, what) {
  const root = path.join(baseDir, 'reviews');
  fs.mkdirSync(root, { recursive: true });
  const stem = `${clock.ymd()}-${what}`;
  let n = 1;
  while (fs.existsSync(path.join(root, `${stem}-${n}`))) n++;
  return path.join(root, `${stem}-${n}`);
}
