#!/usr/bin/env node
/**
 * gate.mjs: set up, check and read a review gate.
 *
 * A gate is a folder with index.html (the dashboard), data.json (what to review) and any
 * local media the cards show. review-server.mjs serves it; the reviewer's choices come back
 * as selections.json in the same folder.
 *
 *   gate.mjs init <gateDir>
 *       Make the folder and copy the dashboard in as index.html. Removes an old selections.json
 *       so a previous round's choices can never be read as this round's.
 *
 *   gate.mjs check <gateDir>
 *       Check data.json before anyone sees it: the mode (research, creative or send), unique ids, every local asset present
 *       in the folder, the strict kind names, duration and scorecard on every clip (and the
 *       length and score gates from clip-rules.mjs), every caption against caption-lint.mjs
 *       (shape bands, hashtags, long dashes, links, the mix, and with --client the client's
 *       banned phrases), a lane and a hook on every direction.
 *       Exits 1 and lists every problem when something is wrong.
 *
 *   gate.mjs read <gateDir> [--json]
 *       Read the reviewer's choices. Exits 2 when selections.json does not exist: an approval
 *       typed in chat never means "everything", so with no file the run must ask which items
 *       were approved before it schedules anything. Otherwise prints approved, to fix, rejected
 *       and the ids nobody decided (those are NOT approved), and whether the file carries the
 *       review page's own signed stamp (`fromPage`, checked by modules/publish/approval.mjs). Only a stamped
 *       file can be scheduled or posted.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lintBatch, bannedFor } from './caption-lint.mjs';
import { durationProblem, scorecardProblem, CLIP_CEILING } from './clip-rules.mjs';
import { verifyStamp } from '../modules/publish/approval.mjs';
import { TEXT_KINDS, NEEDS_FILE as TEXT_MEDIA } from '../modules/text-posts/push.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const USAGE = 'usage: gate.mjs init <gateDir> | check <gateDir> [--client <slug>] | read <gateDir> [--json]';
const ARGV = process.argv.slice(2);
const CLIENT = (() => { const i = ARGV.indexOf('--client'); return i >= 0 ? ARGV[i + 1] : null; })();
const [cmd, dirArg] = ARGV.filter((a, i) => !a.startsWith('--') && !(i > 0 && ARGV[i - 1] === '--client'));
const asJson = process.argv.includes('--json');
if (process.argv.includes('--help') || process.argv.includes('-h')) { console.log(USAGE); process.exit(0); }
if (!cmd || !dirArg) { console.error(USAGE); process.exit(1); }
const dir = path.resolve(dirArg);
const die = (m, code = 1) => { console.error(`error: ${m}`); process.exit(code); };

const KINDS = ['clip', 'reel', 'ig-carousel', 'ig-image'];
// kinds with their own poster (modules/publish and modules/loops). Same page, same signed stamp, lighter checks:
//   long-video  a long YouTube video: assets [the mp4], title, caption = the description
//   episode  a podcast episode: assets [the audio or video], title, caption = the show notes
//   recut    a clip loop round: assets [the mp4], duration, context { lineage, round, change }
const OWN_KINDS = ['long-video', 'episode', 'recut'];
const LIGHT_KINDS = [...OWN_KINDS, ...TEXT_KINDS];
const MODES = ['research', 'creative', 'send'];
const SHAPES = ['line', 'tease', 'question', 'word', 'list', 'blurb', 'explain', 'pull', 'story'];
const isUrl = s => /^https?:\/\//i.test(String(s));

function readData() {
  const p = path.join(dir, 'data.json');
  if (!fs.existsSync(p)) die(`no data.json in ${dir}`);
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { die(`data.json is not valid JSON: ${e.message}`); }
}
function itemsOf(d) { return d.mode === 'creative' ? (d.creatives || []) : d.mode === 'send' ? (d.directions || d.creatives || []) : (d.directions || []); }

if (cmd === 'init') {
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(SELF, 'review-dashboard.html'), path.join(dir, 'index.html'));
  fs.rmSync(path.join(dir, 'selections.json'), { force: true });
  console.log(dir);
} else if (cmd === 'check') {
  const d = readData();
  const problems = [];
  if (!MODES.includes(d.mode)) problems.push(`mode must be "research", "creative" or "send", not ${JSON.stringify(d.mode)}`);
  if (!d.client) problems.push('client (the name shown at the top) is missing');
  if (!d.dateline) problems.push('dateline is missing (it also keys the reviewer\'s saved decisions)');
  const items = itemsOf(d);
  if (!items.length) problems.push(d.mode === 'creative' ? 'creatives[] is empty' : d.mode === 'send' ? 'directions[] (or creatives[]) is empty' : 'directions[] is empty');
  const cards = d.mode === 'creative' || (d.mode === 'send' && !d.directions);
  const seen = new Set();
  for (const x of items) {
    const id = x && x.id;
    if (!id) { problems.push('an item has no id'); continue; }
    if (seen.has(id)) problems.push(`id "${id}" is used twice`);
    seen.add(id);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(String(id))) problems.push(`id "${id}": use letters, digits, dashes and underscores only`);
    const missing = a => !isUrl(a) && !fs.existsSync(path.join(dir, String(a).split('#')[0]));
    if (d.mode === 'send' && !cards) {
      if (!String(x.hook || '').trim()) problems.push(`${id}: the item has no title (hook)`);
    } else if (d.mode === 'send' && !OWN_KINDS.includes(x.kind)) {
      problems.push(`${id}: a send gate carries ${OWN_KINDS.join(', ')} cards (or directions[]), not ${JSON.stringify(x.kind)}`);
    } else if (cards && OWN_KINDS.includes(x.kind)) {
      if (!String(x.caption || '').trim()) problems.push(`${id}: the caption is empty`);
      const assets = x.assets || [];
      if (!assets.length && !x.fullFile) problems.push(`${id}: no assets`);
      for (const a of assets) if (missing(a)) problems.push(`${id}: asset "${a}" is not in the gate folder`);
      if (['long-video', 'episode'].includes(x.kind) && !String(x.title || '').trim()) problems.push(`${id}: a ${x.kind} needs a title`);
      if (String(x.title || '').length > 100) problems.push(`${id}: the title is ${String(x.title).length} characters; YouTube allows 100`);
      if (x.kind === 'recut' && !(Number(x.duration) > 0)) problems.push(`${id}: a recut needs duration (seconds)`);
    } else if (d.mode === 'creative' && TEXT_KINDS.includes(x.kind)) {
      const words = String(x.caption || '').trim() || (Array.isArray(x.thread) && x.thread.some(t => String(t || '').trim()));
      if (!words && !TEXT_MEDIA.includes(x.kind)) problems.push(`${id}: the text is empty`);
      if (TEXT_MEDIA.includes(x.kind) && !x.fullFile) problems.push(`${id}: a ${x.kind} needs fullFile (the file that gets posted)`);
      for (const a of [x.fullFile, x.thumb, ...(x.assets || [])].filter(Boolean)) if (missing(a)) problems.push(`${id}: file "${a}" is not in the gate folder`);
    } else if (d.mode === 'creative') {
      if (!KINDS.includes(x.kind)) problems.push(`${id}: kind must be one of ${[...KINDS, ...LIGHT_KINDS].join(', ')} (an animated text reel is always "reel"), not ${JSON.stringify(x.kind)}`);
      const assets = Array.isArray(x.variants) && x.variants.length >= 2 ? x.variants.map(v => v.file) : (x.assets || []);
      if (!assets.length) problems.push(`${id}: no assets`);
      for (const a of assets) if (!isUrl(a) && !fs.existsSync(path.join(dir, String(a).split('#')[0]))) problems.push(`${id}: asset "${a}" is not in the gate folder`);
      if (!String(x.caption || '').trim()) problems.push(`${id}: the caption is empty`);
      if (!SHAPES.includes(x.captionShape)) problems.push(`${id}: captionShape must be one of ${SHAPES.join(', ')}`);
      if (x.kind === 'clip') {
        if (!(Number(x.duration) > 0)) problems.push(`${id}: a clip needs duration (seconds)`);
        const sc = x.scorecard || {};
        if (['c', 'u', 'e', 'conf'].some(k => sc[k] == null)) problems.push(`${id}: a clip needs scorecard {c, u, e, conf}`);
        // the length and score gates, checked here so a clip that fails them never reaches the reviewer
        const tooLong = durationProblem(x.duration, x, { ceiling: Number(d.clipMaxSeconds) || CLIP_CEILING }); if (tooLong) problems.push(`${id}: ${tooLong}`);
        const weak = scorecardProblem(sc); if (weak) problems.push(`${id}: ${weak}`);
      }
      if (x.defaultTime) problems.push(`${id}: no posting time at this gate; the calendar is built after approval`);
    } else {
      if (!String(x.hook || '').trim()) problems.push(`${id}: the direction has no hook`);
      if (!['reach', 'core'].includes(x.lane)) problems.push(`${id}: lane must be "reach" or "core"`);
      if (!String(x.format || '').trim()) problems.push(`${id}: the direction has no format`);
    }
  }
  if (d.mode === 'creative') {
    // the caption rules as a check: shape bands, hashtags, long dashes, links, the client's banned phrases, the mix
    for (const p of lintBatch(items.filter(x => x && x.id && !LIGHT_KINDS.includes(x.kind) && String(x.caption || '').trim()), { banned: await bannedFor(CLIENT) })) problems.push(`${p.id}: the caption ${p.problem}`);
    const longs = items.filter(x => x.kind === 'clip' && x.long).length; if (longs > 1) problems.push(`${longs} clips are flagged long; a batch carries at most one`);
  }
  if (Array.isArray(d.magnets)) for (const m of d.magnets) if (!m || !m.id || !m.keyword) problems.push('magnets[]: every entry needs id and keyword');
  if (!fs.existsSync(path.join(dir, 'index.html'))) problems.push('index.html is missing (run: gate.mjs init)');
  if (d.mode === 'creative' && items.some(x => !LIGHT_KINDS.includes(x.kind)) && !fs.existsSync(path.join(dir, 'qc-report.md'))) problems.push('qc-report.md is missing: the creative check must be written down and put in the gate folder before the gate opens');
  if (problems.length) { console.error(`GATE CHECK FAILED (${problems.length}):\n` + problems.map(p => `  - ${p}`).join('\n')); process.exit(1); }
  console.log(`gate check OK: ${d.mode}, ${items.length} item(s)`);
} else if (cmd === 'read') {
  const p = path.join(dir, 'selections.json');
  if (!fs.existsSync(p)) {
    console.error(`NO SELECTIONS: ${p} does not exist. Nothing was submitted on the page. Do not schedule or produce anything on a spoken "approved": ask which items were approved and which were rejected, by number.`);
    process.exit(2);
  }
  let s; try { s = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { die(`selections.json is not valid JSON: ${e.message}`); }
  const d = readData();
  if (s.mode && d.mode && s.mode !== d.mode) die(`selections.json is for a "${s.mode}" gate but data.json is "${d.mode}"`);
  const ids = itemsOf(d).map(x => x.id);
  const approved = (s.approved || []), fixes = (s.fixes || []), rejected = (s.rejected || []);
  const decided = new Set([...approved.map(a => a.id), ...fixes.map(f => f.id), ...rejected]);
  const undecided = ids.filter(id => !decided.has(id));
  const unknown = [...decided].filter(id => !ids.includes(id));
  const stamp = verifyStamp(dir, { sel: s });
  const fromPage = stamp.ok;
  const out = { mode: d.mode, submittedAt: s.submittedAt || (s._submitted && s._submitted.at) || null, fromPage, approved, fixes, rejected, undecided, unknown };
  if (asJson) { console.log(JSON.stringify(out, null, 2)); }
  else {
    console.log(`${d.mode} gate, submitted ${out.submittedAt || '(no time)'}${fromPage ? ' from the review page' : ` (NOT a valid review page stamp, so every poster will refuse it: ${stamp.why})`}`);
    console.log(`  approved (${approved.length}): ${approved.map(a => a.id).join(', ') || 'none'}`);
    if (d.mode === 'creative') console.log(`  to fix   (${fixes.length}): ${fixes.map(f => `${f.id} [${f.note || 'no note'}]`).join('; ') || 'none'}`);
    console.log(`  rejected (${rejected.length}): ${rejected.join(', ') || 'none'}`);
    console.log(`  undecided, NOT approved (${undecided.length}): ${undecided.join(', ') || 'none'}`);
    if (unknown.length) console.log(`  ids on the page that are not in data.json: ${unknown.join(', ')}`);
  }
} else {
  die(USAGE);
}
