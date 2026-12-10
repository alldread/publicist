#!/usr/bin/env node
/**
 * script-on-demand.mjs: write ONE long form teleprompter script for an idea someone picked.
 *
 * Nothing writes a script by itself. A person picks an idea from the ideas bank and asks for its
 * script (`request <ideaId>`, or a button on your own page that adds a line to requests.json).
 * `run` then turns each waiting request into one script:
 *   a. the idea is stamped `writing` (modules/ideas/ideas-state.mjs script, the only writer of the bank)
 *   b. a brief is built from the idea: the story layer, the skeleton, and the transcript passage behind
 *      every linked story (ideas-state.mjs story <ref>)
 *   c. headless Claude drafts the script in the house format (rules/script-format.md), from the brief only
 *   d. optional: the brand's own voice step rewrites it in the person's words (scripts.revoice_command,
 *      for example a writing model trained on their transcripts). Not set: the step is skipped.
 *   e. headless Claude reviews it against the QC method (rules/script-qc.md), the voice file and the fact
 *      lock (every number, name and story must be in the brief): approve, fix (at most 3 small fixes: cut a
 *      sentence, or swap in the person's own words from the brief, never new prose) or reject. A reject or a
 *      failed machine check redrafts ONCE, right away.
 *   f. the script is saved to the brand's scripts folder (<paths.scripts>/<date>/), one row goes into the
 *      topic ledger, and, only when scripts.docs.enabled is true AND --upload was given, it is uploaded as
 *      a Google Doc (scripts-upload.mjs)
 *   g. the idea is stamped `ready` (with the file, and the Doc link when there is one) and the request is
 *      removed. Two failures stamp `failed` with a short reason and remove the request.
 *
 *   node script-on-demand.mjs request <ideaId> --client <slug>    queue one idea
 *   node script-on-demand.mjs cancel <ideaId> --client <slug>     take it off the queue
 *   node script-on-demand.mjs run --client <slug> [--upload]      write every waiting request, oldest first
 *   node script-on-demand.mjs write <ideaId> --client <slug> [--upload]
 *   node script-on-demand.mjs write <ideaId> --client <slug> --dry-run   rehearsal: prints every step, changes nothing, calls no model
 *   node script-on-demand.mjs status --client <slug>              the queue and every idea carrying a script stamp
 *
 * Files: the queue is <paths.scripts>/requests.json; work files (brief, drafts, reviews) are in
 * <paths.scripts>/.work/<ideaId>/. Tests point both folders elsewhere with SM_SCRIPTS_DIR and SM_IDEAS_DIR
 * and pin the date with SM_TODAY. The model is SOCIAL_MACHINE_MODEL (default opus); SM_CLAUDE_FAKE replaces it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PLUGIN_ROOT, wantsHelp } from '../../lib/env.mjs';
import { openState, tryProject, todayYmd, readJson, writeJsonAtomic } from '../research/lib/state.mjs';
import { askClaude, parseModelJson as parseJson } from '../research/lib/claude.mjs';
import { jaccard } from '../research/lib/text.mjs';
import { scriptConfig, spokenWords, readText, NOTE_LINE, DASHES as DASH_CHARS, at } from './script-rules.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ID_RE = /^[a-z0-9][a-z0-9-]{1,59}$/;
export const MAX_FIXES = 3;
export const FIX_MAX_WORDS = 60;                   // a fix is a sentence, not a rewrite
export const FIX_MIN_WORDS = 3;
export const MAX_WAITING = 12;                     // at most this many requests wait at once
export const DEFAULT_CFG = Object.freeze(scriptConfig(null));

const log = (m) => console.log(`[script-writer ${new Date().toISOString()}] ${m}`);
const read = (f) => fs.readFileSync(f, 'utf8');
const words = (s) => (String(s).match(/\S+/g) || []).length;
const firstLine = (e) => String(e?.message || e).split('\n')[0].slice(0, 200);
const cfgOf = (cfg) => ({ ...DEFAULT_CFG, ...(cfg || {}) });

// ------------------------------------------------------------------ requests

/** The queue, as a clean list, oldest first. Anything that is not a valid id with a time is dropped. */
export function parseRequests(obj) {
  const box = obj && typeof obj === 'object' && obj.requests && typeof obj.requests === 'object' && !Array.isArray(obj.requests) ? obj.requests : {};
  const out = [];
  for (const id of Object.keys(box)) {
    if (!ID_RE.test(id)) continue;
    const v = box[id];
    const t = v && typeof v === 'object' ? Date.parse(v.at) : NaN;
    if (!Number.isFinite(t)) continue;
    out.push({ id, at: new Date(t).toISOString(), t });
  }
  return out.sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
}

/** Add one request to a queue object. A request already waiting keeps its first time. Returns { box, added, why }. */
export function addRequest(box, id, now = new Date()) {
  const next = { version: 1, requests: { ...((box && box.requests && typeof box.requests === 'object' && !Array.isArray(box.requests)) ? box.requests : {}) } };
  if (!ID_RE.test(String(id || ''))) return { box: next, added: false, why: 'not a valid idea id' };
  if (next.requests[id]) return { box: next, added: false, why: 'already waiting' };
  if (parseRequests(next).length >= MAX_WAITING) return { box: next, added: false, why: `${MAX_WAITING} requests are already waiting` };
  next.requests[id] = { at: now.toISOString() };
  return { box: next, added: true, why: 'queued' };
}

/**
 * What one waiting request means, given the bank:
 *   drop   the idea left the bank, or its script is already ready and newer than the request
 *   write  everything else (never asked, failed before, or a `writing` stamp left by a run that died)
 */
export function decide(idea, request) {
  if (!idea) return { action: 'drop', why: 'the idea is not in the bank any more' };
  const s = idea.script;
  if (s && s.status === 'ready' && (s.docUrl || s.file) && Date.parse(s.at) >= request.t) return { action: 'drop', why: 'its script is already written' };
  return { action: 'write', why: s ? `was ${s.status}` : 'new request' };
}

/** `writing` stamps with no request behind them, older than five minutes: a run died part way. */
export function orphans(ideas, requests, now = Date.now()) {
  const waiting = new Set(requests.map((r) => r.id));
  return (ideas || []).filter((t) => t && t.script && t.script.status === 'writing' && !waiting.has(t.id) && now - Date.parse(t.script.at) > 5 * 60_000).map((t) => t.id);
}

// ------------------------------------------------------------------ the lock

/** One writer at a time. mkdir is atomic; a lock whose pid is gone is taken over. Returns a release function, or null. */
export function acquireLock(dir, { pid = process.pid, alive = pidAlive } = {}) {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const pidFile = path.join(dir, 'pid');
  const take = () => { fs.mkdirSync(dir); fs.writeFileSync(pidFile, String(pid)); };
  try { take(); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    let holder = NaN, age = Infinity;
    try { holder = Number(fs.readFileSync(pidFile, 'utf8').trim()); } catch { /* no pid yet */ }
    try { age = Date.now() - fs.statSync(dir).mtimeMs; } catch { /* gone again */ }
    if (Number.isInteger(holder) && holder > 0 && alive(holder)) return null;   // someone is writing
    if (!Number.isInteger(holder) && age < 60_000) return null;                  // being acquired right now
    try { fs.rmSync(pidFile, { force: true }); fs.rmdirSync(dir); take(); } catch { return null; }
  }
  let released = false;
  return () => {
    if (released) return; released = true;
    try { if (fs.readFileSync(pidFile, 'utf8').trim() === String(pid)) { fs.rmSync(pidFile, { force: true }); fs.rmdirSync(dir); } } catch { /* already gone */ }
  };
}
function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

// ------------------------------------------------------------------ running other programs

function command(program, args, { cwd = HERE, input = '', timeout = 300000, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false, force;
    const stop = (signal) => { try { process.kill(-child.pid, signal); } catch { /* gone */ } };
    const timer = setTimeout(() => { timedOut = true; stop('SIGTERM'); force = setTimeout(() => stop('SIGKILL'), 5000); }, timeout);
    child.stdout.on('data', (d) => { stdout += d; if (stdout.length > 32 * 1024 * 1024) stop('SIGTERM'); });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-16000); });
    child.stdin.on('error', () => {});
    child.on('error', (e) => { clearTimeout(timer); clearTimeout(force); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer); clearTimeout(force);
      if (code !== 0 || timedOut) reject(new Error(`${path.basename(program)} ${timedOut ? 'timed out' : `exited ${code}`}: ${(stderr || stdout).trim().split('\n').slice(-6).join(' | ')}`));
      else resolve({ stdout: stdout.trim(), stderr });
    });
    child.stdin.end(input);
  });
}
/** The review answer as an object; prose or a code fence around it is fine. */
export function parseModelJson(text) { return parseJson(text); }

// ------------------------------------------------------------------ names, length and the brief

const titleOf = (idea, level) => (idea.titles || []).find((t) => t && t.level === level && t.title)?.title || '';
export function titleA(idea) { return titleOf(idea, 'A') || (idea.titles || []).find((t) => t && t.title)?.title || idea.id; }
export function targetQuery(idea) {
  const c = (idea.titles || []).find((t) => t && t.level === 'C');
  const q = (c && (c.search?.query || c.aeo?.query)) || (c && c.title) || titleA(idea);
  const cat = String(idea.territory || 'teach');
  return { category: cat.charAt(0).toUpperCase() + cat.slice(1), question: String(q).replace(/"/g, '') };
}
/** `YouTube - <date> - <Short Title>.md`. No colons, slashes, quotes or dashes in the short title. */
export function shortTitle(title) {
  const clean = String(title).replace(/['‘’]/g, '').replace(/[^A-Za-z0-9$% ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length <= 60) return clean || 'Untitled';
  return clean.slice(0, 60).replace(/\s+\S*$/, '').trim();
}
export function fileName(idea, date) { return `YouTube - ${date} - ${shortTitle(titleA(idea))}.md`; }
export const slugOf = (name) => name.replace(/^YouTube - \d{4}-\d{2}-\d{2} - /, '').replace(/\.md$/, '').toLowerCase().replace(/[^a-z0-9 ]+/g, '').trim().replace(/\s+/g, '-');
/** The spoken word target for the idea's runtime at the brand's pace (defaults tuned at 175 words a minute). */
export function wordBand(idea, cfg) {
  const wpm = cfgOf(cfg).wpm;
  const min = Number(String(idea.runtime || '').match(/(\d+(?:\.\d+)?)/)?.[1]) || 10;
  const aim = Math.max(at(1600, wpm), Math.min(at(2400, wpm), Math.round(min * wpm)));
  return { minutes: min, aim, floor: Math.min(at(1700, wpm), Math.round(aim * 0.85)), ceiling: at(2700, wpm) };
}
/** One close pointer per script, rotated: the nth script gets pointer n. */
export function pointerFor(cfg, n = 0) {
  const p = cfgOf(cfg).pointers;
  return p.length ? p[((n % p.length) + p.length) % p.length] : '';
}

function ideaText(idea) {
  const L = [];
  const add = (k, v) => { if (v) L.push(`${k}: ${v}`); };
  L.push(`IDEA ${idea.id} (${idea.type || 'idea'}, ${idea.format || 'any set'}, about ${idea.runtime || '10 min'})`);
  for (const t of idea.titles || []) if (t && t.title) L.push(`Title ${t.level}: ${t.title}`);
  add('Promise', idea.promise); add('Story in one line', idea.storyLine); add('The belief it fights', idea.wrongBelief);
  add('Viewer before', idea.viewerBefore); add('Viewer after', idea.viewerAfter);
  if ((idea.learns || []).length) L.push('What the viewer learns:', ...idea.learns.map((x, i) => `  ${i + 1}. ${x}`));
  add('Arc', idea.arc);
  if (idea.aiTest) { add('The question a plain AI was asked', idea.aiTest.question); add('What the plain AI said', idea.aiTest.aiAnswer); if ((idea.aiTest.misses || []).length) L.push('What it missed:', ...idea.aiTest.misses.map((x) => `  - ${x}`)); }
  if ((idea.askInstead || []).length) L.push('Questions to ask instead:', ...idea.askInstead.map((x) => `  - ${x}`));
  L.push('', 'SKELETON (the sections of the video, in order)');
  (idea.skeleton || []).forEach((s, i) => {
    L.push(`${i + 1}. ${s.title} [${s.role || ''}, ${s.length || ''}]`);
    add('   On screen', s.screen); add('   Why', s.why);
    for (const b of s.beats || []) L.push(`   - ${b}`);
    add('   Land on', s.landOn); add('   Bridge', s.bridge);
  });
  if ((idea.riffPrompts || []).length) L.push('', 'RIFF PROMPTS', ...idea.riffPrompts.map((x) => `  - ${x}`));
  return L.join('\n');
}
/** The brief: everything the writer and the reviewer may use, and nothing else. `story` reads one passage. */
export async function buildBrief(idea, { story } = {}) {
  const parts = [ideaText(idea), '', 'STORIES (their real words; the only source for stories, quotes, numbers and names)'];
  const found = [];
  for (const s of idea.stories || []) {
    parts.push('', `STORY: ${s.label || ''} (${s.source || ''})`);
    if (s.quote) parts.push(`Their line on the card: "${s.quote}"`);
    const ref = String(s.ref || '');
    if (/^(coaching|episode|footage):/.test(ref) && story) {
      try {
        const passage = await story(ref);
        // the first line of the passage names the recording, and a private call's title never goes in a script
        parts.push('Transcript around it (raw, with filler):', passage.split('\n').slice(1).join('\n'));
        found.push({ ref, words: words(passage) });
      } catch (e) { parts.push('(the transcript passage could not be read)'); found.push({ ref, words: 0, error: firstLine(e) }); }
    } else found.push({ ref: ref || '(no ref)', words: 0 });
  }
  return { text: parts.join('\n'), stories: found };
}

// ------------------------------------------------------------------ the prompts

const stripFront = (s) => String(s || '').replace(/^---\n[\s\S]*?\n---\n/, '').trim();
const noteSection = (text, from, to) => { const a = text.indexOf(from); if (a < 0) return ''; const b = to ? text.indexOf(to, a + from.length) : -1; return text.slice(a, b > a ? b : undefined).trim(); };

/** The description block's shape, with the brand's own link lines. */
export function descriptionTemplate(cfg, slug = '<slug>') {
  const c = cfgOf(cfg);
  const links = c.links.map((l) => `${l.label}: ${l.url.replace(/\{slug\}/g, slug)}`);
  return [
    '## DESCRIPTION (paste into YouTube)',
    '',
    `<Sentence one answers the target query outright, in plain words, and names ${c.name}.>`,
    '<Sentence two adds the one number, contrast or condition that makes the answer complete on its own.>',
    '',
    'Chapters',
    '0:00 <Hook>',
    '0:00 <Section 1 title, sentence case>',
    '0:00 <Section 2 title>',
    '0:00 <Close>',
    ...(links.length ? ['', ...links] : []),
  ].join('\n');
}

/** The method the prompts carry: the lane, the format, the QC method, the voice file, the description. */
export function doctrine(cfg, { project } = {}) {
  const c = cfgOf(cfg);
  const lane = stripFront(readText(path.join(PLUGIN_ROOT, 'modules', 'ideas', 'rules', 'youtube-lane.md')));
  const format = stripFront(readText(path.join(HERE, 'rules', 'script-format.md')));
  const qcFile = project?.data?.scripts?.qc_file ? path.resolve(project.dir, project.data.scripts.qc_file) : path.join(HERE, 'rules', 'script-qc.md');
  const descFile = project?.data?.scripts?.description_template ? path.resolve(project.dir, project.data.scripts.description_template) : '';
  return {
    lane: lane ? [noteSection(lane, '## The lane', '\n## '), noteSection(lane, '## Off limits', '\n## ')].filter(Boolean).join('\n\n') || lane.slice(0, 6000) : '',
    format: noteSection(format, '## The file', '\n## Checks') || format,
    voice: c.voiceText,
    frameworks: c.frameworks || '',
    qc: stripFront(readText(qcFile)),
    description: (descFile && stripFront(readText(descFile))) || descriptionTemplate(c),
  };
}

/** The phrases people really search, from a search brief file ("## Phrases we can win" bullets). Empty when there is none. */
export function searchPhrases(file) {
  try {
    if (!file) return '';
    const t = fs.readFileSync(file, 'utf8');
    const a = t.indexOf('## Phrases we can win'); if (a < 0) return '';
    const b = t.indexOf('\n## ', a + 5);
    return t.slice(a, b > a ? b : undefined).split('\n').filter((l) => l.startsWith('- ')).join('\n');
  } catch { return ''; }
}

function houseLines(c) {
  const L = [`- The person's real voice per the voice file: plain words, their own phrases, energized, never a sanded ghostwriter voice.`];
  if (c.rules.noDashes !== false) L.push('- No em dashes, no en dashes, no hyphens used as dashes. Commas and full stops do the job.');
  if (c.noHyphens) L.push('- No hyphens inside words either ("well known", not "well-known").');
  if ((c.rules.neverWords || []).length) L.push(`- Never these words, they are not how this person talks: ${c.rules.neverWords.join(', ')}.`);
  if ((c.rules.bannedPhrases || []).length) L.push(`- Never these phrases: ${c.rules.bannedPhrases.join('; ')}.`);
  for (const b of c.banned) L.push(`- ${b.why}.`);
  L.push('- No italics, no filler.');
  return L.join('\n');
}

export function draftPrompt({ idea, brief, doc, date, redo = [], phrases = '', cfg, pointer }) {
  const c = cfgOf(cfg);
  const tq = targetQuery(idea), band = wordBand(idea, c), name = fileName(idea, date);
  const close = pointer ?? pointerFor(c, 0);
  return `You are writing ONE YouTube teleprompter script for ${c.name} from one idea they picked from their ideas bank. Return only the finished markdown file, starting at the "# " title line. No fences, no commentary. Do not use tools.

THE JOB
- A full word for word script they can read straight down the teleprompter, built on the idea's skeleton: the hook section becomes "## HOOK / INTRO (read as written)", the close section becomes "## CLOSE (read as written)", every section between them becomes "## SECTION N: <ALL CAPS TITLE>" in the same order.
- It teaches from their own lived experience (the lane rules below). It is not a how to and not a list of tips.
- Target ${band.aim.toLocaleString('en-US')} spoken words (about ${band.minutes} minutes at ${c.wpm} words a minute). Never under ${band.floor.toLocaleString('en-US')}, never over ${band.ceiling.toLocaleString('en-US')}.
- The title line is: # ${titleA(idea)}
- The top block carries these lines exactly:
> YouTube talking head script for ${c.name}
> Target query: ${tq.category}, "${tq.question}"
> Google Doc: (filled in by scripts-upload.mjs)
> Idea: ${idea.id} (written on demand, ${date})
- No YAML frontmatter. The file starts with the "# " title line.
- SEARCH WORDS: the plain words of the target query are SPOKEN once in the first 60 seconds of the hook and once more in the body, the way a person would say them, and they appear in the first two lines of the description. Never stuffed, never at the cost of the voice.${phrases ? ` If one of these real search phrases honestly fits this idea, use its exact wording; if none fits, ignore the list:\n${phrases}` : ''}
${c.intro ? `- The second paragraph of the hook is the CANONICAL INTRO, word for word: ${c.intro}\n` : ''}- "## CLOSE (read as written)" ends with a close beat of 40 to 70 spoken words with ONE soft pointer and no hard pitch.${close ? ` The pointer for this script: ${close}` : ' This brand has no pointer set: close on the lesson, with no pitch at all.'}
- After the close: "## SKELETON (riff this)" with "### SECTION N: <SAME TITLE>" sub headers, talking point bullets and [EDITOR: ...] notes (use the skeleton's "On screen" lines), ending with a "### CLOSE" sub header that repeats the pointer as a talking point.
- Then the description block, built from the template below. The slug for its link lines is: ${slugOf(name)}
- Then "## Editor Notes (consolidated)" and "## Status" as in the format.
- [EDITOR:] and [HOST:] notes live ONLY in the skeleton block and the editor notes. The read block is pure spoken text.

THE FACT LOCK (a reviewer checks every line against the brief, and the script is thrown away if this fails)
- Every number, dollar amount, name, company and story in the script must be in the BRIEF. If the brief does not say it, the script does not say it. No invented deals, no invented statistics, no invented dialogue.
- Stories come from the STORIES passages only, told the way they told them.${c.privateCalls ? ' Recorded calls with members are private: use only the host\'s side. Never a member\'s name, never a detail that points at one company, never the name or date of a call. Say "a member who ran a small shop".' : ''}
- When a co host, a guest or a member tells a story, say so. Never tell someone else's story as the host's own.

HOUSE STYLE
${houseLines(c)}
${redo.length ? `\nTHE LAST DRAFT WAS THROWN AWAY. Fix exactly this, this time:\n${redo.map((r) => `- ${r}`).join('\n')}\n` : ''}
${doc.lane ? `THE LANE (method)\n${doc.lane}\n\n` : ''}THE FILE FORMAT (follow it exactly; every hard rule is load bearing for the tooling)
${doc.format}

THE DESCRIPTION TEMPLATE
${doc.description}
${doc.voice ? `\nTHEIR VOICE (the brand's voice file)\n${doc.voice}\n` : ''}${doc.frameworks ? `\nTHEIR FRAMEWORKS (the named ideas they teach; never contradict them)\n${doc.frameworks}\n` : ''}
BRIEF (the only evidence)
${brief}`;
}

export function reviewPrompt({ script, brief, doc, band, strangers = [], cfg }) {
  const c = cfgOf(cfg);
  return `You are the last check on a YouTube teleprompter script for ${c.name} before it goes to them. It was drafted from the BRIEF below${c.revoice ? ' and then rewritten into their way of talking by the brand\'s own voice step' : ''}. Judge the script as written. Do not use tools.

CHECK, IN THIS ORDER
1. THE FACT LOCK. Every number, dollar amount, name, company and story in the read block (hook through close) must be in the BRIEF. Anything the brief does not say is a failure.${c.privateCalls ? ' A member\'s name, a detail that points at one member\'s company, or the name or date of a private call is a failure.' : ''} Someone else's story told as the host's own is a failure.${strangers.length ? `\n   A machine check found these figures in the script and not in the brief. Look at each one (a figure spoken in words can match a figure in digits): ${strangers.join(', ')}` : ''}
2. THE QC METHOD below: the accuracy, framework and gap passes and the voice pass. Skip the batch redundancy pass (this is a single script) and do not fail it for search wording.
3. THEIR VOICE per the voice file. Could any creator in this field have said this, or is it them?
4. LENGTH. The read block should be about ${band.aim.toLocaleString('en-US')} spoken words; under ${band.floor.toLocaleString('en-US')} or over ${band.ceiling.toLocaleString('en-US')} is a reject.

ANSWER WITH ONE JSON OBJECT AND NOTHING ELSE
{"verdict":"approve" | "fix" | "reject","reasons":["short plain reason", ...],"fixes":[{"action":"cut","find":"<one whole sentence copied exactly from the read block>"},{"action":"swap","find":"<one whole sentence copied exactly from the read block>","replace":"<their own words, copied exactly from a STORIES passage or a quote in the brief>"}]}
- approve: it can go to them as it is. reasons may be empty, fixes must be empty.
- fix: it is good and needs at most ${MAX_FIXES} SMALL fixes. A fix either cuts one sentence, or swaps one sentence for their own words copied from the brief. Never new prose: a "replace" that is not word for word in the brief is refused and the script is thrown away. Each "find" must be one sentence of at most ${FIX_MAX_WORDS} words that appears exactly once.
- reject: a fact lock failure that a cut cannot repair, more than ${MAX_FIXES} problems, the wrong voice throughout, or the wrong length. Give the reasons the next draft must fix.

THE QC METHOD
${doc.qc}
${doc.voice ? `\nTHEIR VOICE (the brand's voice file)\n${doc.voice}\n` : ''}${doc.frameworks ? `\nTHEIR FRAMEWORKS\n${doc.frameworks}\n` : ''}
BRIEF (the only evidence)
${brief}

SCRIPT
${script}`;
}
export function parseReview(text) {
  const j = parseModelJson(text);
  if (!j || !['approve', 'fix', 'reject'].includes(j.verdict)) throw new Error('the review has no verdict');
  const reasons = (Array.isArray(j.reasons) ? j.reasons : []).map((r) => String(r).trim()).filter(Boolean).slice(0, 8);
  const fixes = Array.isArray(j.fixes) ? j.fixes : [];
  if (j.verdict === 'approve' && fixes.length) return { verdict: 'fix', reasons, fixes };
  if (j.verdict === 'fix' && !fixes.length) return { verdict: 'reject', reasons: reasons.length ? reasons : ['the review asked for fixes and gave none'], fixes: [] };
  return { verdict: j.verdict, reasons, fixes };
}

// ------------------------------------------------------------------ mechanical checks and the fix applier

const normWords = (s) => String(s).toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z0-9$%']+/g, ' ').trim();

/** The read block (hook through close) as [start, end) offsets in the file. */
export function readBlock(md) {
  const a = md.search(/^##\s+HOOK\b/m), b = md.search(/^##\s+SKELETON\b/m);
  return a >= 0 && b > a ? { start: a, end: b } : null;
}
export function spokenOf(md) {
  const rb = readBlock(md);
  if (!rb) return '';
  return md.slice(rb.start, rb.end).split('\n').filter((l) => { const t = l.trim(); return t && !/^#/.test(t) && !/^-{3,}$/.test(t) && !NOTE_LINE.test(t) && !/^>/.test(t); }).join('\n');
}
/** House style, applied by rule. Number ranges become "10 to 15"; dashes become commas (when the brand bans them). Words are never changed. */
export function normalizeHouse(md, cfg) {
  const c = cfgOf(cfg);
  const noDashes = c.rules.noDashes !== false;
  return md.split('\n').map((line) => {
    const t = line.trim();
    if (/https?:\/\//.test(line) || /^>\s*(Google Doc|Idea):/.test(t) || /^(-{3,}|\*{3,})$/.test(t) || /^#\w/.test(t)) return line;
    const lead = line.match(/^(\s*(?:[-*+]\s+(?:\[[ x]\]\s+)?)?)/)[1];
    let body = line.slice(lead.length);
    if (noDashes) {
      body = body.replace(/(?<![\d-])(\d{1,3})\s*[‐-―−-]\s*(\d{1,3})(?![\d-])/g, '$1 to $2')
        .replace(/\s*[‒-―]\s*/g, ', ')
        .replace(/\s+-\s+/g, ', ').replace(/ ,/g, ',');
    }
    if (c.noHyphens) body = body.replace(/(\w)[‐‑-](?=\w)/g, '$1 ');
    return lead + body;
  }).join('\n');
}
/** Take the model's answer down to the file: no fences, nothing before the title line, one trailing newline. */
export function cleanDraft(text, cfg) {
  let s = String(text).replace(/\r/g, '').trim().replace(/^```(?:markdown|md)?\s*\n/, '').replace(/\n```\s*$/, '');
  const i = s.search(/^# \S/m);
  if (i > 0) s = s.slice(i);
  return normalizeHouse(s, cfg).trim() + '\n';
}
/** Every rule a machine can decide. An empty list means the file may go to the review (or be saved). */
export function checkScript(md, { band, spokenWords: count = spokenWords, cfg } = {}) {
  const c = cfgOf(cfg);
  const p = [];
  if (/^\s*---\s*\n/.test(md)) p.push('the file starts with frontmatter, a script never has any');
  if (!/^# \S/.test(md)) p.push('the file does not start with its "# " title line');
  if (!/^>\s*Target query[^:\n]*:\s*\S/m.test(md)) p.push('the "> Target query:" line is missing');
  if (!/^> Google Doc:/m.test(md)) p.push('the "> Google Doc:" placeholder line is missing');
  if (!/^##\s+HOOK\b/m.test(md)) p.push('no "## HOOK / INTRO" section');
  const secs = (md.match(/^##\s+SECTION\s+\d+:/gm) || []).length;
  if (secs < 3) p.push(`only ${secs} "## SECTION N:" sections, it needs at least 3`);
  if (!/^##\s+CLOSE\b/m.test(md)) p.push('no "## CLOSE" section');
  if (!/^##\s+SKELETON \(riff this\)/m.test(md)) p.push('no "## SKELETON (riff this)" block');
  if (!/^##\s+DESCRIPTION\b/m.test(md)) p.push('no "## DESCRIPTION (paste into YouTube)" block');
  const rb = readBlock(md);
  if (rb) {
    const block = md.slice(rb.start, rb.end);
    if (c.intro && !block.includes(c.intro)) p.push('the canonical intro is not in the hook word for word');
    if (/^\s*\[[A-Z][A-Z ]{1,14}:/m.test(block)) p.push('an [EDITOR:] or [HOST:] note sits in the read block');
    if (/^\s*[-*+]\s/m.test(block)) p.push('a bullet sits in the read block, it must be spoken paragraphs only');
    const spoken = spokenOf(md);
    if (c.rules.noDashes !== false && (DASH_CHARS.test(spoken) || /\s[‐‑−-]\s/.test(spoken))) p.push('a dash is in the spoken text');
    if (c.noHyphens && /\w[‐‑-]\w/.test(spoken)) p.push('a hyphen is in the spoken text');
    for (const w of c.rules.neverWords || []) if (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(spoken)) p.push(`the spoken text says "${w}", a word this person never says`);
    for (const ph of c.rules.bannedPhrases || []) if (new RegExp(`\\b${ph.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(spoken)) p.push(`the spoken text uses the banned phrase "${ph}"`);
    for (const b of c.banned) { const m = spoken.match(b.re); if (m) p.push(`${b.why} (found "${m[0]}")`); }
  }
  if (band && count) {
    const n = count(md);
    if (n < band.floor) p.push(`too short: ${n} spoken words, the floor is ${band.floor}`);
    if (n > band.ceiling) p.push(`too long: ${n} spoken words, the ceiling is ${band.ceiling}`);
  }
  return p;
}
/** A voice step may reword the canonical intro too. It goes back word for word (the hook paragraph closest to it). */
export function restoreIntro(md, cfg) {
  const c = cfgOf(cfg);
  const rb = readBlock(md);
  if (!c.intro || !rb || md.slice(rb.start, rb.end).includes(c.intro)) return md;
  const block = md.slice(rb.start, rb.end);
  const hookEnd = (() => { const i = block.search(/\n---\n|\n##\s+SECTION/); return i < 0 ? block.length : i; })();
  const paras = block.slice(0, hookEnd).split(/\n\s*\n/);
  let best = -1, score = 0;
  paras.forEach((x, i) => { if (/^\s*#/.test(x)) return; const s = jaccard(x, c.intro); if (s > score) { score = s; best = i; } });
  if (best < 0 || score < 0.35) return md; // checkScript reports it
  paras[best] = c.intro;
  return md.slice(0, rb.start) + paras.join('\n\n') + block.slice(hookEnd) + md.slice(rb.end);
}
/** Figures in the spoken text that the brief never shows as digits. Handed to the reviewer, never a verdict by itself. */
export function strangeFigures(md, brief, cfg) {
  const c = cfgOf(cfg);
  const digits = (s) => (String(s).match(/\$?\d[\d,]*(?:\.\d+)?%?/g) || []).map((x) => x.replace(/[$,%]/g, '').replace(/\.0+$/, ''));
  const known = new Set(digits(`${brief} ${c.intro}`));
  return [...new Set((spokenOf(md).match(/\$?\d[\d,]*(?:\.\d+)?%?/g) || []).filter((x) => !known.has(x.replace(/[$,%]/g, '').replace(/\.0+$/, ''))))].slice(0, 20);
}

/**
 * The reviewer's fixes, applied by rule. At most three, each one sentence: a cut, or a swap whose replacement is
 * the person's own words, found word for word in the brief. Anything else refuses the whole set and nothing changes.
 */
export function applyScriptFixes({ markdown, fixes, brief, cfg }) {
  const c = cfgOf(cfg);
  if (!Array.isArray(fixes) || !fixes.length) return { ok: false, reason: 'no fixes to apply' };
  if (fixes.length > MAX_FIXES) return { ok: false, reason: `${fixes.length} fixes, the limit is ${MAX_FIXES}` };
  const briefNorm = ` ${normWords(brief)} `;
  let md = markdown;
  const applied = [];
  for (const [i, f] of fixes.entries()) {
    const n = i + 1, action = f && f.action, find = f && typeof f.find === 'string' ? f.find.trim() : '';
    if (action !== 'cut' && action !== 'swap') return { ok: false, reason: `fix ${n}: the action must be cut or swap` };
    if (!find || /\n/.test(find)) return { ok: false, reason: `fix ${n}: "find" must be one sentence on one line` };
    const fw = words(find);
    if (fw < FIX_MIN_WORDS || fw > FIX_MAX_WORDS) return { ok: false, reason: `fix ${n}: "find" is ${fw} words, a fix is ${FIX_MIN_WORDS} to ${FIX_MAX_WORDS}` };
    const rb = readBlock(md);
    if (!rb) return { ok: false, reason: 'the script has no read block' };
    const where = md.indexOf(find);
    if (where < 0) return { ok: false, reason: `fix ${n}: the sentence is not in the script` };
    if (md.indexOf(find, where + 1) >= 0) return { ok: false, reason: `fix ${n}: the sentence appears more than once` };
    if (where < rb.start || where + find.length > rb.end) return { ok: false, reason: `fix ${n}: the sentence is outside the read block` };
    if (/^\s*#/.test(find)) return { ok: false, reason: `fix ${n}: a heading cannot be fixed` };
    const introAt = c.intro ? md.indexOf(c.intro) : -1;
    if (introAt >= 0 && where < introAt + c.intro.length && where + find.length > introAt) return { ok: false, reason: `fix ${n}: the canonical intro is never changed` };
    let put = '';
    if (action === 'swap') {
      put = typeof f.replace === 'string' ? f.replace.trim() : '';
      const rw = words(put);
      if (!put || /\n/.test(put)) return { ok: false, reason: `fix ${n}: a swap needs one line of their words` };
      if (rw < FIX_MIN_WORDS || rw > FIX_MAX_WORDS) return { ok: false, reason: `fix ${n}: the replacement is ${rw} words, a fix is ${FIX_MIN_WORDS} to ${FIX_MAX_WORDS}` };
      if (c.rules.noDashes !== false && (DASH_CHARS.test(put) || /\s-\s/.test(put))) return { ok: false, reason: `fix ${n}: the replacement carries a dash` };
      if (!briefNorm.includes(` ${normWords(put)} `)) return { ok: false, reason: `fix ${n}: the replacement is not their words from the brief` };
    }
    md = md.slice(0, where) + put + md.slice(where + find.length);
    applied.push({ action, find, ...(put ? { replace: put } : {}) });
  }
  const rb = readBlock(md);
  const tidy = md.slice(rb.start, rb.end).split('\n').map((l) => (/^\s*$/.test(l) ? '' : l.replace(/ {2,}/g, ' ').replace(/ ([,.?!])/g, '$1').replace(/^ +/, ''))).join('\n').replace(/\n{3,}/g, '\n\n');
  return { ok: true, markdown: md.slice(0, rb.start) + tidy + md.slice(rb.end), applied };
}

// ------------------------------------------------------------------ one script, start to finish

/** A short reason a page can carry: plain words, no dash. */
export function shortReason(s) { return String(s || 'it did not finish').replace(/[‐-―−-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) || 'it did not finish'; }

/**
 * The state machine for one idea. Every outside effect comes in through `deps`, so the tests run it with fakes:
 *   setStatus(status, extra)   writing | ready | failed   (extra: { docUrl, file, note })
 *   attempt(n, redo)           one full pass (draft, voice step, review); returns { ok: true, markdown } or { ok: false, reasons }
 *   ship(markdown)             save (and upload when allowed); returns { file, docUrl } (or just the Doc link)
 *   removeRequest()            take the request off the queue
 * Returns { status: 'ready' | 'failed', ... }. Two failed attempts is `failed`.
 */
export async function runIdea({ id, deps, log: say = () => {} }) {
  await deps.setStatus('writing');
  let redo = [], last = 'it did not finish';
  for (let n = 1; n <= 2; n++) {
    let r;
    try { r = await deps.attempt(n, redo); } catch (e) { r = { ok: false, reasons: [firstLine(e)] }; }
    if (r && r.ok) {
      try {
        const shipped = await deps.ship(r.markdown);
        const out = typeof shipped === 'string' ? { docUrl: shipped } : { ...(shipped || {}) };
        await deps.setStatus('ready', out);
        await deps.removeRequest().catch((e) => say(`${id}: the request could not be removed (${firstLine(e)})`));
        return { status: 'ready', ...out, attempts: n };
      } catch (e) { last = `saving or uploading failed: ${firstLine(e)}`; say(`${id}: ${last}`); break; } // a good script that could not ship is not redrafted
    }
    redo = (r && r.reasons) || [];
    last = redo[0] || last;
    say(`${id}: attempt ${n} failed: ${redo.join(' | ') || last}${n === 1 ? '. Drafting once more, right away' : ''}`);
  }
  const note = shortReason(last);
  await deps.setStatus('failed', { note });
  await deps.removeRequest().catch((e) => say(`${id}: the request could not be removed (${firstLine(e)})`));
  return { status: 'failed', note };
}

/** The line that ties a script file to its idea. Added when the writer left it out. */
export function ideaLine(md, idea, date) {
  if (new RegExp(`^> Idea: ${idea.id} `, 'm').test(md)) return md;
  return md.replace(/^(> Google Doc:.*)$/m, `$1\n> Idea: ${idea.id} (written on demand, ${date})`);
}

/** One row in the topic ledger (created with its header the first time). */
export function ledgerRow(file, { date, name, idea, angle = '' }) {
  const head = '# Script topic ledger\n\nEvery long form script ever written: what it answered, from which angle, and the stories, numbers and frameworks it claimed. Read it before planning a batch; a query comes back only from an angle not used yet.\n\n## The ledger\n\n| Date | Title | Target query | Angle | Key beats |\n|---|---|---|---|---|\n';
  const text = fs.existsSync(file) ? read(file) : head;
  const cell = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
  const short = name.replace(/^YouTube - \d{4}-\d{2}-\d{2} - /, '').replace(/\.md$/, '');
  const beats = (idea.stories || []).map((s) => s.label).filter(Boolean).join('; ');
  const row = `| ${date} | ${cell(short)} | ${cell(targetQuery(idea).question)} | ${cell(angle || idea.angle || 'on demand')} | idea ${idea.id}${beats ? `: ${cell(beats)}` : ''} |`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${text.replace(/\n*$/, '\n')}${row}\n`);
  return row;
}

// ------------------------------------------------------------------ the live wiring

const IDEAS_STATE = path.join(PLUGIN_ROOT, 'modules', 'ideas', 'ideas-state.mjs');

async function context(argv) {
  const project = await tryProject(argv);
  const scripts = await openState('scripts', { argv, project });
  const noDir = argv.filter((a, i) => !(a === '--dir' || a.startsWith('--dir=') || argv[i - 1] === '--dir'));
  const ideas = await openState('ideas', { argv: noDir, project });
  const cfg = scriptConfig(project);
  const slug = project?.slug || scripts.slug;
  return {
    project, cfg, slug,
    root: scripts.dir,
    requestsFile: path.join(scripts.dir, 'requests.json'),
    workDir: path.join(scripts.dir, '.work'),
    lockDir: path.join(scripts.dir, '.work', 'lock'),
    ledger: path.join(scripts.dir, 'topic-ledger.md'),
    bankFile: path.join(ideas.dir, 'ideas.json'),
    today: todayYmd(project),
  };
}
const bankIdeas = (ctx) => (readJson(ctx.bankFile, { ideas: [] }).ideas || []).filter((t) => t && typeof t === 'object');
const clientArgs = (ctx) => (ctx.slug ? ['--client', ctx.slug] : []);
function ideasState(ctx, args) {
  if (!fs.existsSync(IDEAS_STATE)) return Promise.reject(new Error('the ideas module is not installed (modules/ideas/ideas-state.mjs)'));
  return command(process.execPath, [IDEAS_STATE, ...args, ...clientArgs(ctx)], { timeout: 180000 });
}
const readRequests = (ctx) => readJson(ctx.requestsFile, { version: 1, requests: {} });
function removeRequest(ctx, id) {
  const box = readRequests(ctx);
  if (!box.requests || !(id in box.requests)) return;
  delete box.requests[id];
  writeJsonAtomic(ctx.requestsFile, box);
}
/** How many scripts this brand already has: the close pointer rotates on it. */
function scriptCount(ctx) {
  try { return fs.readdirSync(ctx.root, { withFileTypes: true }).filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name)).reduce((n, d) => n + fs.readdirSync(path.join(ctx.root, d.name)).filter((f) => /^YouTube - .*\.md$/.test(f)).length, 0); } catch { return 0; }
}
/** The file name, never taking over another idea's script that happens to share a title. */
function pickName(ctx, idea, date) {
  const dir = path.join(ctx.root, date);
  const base = fileName(idea, date);
  for (let n = 1; n < 9; n++) {
    const name = n === 1 ? base : base.replace(/\.md$/, ` ${n}.md`);
    const f = path.join(dir, name);
    if (!fs.existsSync(f) || new RegExp(`^> Idea: ${idea.id} `, 'm').test(read(f))) return name;
  }
  throw new Error('too many scripts share this title today');
}
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

function liveDeps(ctx, idea, { upload = false, say }) {
  const { cfg } = ctx;
  const id = idea.id, dir = path.join(ctx.workDir, id), date = ctx.today;
  let doc, brief, band = wordBand(idea, cfg);
  const pointer = pointerFor(cfg, scriptCount(ctx));
  const phrases = searchPhrases(ctx.project?.data?.paths?.search_brief ? ctx.project.path('search_brief') : '');
  const setup = async () => {
    if (doc) return;
    fs.mkdirSync(dir, { recursive: true });
    doc = doctrine(cfg, { project: ctx.project });
    const b = await buildBrief(idea, { story: (ref) => ideasState(ctx, ['story', ref, '--pad', '60']).then((r) => r.stdout) });
    brief = b.text;
    fs.writeFileSync(path.join(dir, 'brief.md'), brief);
    say(`${id}: brief built, ${words(brief)} words, ${b.stories.filter((s) => s.words).length} of ${b.stories.length} story passages`);
  };
  return {
    setStatus: async (status, extra = {}) => {
      const args = ['script', id, '--status', status];
      if (extra.docUrl) args.push('--doc-url', extra.docUrl);
      if (extra.file) args.push('--file', extra.file);
      if (extra.note) args.push('--note', extra.note);
      await ideasState(ctx, args);
      say(`${id}: marked ${status}${extra.note ? ` (${extra.note})` : ''}`);
    },
    attempt: async (n, redo) => {
      await setup();
      say(`${id}: attempt ${n}: drafting with Claude`);
      const draft = cleanDraft(await askClaude({ prompt: draftPrompt({ idea, brief, doc, date, redo, phrases, cfg, pointer }), timeoutMs: 15 * 60000 }), cfg);
      const draftFile = path.join(dir, `draft-${n}.md`), voicedFile = path.join(dir, `voiced-${n}.md`);
      fs.writeFileSync(draftFile, draft);
      let problems = checkScript(draft, { band, cfg });
      if (problems.length) return { ok: false, reasons: problems };
      let voiced = draft;
      if (cfg.revoice) {
        say(`${id}: attempt ${n}: draft is ${spokenWords(draft)} spoken words; the brand's voice step rewrites it`);
        const line = cfg.revoice.replace(/\{in\}/g, shq(draftFile)).replace(/\{out\}/g, shq(voicedFile));
        await command('/bin/sh', ['-c', line], { cwd: ctx.project?.dir || HERE, timeout: 50 * 60000 });
        if (!fs.existsSync(voicedFile)) throw new Error('the voice step wrote no file at {out}');
        voiced = restoreIntro(normalizeHouse(read(voicedFile), cfg), cfg);
        problems = checkScript(voiced, { band, cfg });
        if (problems.length) return { ok: false, reasons: problems };
      } else say(`${id}: attempt ${n}: no scripts.revoice_command set, so the draft goes to the review as written`);
      say(`${id}: attempt ${n}: Claude reviews it against the QC method, the voice file and the fact lock`);
      let review = null, err = '';
      for (let k = 0; k < 2 && !review; k++) {
        try { review = parseReview(await askClaude({ prompt: reviewPrompt({ script: voiced, brief, doc, band, strangers: strangeFigures(voiced, brief, cfg), cfg }), timeoutMs: 12 * 60000 })); }
        catch (e) { err = firstLine(e); say(`${id}: review answer unusable (${err})${k ? '' : '; asking once more'}`); }
      }
      review ||= { verdict: 'reject', reasons: [`the review did not complete: ${err}`], fixes: [] };
      fs.writeFileSync(path.join(dir, `review-${n}.json`), JSON.stringify(review, null, 1));
      say(`${id}: attempt ${n}: review says ${review.verdict}${review.reasons.length ? `: ${review.reasons.join(' | ')}` : ''}${review.fixes.length ? ` (${review.fixes.length} fixes)` : ''}`);
      if (review.verdict === 'reject') return { ok: false, reasons: review.reasons.length ? review.reasons : ['the review rejected it'] };
      if (review.verdict === 'fix') {
        const out = applyScriptFixes({ markdown: voiced, fixes: review.fixes, brief, cfg });
        if (!out.ok) return { ok: false, reasons: [`the review's fixes were refused: ${out.reason}`, ...review.reasons] };
        voiced = out.markdown;
        problems = checkScript(voiced, { band, cfg });
        if (problems.length) return { ok: false, reasons: problems.map((x) => `after the fixes: ${x}`) };
        say(`${id}: attempt ${n}: applied ${out.applied.length} small fixes`);
      }
      return { ok: true, markdown: voiced };
    },
    ship: async (markdown) => {
      if (/^\s*---\s*\n/.test(markdown)) throw new Error('refusing to save a script with frontmatter');
      const name = pickName(ctx, idea, date);
      const file = path.join(ctx.root, date, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, ideaLine(markdown, idea, date));
      say(`${id}: saved ${file}`);
      try { ledgerRow(ctx.ledger, { date, name, idea }); } catch (e) { say(`${id}: the topic ledger row was not added (${firstLine(e)})`); }
      let docUrl = '';
      if (upload && cfg.docs.enabled) {
        await command(process.execPath, [path.join(HERE, 'scripts-upload.mjs'), 'upload', '--date', date, '--file', name, '--upload', ...clientArgs(ctx)], { cwd: dir, timeout: 5 * 60000 });
        docUrl = (read(file).match(/^>\s*Google Doc:\s*(https:\/\/docs\.google\.com\/document\/d\/\S+)/m) || [])[1] || '';
        if (!docUrl) throw new Error('the upload wrote no Google Doc link into the script');
      } else if (upload) say(`${id}: --upload was given but scripts.docs.enabled is not true in brand.yaml, so it stays a local file`);
      say(`${id}: READY ${docUrl || file}`);
      return { file, docUrl };
    },
    removeRequest: async () => removeRequest(ctx, id),
  };
}

async function dryRun(ctx, id, { upload }) {
  const say = (m) => console.log(m);
  const idea = bankIdeas(ctx).find((t) => t.id === id);
  if (!idea) { console.error(`no idea "${id}" in the ideas bank (${ctx.bankFile})`); process.exit(1); }
  const { cfg } = ctx;
  const date = ctx.today, band = wordBand(idea, cfg), tq = targetQuery(idea), name = fileName(idea, date);
  say(`REHEARSAL for "${id}". Nothing is written, uploaded or sent to a model.\n`);
  say(`Idea: ${titleA(idea)} (${idea.type || 'idea'}, ${idea.runtime || 'no runtime'})`);
  say(`Script stamp now: ${idea.script ? JSON.stringify(idea.script) : 'none'}\n`);
  say(`a. Would run: node modules/ideas/ideas-state.mjs script ${id} --status writing`);
  const b = await buildBrief(idea, { story: (ref) => ideasState(ctx, ['story', ref, '--pad', '60']).then((r) => r.stdout) });
  say(`b. Brief built in memory: ${words(b.text).toLocaleString('en-US')} words. ${idea.skeleton?.length || 0} skeleton sections, ${b.stories.length} linked stories:`);
  for (const s of b.stories) say(`     ${s.ref}: ${s.words ? `${s.words.toLocaleString('en-US')} words of transcript` : s.error ? `NOT READ (${s.error})` : 'no transcript to pull (a framework or a card quote only)'}`);
  const doc = doctrine(cfg, { project: ctx.project });
  const prompt = draftPrompt({ idea, brief: b.text, doc, date, cfg, pointer: pointerFor(cfg, scriptCount(ctx)) });
  say(`c. Would draft with headless Claude (model ${process.env.SOCIAL_MACHINE_MODEL || 'opus'}). Prompt: ${words(prompt).toLocaleString('en-US')} words.`);
  say(`     Target ${band.aim.toLocaleString('en-US')} spoken words for ${band.minutes} minutes at ${cfg.wpm} words a minute (floor ${band.floor.toLocaleString('en-US')}, ceiling ${band.ceiling.toLocaleString('en-US')}).`);
  say(`     Top block: > Target query: ${tq.category}, "${tq.question}"`);
  say(`     Canonical intro: ${cfg.intro ? 'set, checked word for word' : 'not set (scripts.canonical_intro), not checked'}. Close pointer: ${pointerFor(cfg, scriptCount(ctx)) || 'none set (scripts.close_pointers)'}`);
  say(`d. Voice step: ${cfg.revoice ? `would run: ${cfg.revoice}` : 'none set (scripts.revoice_command), skipped'}`);
  say(`e. Would review with headless Claude against the QC method (${words(doc.qc)} words) and the fact lock. At most ${MAX_FIXES} fixes, each a cut or a swap for their own words from the brief. A reject or a failed check: ONE redraft.`);
  say(`f. Would save: ${path.join(ctx.root, date, name)} and add a row to ${ctx.ledger}`);
  say(`   Google Doc: ${cfg.docs.enabled ? (upload ? 'would upload (scripts-upload.mjs upload --upload)' : 'enabled in brand.yaml, but --upload was not given, so no upload') : 'off (scripts.docs.enabled is not true)'}`);
  say(`g. Would run: node modules/ideas/ideas-state.mjs script ${id} --status ready --file <the file>${cfg.docs.enabled && upload ? ' --doc-url <the Doc link>' : ''}, then take "${id}" off the queue.`);
  say(`\nRehearsal done. Nothing changed.`);
}

async function writeOne(ctx, idea, opts, say) {
  const r = await runIdea({ id: idea.id, deps: liveDeps(ctx, idea, { ...opts, say }), log: say });
  say(`${idea.id}: finished ${r.status}${r.docUrl || r.file ? ` ${r.docUrl || r.file}` : ''}${r.note ? ` (${r.note})` : ''}`);
  return r;
}

async function runQueue(ctx, opts) {
  const requests = parseRequests(readRequests(ctx));
  const lost = orphans(bankIdeas(ctx), requests);
  if (!requests.length && !lost.length) { console.log('No script requests waiting.'); return; }
  const release = acquireLock(ctx.lockDir);
  if (!release) { console.log('A script is being written right now; try again later.'); return; }
  try {
    for (const id of lost) { log(`${id}: was left on writing by a run that stopped; marking it failed`); await ideasState(ctx, ['script', id, '--status', 'failed', '--note', 'the job stopped part way']).catch((e) => log(`${id}: ${firstLine(e)}`)); }
    const done = new Set();
    for (;;) {
      const next = parseRequests(readRequests(ctx)).find((r) => !done.has(r.id));
      if (!next) break;
      done.add(next.id);
      const idea = bankIdeas(ctx).find((t) => t.id === next.id);
      const d = decide(idea, next);
      if (d.action === 'drop') { log(`${next.id}: request dropped, ${d.why}`); removeRequest(ctx, next.id); continue; }
      log(`${next.id}: request from ${next.at} (${d.why})`);
      try { await writeOne(ctx, idea, opts, log); } catch (e) { log(`${next.id}: stopped: ${firstLine(e)}`); }
    }
  } finally { release(); }
}

const HELP = `script-on-demand.mjs: write one teleprompter script for an idea someone picked.

  request <ideaId> --client <slug>     queue one idea (at most ${MAX_WAITING} wait at once)
  cancel <ideaId> --client <slug>      take it off the queue
  run --client <slug> [--upload]       write every waiting request, oldest first
  write <ideaId> --client <slug> [--upload] [--dry-run]
  status --client <slug>               the queue and every idea with a script stamp

--upload makes a Google Doc too, and only when scripts.docs.enabled is true in brand.yaml.
--dry-run prints every step and changes nothing (no model, no files).`;

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(HELP); return; }
  const cmd = argv[0];
  const ctx = await context(argv);
  const upload = argv.includes('--upload');
  if (cmd === 'request' || cmd === 'cancel') {
    const id = argv[1];
    if (!id || !ID_RE.test(id)) { console.error(`usage: script-on-demand.mjs ${cmd} <ideaId> --client <slug>`); process.exit(1); }
    if (cmd === 'cancel') { removeRequest(ctx, id); console.log(`${id}: off the queue`); return; }
    if (!bankIdeas(ctx).some((t) => t.id === id)) { console.error(`no idea "${id}" in the ideas bank (${ctx.bankFile})`); process.exit(1); }
    const r = addRequest(readRequests(ctx), id);
    if (r.added) writeJsonAtomic(ctx.requestsFile, r.box);
    console.log(`${id}: ${r.why}`);
    if (!r.added && r.why !== 'already waiting') process.exitCode = 1;
    return;
  }
  if (cmd === 'status') {
    const requests = parseRequests(readRequests(ctx));
    console.log(JSON.stringify({ requests: requests.map(({ id, at: when }) => ({ id, at: when })), scripts: bankIdeas(ctx).filter((t) => t.script).map((t) => ({ id: t.id, ...t.script })) }, null, 2));
    return;
  }
  if (cmd === 'run' || cmd === 'poll') return runQueue(ctx, { upload });
  if (cmd === 'write') {
    const id = argv[1];
    if (!id || !ID_RE.test(id)) { console.error('usage: script-on-demand.mjs write <ideaId> --client <slug> [--dry-run] [--upload]'); process.exit(1); }
    if (argv.includes('--dry-run') || argv.includes('--dry')) return dryRun(ctx, id, { upload });
    const idea = bankIdeas(ctx).find((t) => t.id === id);
    if (!idea) { console.error(`no idea "${id}" in the ideas bank`); process.exit(1); }
    const release = acquireLock(ctx.lockDir);
    if (!release) { console.error('another script is being written right now'); process.exit(1); }
    try { const r = await writeOne(ctx, idea, { upload }, log); if (r.status !== 'ready') process.exitCode = 2; } finally { release(); }
    return;
  }
  console.error(HELP);
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  main().catch((e) => { log(`error: ${firstLine(e)}`); process.exit(1); });
}
