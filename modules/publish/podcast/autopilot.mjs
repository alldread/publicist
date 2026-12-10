#!/usr/bin/env node
/**
 * autopilot.mjs: the podcast runs itself, up to the one step that is always yours: the review.
 * Off unless brand.yaml says `modules.podcast_autopilot: true` and the timer is installed
 * (node modules/loops/schedule-jobs.mjs install --client <slug>).
 *
 * Each tick (the timer runs one a day, and you can run one by hand):
 *   idle     1. (optional, podcast.autopilot.riverside_maker: true) the Riverside maker exports any new
 *               recording's Magic Episode (riverside-studio.mjs auto).
 *            2. A headless Claude pass reads the decision sheet (autopilot-sheet.md): is there a new episode
 *               (a new Riverside export, or a file dropped in the brand's podcast inbox folder)? If so it
 *               downloads it, transcribes it, checks the start, the end and the whole middle for things to
 *               cut, writes the title, show notes and chapters, and builds the review gate. It never
 *               uploads or publishes anything (it cannot: every send needs the review page's stamp).
 *            3. When a gate is ready, the review page is started and you get a notification with its address.
 *   review   the page waits for you. Once it is submitted:
 *               approved      -> release.mjs stage (Captivate draft, YouTube private, queued for release day)
 *               not approved  -> you get a note saying so; nothing is staged
 *            A reminder goes out once if it has waited a day.
 * Going live is the release job's alone (release.mjs run), so a bad stage can never go live the same minute.
 *
 *   autopilot.mjs tick   --client <slug> [--dry-run] [--force]   --force skips the "ran in the last 12 hours" check
 *   autopilot.mjs status --client <slug>
 *
 * --dry-run decides and prints; it runs no Claude pass, starts no page, stages and notifies nothing.
 * State: <cache>/<brand>/state/podcast-autopilot.json. Log lines go to stdout (the timer keeps them).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PLUGIN_ROOT, getKey, loadProject, projectGet, moduleOn, clientSlug, cacheDir, wantsHelp } from '../../../lib/env.mjs';
import { makeClock, defaultZone } from '../../../lib/clock.mjs';
import { jsonStore } from '../../../lib/store.mjs';
import { notify } from '../../../lib/notify.mjs';
import { verifyStamp } from '../approval.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const USAGE = 'usage: autopilot.mjs <tick|status> --client <slug> [--dry-run] [--force]';
const H = 3600000;
export const CHECK_GAP_H = 12;          // a check pass at most this often (a timer and a hand run never double up)
export const LOCK_STALE_H = 4;          // a lock older than this is a crashed run
export const REMIND_AFTER_H = 24;
export const PASS_TIMEOUT_H = 3;        // a full episode pass (download, transcribe, write) must finish inside this

/**
 * The next step from the saved state and the facts on disk. Pure, so the tests can walk every state.
 *   state: { phase: 'idle'|'review', lastCheck, gateDir, id, readyAt, remindedAt }
 *   facts: { now, force, gateStamp: { ok, approved, why } | null }
 */
export function nextStep(state, facts) {
  const phase = state.phase || 'idle';
  if (phase === 'review') {
    const g = facts.gateStamp;
    if (g && g.ok && g.approved) return { do: 'stage', why: 'the episode was approved on the review page' };
    if (g && g.ok && !g.approved) return { do: 'drop', why: 'the review page was submitted without approving the episode' };
    if (!state.remindedAt && facts.now - Date.parse(state.readyAt || 0) > REMIND_AFTER_H * H) return { do: 'remind', why: `the episode has waited for review over ${REMIND_AFTER_H} hours` };
    return { do: 'wait', why: g && g.why && !/no selections/.test(g.why) ? g.why : 'waiting for the review page to be submitted' };
  }
  if (!facts.force && state.lastCheck && facts.now - Date.parse(state.lastCheck) < CHECK_GAP_H * H) return { do: 'wait', why: `checked in the last ${CHECK_GAP_H} hours` };
  return { do: 'check', why: 'time for the daily check' };
}

function lock(dir) {
  const l = path.join(dir, 'autopilot.lock');
  fs.mkdirSync(dir, { recursive: true });
  try { fs.mkdirSync(l); }
  catch {
    if (Date.now() - fs.statSync(l).mtimeMs < LOCK_STALE_H * H) return null;
    fs.rmSync(l, { recursive: true, force: true }); fs.mkdirSync(l);
  }
  return () => fs.rmSync(l, { recursive: true, force: true });
}
const pidAlive = pid => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };

function serve(gateDir, port, host) {
  const child = spawn(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'review-server.mjs'), gateDir, '--port', String(port), '--host', host], { detached: true, stdio: 'ignore' });
  child.unref();
  return child.pid;
}

/** The headless check pass: the decision sheet plus this run's facts, on stdin, in the foreground. */
function checkPass(project, gateDir, log) {
  const sheet = fs.readFileSync(path.join(SELF, 'autopilot-sheet.md'), 'utf8');
  const facts = [
    'PASS: CHECK (unattended; nobody is watching this session)',
    `Brand slug: ${project.slug}`,
    `Brand folder: ${project.dir}`,
    `PLUGIN: ${PLUGIN_ROOT}`,
    `Gate folder to use if there is an episode: ${gateDir}`,
    `Handled sources (never prepare these again): ${jsonStore('podcast-handled', { slug: project.slug }).file}`,
    `Today: ${makeClock(defaultZone(project)).ymd()} (${defaultZone(project)})`,
  ].join('\n');
  const claude = getKey('CLAUDE_BIN', 'claude');
  const model = getKey('PUBLICIST_MODEL', 'opus');
  log(`check pass on ${model}`);
  const r = spawnSync(claude, ['-p', '--model', model, '--allowedTools', 'Bash,Read,Write,Edit,Glob,Grep'], { input: `${facts}\n\n---\n\n${sheet}`, encoding: 'utf8', cwd: project.dir, timeout: PASS_TIMEOUT_H * H, maxBuffer: 1 << 26 });
  if (r.error) throw new Error(r.error.code === 'ENOENT' ? 'the claude program was not found (set CLAUDE_BIN in the env file)' : r.error.message);
  process.stdout.write((r.stdout || '').split('\n').slice(-15).join('\n') + '\n');
  if (r.status !== 0) throw new Error(`the check pass ended with exit ${r.status}`);
}

async function tick(project, argv) {
  const DRY = argv.includes('--dry-run');
  const slug = project.slug;
  const log = (...a) => console.log(`[podcast autopilot] ${a.join(' ')}`);
  const ap = projectGet(project, 'podcast.autopilot', {}) || {};
  if (!moduleOn(project, 'podcast_autopilot', 'podcast.autopilot.enabled')) { console.log(`[podcast autopilot] off for ${slug} (set modules.podcast_autopilot: true in brand.yaml)`); return; }
  const store = jsonStore('podcast-autopilot', { slug });
  const state = store.read({ phase: 'idle' });
  const now = Date.now();
  let gateStamp = null;
  if (state.phase === 'review' && state.gateDir) {
    const v = verifyStamp(state.gateDir);
    gateStamp = { ok: v.ok, why: v.why, approved: v.ok && (v.sel.approved || []).some(a => a && a.id === state.id) };
  }
  const step = nextStep(state, { now, force: argv.includes('--force'), gateStamp });
  log(`${state.phase || 'idle'} -> ${step.do}: ${step.why}`);
  if (DRY || step.do === 'wait') {
    if (!DRY && state.phase === 'review' && !pidAlive(state.serverPid)) { state.serverPid = serve(state.gateDir, ap.review_port || 7851, ap.listen || '127.0.0.1'); store.write(state); log('the review page was down; started it again'); }
    return;
  }
  const release = lock(path.join(cacheDir(slug), 'podcast'));
  if (!release) { log('another run holds the lock; leaving it'); return; }
  const url = ap.review_url || `http://localhost:${ap.review_port || 7851}/`;
  const handled = jsonStore('podcast-handled', { slug });
  try {
    if (step.do === 'stage') {
      const r = spawnSync(process.execPath, [path.join(SELF, 'release.mjs'), 'stage', '--client', slug, '--gate', state.gateDir, '--id', state.id], { encoding: 'utf8' });
      process.stdout.write(r.stdout || '');
      if (r.status !== 0) throw new Error(`staging failed: ${(r.stderr || '').trim().split('\n').pop()}`);
      const h = handled.read({ sources: {} }); h.sources[state.source || state.id] = { at: new Date().toISOString(), id: state.id, outcome: 'staged' }; handled.write(h);
      if (pidAlive(state.serverPid)) { try { process.kill(state.serverPid); } catch {} }
      store.write({ phase: 'idle', lastCheck: state.lastCheck, lastStaged: state.id });
    } else if (step.do === 'drop') {
      const h = handled.read({ sources: {} }); h.sources[state.source || state.id] = { at: new Date().toISOString(), id: state.id, outcome: 'not approved' }; handled.write(h);
      if (pidAlive(state.serverPid)) { try { process.kill(state.serverPid); } catch {} }
      await notify({ title: 'Episode not staged', body: `${state.id} was not approved on the review page, so nothing was published. Run /podcast to fix it and review it again.`, kind: 'info' });
      store.write({ phase: 'idle', lastCheck: state.lastCheck });
    } else if (step.do === 'remind') {
      if (!pidAlive(state.serverPid)) state.serverPid = serve(state.gateDir, ap.review_port || 7851, ap.listen || '127.0.0.1');
      await notify({ title: 'An episode is waiting for you', body: `${state.id} is ready to review.`, url, kind: 'review' });
      store.write({ ...state, remindedAt: new Date().toISOString() });
    } else if (step.do === 'check') {
      if (ap.riverside_maker) {
        const m = spawnSync(process.execPath, [path.join(SELF, 'riverside-studio.mjs'), 'auto', '--client', slug], { encoding: 'utf8', timeout: 110 * 60000 });
        log(`Riverside maker exit ${m.status}`);
      }
      const gateDir = path.join(cacheDir(slug), 'gates', `podcast-${makeClock(defaultZone(project)).ymd()}`);
      fs.rmSync(path.join(gateDir, 'ready.json'), { force: true });   // a leftover ready file must never open a review
      checkPass(project, gateDir, log);
      const ready = (() => { try { return JSON.parse(fs.readFileSync(path.join(gateDir, 'ready.json'), 'utf8')); } catch { return null; } })();
      if (!ready || !ready.id) { log('nothing new to prepare'); store.write({ ...state, phase: 'idle', lastCheck: new Date().toISOString() }); return; }
      const serverPid = serve(gateDir, ap.review_port || 7851, ap.listen || '127.0.0.1');
      store.write({ phase: 'review', lastCheck: new Date().toISOString(), gateDir, id: ready.id, source: ready.source || null, readyAt: new Date().toISOString(), serverPid });
      await notify({ title: `Episode ready to review`, body: `${ready.title || ready.id}. Approve it on the review page and it is staged for its release day.`, url, kind: 'review' });
    }
  } catch (e) {
    log(`FAILED: ${e.message}`);
    store.write({ ...store.read(state), lastError: e.message, lastCheck: new Date().toISOString() });
    await notify({ title: 'Podcast autopilot stopped', body: e.message.slice(0, 300), kind: 'failed' });
    process.exitCode = 1;
  } finally { release(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const cmd = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1] === '--client'));
  if (wantsHelp(argv) || !cmd) { console.log(USAGE); process.exit(0); }
  try {
    const project = await loadProject(clientSlug(argv));
    if (cmd === 'tick') await tick(project, argv);
    else if (cmd === 'status') console.log(JSON.stringify({ enabled: moduleOn(project, 'podcast_autopilot', 'podcast.autopilot.enabled'), ...jsonStore('podcast-autopilot', { slug: project.slug }).read({ phase: 'idle' }) }, null, 2));
    else { console.error(USAGE); process.exit(1); }
  } catch (e) { console.error(`[podcast autopilot] ${e.message}`); process.exit(1); }
}
