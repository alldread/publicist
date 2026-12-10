#!/usr/bin/env node
/**
 * week-auto.mjs: starts a client's next week by itself when their schedule is running out.
 * Off unless the project says `modules.auto: true` AND the job is installed (`install` below).
 *
 * The loop, one small step per tick (the installed job runs a tick every 15 minutes):
 *   idle     the last scheduled post is `auto.start_days` away or closer -> start the run
 *            (straight through, no first gate), with Claude Code running by itself
 *   making   the run built its second gate folder -> serve the review page and notify the owner
 *   review   the owner submits the page -> schedule what they approved, after the posts already
 *            scheduled (one reminder when a day is left and they have not decided)
 *   posting  done -> notify; posts they asked to change are listed for a session to fix
 * Nothing is ever scheduled that was not approved on the review page.
 *
 *   week-auto.mjs status    --client <slug>             where the loop is and when it will next act
 *   week-auto.mjs tick      --client <slug> [--dry-run] take the next step if one is due
 *   week-auto.mjs start     --client <slug>             start a run now
 *   week-auto.mjs reset     --client <slug>             back to idle (after a run was handled by hand)
 *   week-auto.mjs install   --client <slug> [--print]   install the 15 minute job (macOS; prints a cron line elsewhere)
 *   week-auto.mjs uninstall --client <slug>             remove it
 *
 * The heavy work is the /publicist command run without a person (`claude --print`), in the mode
 * its "Auto mode" section describes. Notifications: a macOS notification by default; set
 * PUBLICIST_NOTIFY_CMD in the env file to a command of your own (it gets CW_TITLE, CW_BODY and
 * CW_URL in its environment) to send them to a phone.
 * State: <cache>/<slug>/auto/state.json. Log: <cache>/<slug>/auto/auto.log. Tests: tests/week-push.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getKey, loadProject, projectGet, projectKey, moduleOn, cacheDir, PLUGIN_ROOT, ENV_PATH, wantsHelp } from '../lib/env.mjs';
import { todayIn, addDays } from './schedule.mjs';
import { verifyStamp } from '../modules/publish/approval.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const USAGE = 'usage: week-auto.mjs <status|tick|start|reset|install|uninstall> --client <slug> [--dry-run] [--print]';
export const REMIND_DAYS = 1;      // one reminder when this many days are left and there is no decision
export const RUN_STALE_H = 14;     // a run with no result after this long is treated as failed
const CAL_EVERY_H = 20;            // the calendar is read once a day, not every tick
const BASE_TOOLS = ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Agent', 'Task', 'Skill'];

// ---- pure core (tested) -----------------------------------------------------------------------------------

const dayNum = ymd => Math.round(Date.parse(`${ymd}T12:00:00Z`) / 86400000);
/** Whole days from today until the last scheduled day (0 = it posts today, negative or -1 = already out). */
export const daysLeft = (lastDay, today) => (lastDay ? dayNum(lastDay) - dayNum(today) : -1);

/**
 * What to do now. `s` is the saved state; `f` are the facts read this tick:
 *   { lastDay, today, startDays, gateReady, selections, stamped, runAlive, runExit }
 * Returns { do, why }; do is one of wait, start, serve, fail, post, remind, finish.
 */
export function nextStep(s, f, now = Date.now()) {
  const left = daysLeft(f.lastDay, f.today);
  const ageH = s.startedAt ? (now - Date.parse(s.startedAt)) / 3600000 : 0;
  switch (s.phase || 'idle') {
    case 'idle':
      if (left <= f.startDays) return { do: 'start', why: f.lastDay ? `the last scheduled post is ${f.lastDay}, ${left} day(s) away` : 'nothing is scheduled' };
      return { do: 'wait', why: `content runs to ${f.lastDay}; the next run starts on ${addDays(f.lastDay, -f.startDays)}` };
    case 'making':
      if (f.gateReady) return { do: 'serve', why: 'the review folder is built' };
      if (f.runExit !== null && f.runExit !== undefined) return { do: 'fail', why: `the run ended (exit ${f.runExit}) without a review folder` };
      if (!f.runAlive && ageH > 0.25) return { do: 'fail', why: 'the run is not running and left no review folder' };
      if (ageH > RUN_STALE_H) return { do: 'fail', why: `the run has been going ${Math.round(ageH)} hours` };
      return { do: 'wait', why: `the run is working (${ageH.toFixed(1)} h)` };
    case 'review':
      if (f.selections && f.stamped) return { do: 'post', why: 'the review page was submitted' };
      if (f.selections && !f.stamped) return { do: 'wait', why: 'a selections file is there but it was not submitted from the review page; it is ignored' };
      if (left <= REMIND_DAYS && !s.remindedAt) return { do: 'remind', why: `${Math.max(left, 0)} day(s) of content left and no decision yet` };
      return { do: 'wait', why: 'waiting on the review' };
    case 'posting':
      if (f.runAlive) return { do: 'wait', why: 'scheduling what was approved' };
      if (f.runExit === 0) return { do: 'finish', why: 'everything approved is scheduled' };
      if (f.runExit !== null && f.runExit !== undefined) return { do: 'fail', why: `scheduling ended with exit ${f.runExit}` };
      if (ageH > RUN_STALE_H) return { do: 'fail', why: 'scheduling never finished' };
      return { do: 'wait', why: 'scheduling what was approved' };
    case 'stuck':
      return { do: 'wait', why: `stuck: ${s.stuckWhy}. Fix it, then run "week-auto.mjs reset"` };
    default:
      return { do: 'wait', why: `unknown phase ${s.phase}` };
  }
}

export const niceDay = ymd => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

/** The words of the notification that carries the review link. No long dashes (house rule). */
export function reviewWords({ name, count, lastDay, left }) {
  return {
    title: `${name}: the next posts are ready to review`,
    body: `${count} new post${count === 1 ? '' : 's'} made. ${lastDay ? `The current schedule runs out ${niceDay(lastDay)}, ${Math.max(left, 0)} day${left === 1 ? '' : 's'} from now.` : 'Nothing else is scheduled.'} Approve, fix or reject each one; nothing goes out until you do.`,
  };
}

/** The prompt for a run with nobody at the keyboard: the command itself plus the mode it must follow. */
export function headlessPrompt(commandText, { slug, mode, runDate, gateDir }) {
  const body = commandText.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/\$ARGUMENTS/g, `${slug} straight`).replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, PLUGIN_ROOT);
  return `${body}\n\n---\nRUN MODE: auto ${mode}\nClient: ${slug}\nRun date: ${runDate}\nReview folder: ${gateDir}\nPlugin folder: ${PLUGIN_ROOT}\nNo one is at the keyboard. Follow the "Auto mode" section above for this mode exactly. Never ask a question, never open a browser, never start review-server.mjs, never wait on a page.\n`;
}

/** The launchd job for one client (macOS). */
export function launchdPlist({ label, node, script, slug, logFile, envPath, minutes = 15 }) {
  const x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${x(label)}</string>
  <key>ProgramArguments</key><array><string>${x(node)}</string><string>${x(script)}</string><string>tick</string><string>--client</string><string>${x(slug)}</string></array>
  <key>StartInterval</key><integer>${minutes * 60}</integer>
  <key>RunAtLoad</key><false/>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>${x(`${path.dirname(node)}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${path.join(os.homedir(), '.local', 'bin')}`)}</string>
    <key>PUBLICIST_ENV</key><string>${x(envPath)}</string>
  </dict>
  <key>StandardOutPath</key><string>${x(logFile)}</string>
  <key>StandardErrorPath</key><string>${x(logFile)}</string>
</dict></plist>
`;
}

// ---- disk, processes, the page ----------------------------------------------------------------------------

const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 1)); };
const sh = (cmd, a, o = {}) => { const r = spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 26, ...o }); return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }; };
const pidAlive = pid => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };

function claudeBin() {
  const named = getKey('CLAUDE_BIN'); if (named) return named;
  for (const p of [path.join(os.homedir(), '.local', 'bin', 'claude'), path.join(os.homedir(), '.claude', 'local', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude']) if (fs.existsSync(p)) return p;
  return 'claude';
}

function notify(title, body, url, log) {
  log(`notify: ${title} | ${body}${url ? ` | ${url}` : ''}`);
  const own = getKey('PUBLICIST_NOTIFY_CMD');
  if (own) { const r = sh('/bin/sh', ['-c', own], { env: { ...process.env, CW_TITLE: title, CW_BODY: body, CW_URL: url || '' } }); if (r.code !== 0) log(`the notify command failed: ${(r.err || r.out).slice(0, 160)}`); return; }
  if (process.platform === 'darwin') sh('/usr/bin/osascript', ['-e', `display notification ${JSON.stringify(`${body}${url ? ` ${url}` : ''}`)} with title ${JSON.stringify(title)}`]);
}

async function ctx() {
  const project = await loadProject();
  const slug = project.slug;
  const a = projectGet(project, 'auto', {}) || {};
  const dir = path.join(cacheDir(slug), 'auto');
  const tz = projectGet(project, 'posting.timezone');
  if (!tz) throw new Error(`project "${slug}" has no posting.timezone`);
  const port = Number(a.port || 7850);
  return { project, slug, dir, tz, port, enabled: moduleOn(project, 'auto', 'auto.enabled'), startDays: Number(a.start_days ?? 4), model: String(a.model || 'opus'), listen: String(a.listen || '127.0.0.1'),
    reviewUrl: String(a.review_url || `http://localhost:${port}/`), extraTools: Array.isArray(a.extra_tools) ? a.extra_tools.map(String) : [],
    STATE: path.join(dir, 'state.json'), LOG: path.join(dir, 'auto.log'), name: project.data.name || slug,
    gateDir: runDate => path.join(cacheDir(slug), 'gates', `${runDate}-gate2`) };
}

/** The last day the main channel has a post scheduled, read from Buffer. null when Buffer cannot be read, 'none' when empty. */
async function bufferLastDay(C) {
  try {
    const { bufferQueue, trialIds } = await import('./week-push.mjs');
    const channels = projectGet(C.project, 'channels', {}); const main = channels.instagram ? 'instagram' : Object.keys(channels)[0];
    const trials = trialIds(C.slug);
    const items = bufferQueue(projectKey(C.project, `channels.${main}.buffer_channel_env`), Date.now(), Date.now() + 120 * 86400e3).filter(i => !trials.has(i.id));
    return items.length ? items.map(i => todayIn(C.tz, new Date(i.dueAt))).sort().at(-1) : 'none';
  } catch { return null; }
}
async function cachedLastDay(C, s, dry) {
  const fresh = s.calCheckedAt && Date.now() - Date.parse(s.calCheckedAt) < CAL_EVERY_H * 3600000;
  if (fresh && 'calLastDay' in s) return s.calLastDay;
  const got = await bufferLastDay(C);
  if (got === null) return 'calLastDay' in s ? s.calLastDay : undefined;      // Buffer unreadable: keep what we knew, never start a run on a guess
  s.calLastDay = got === 'none' ? null : got; s.calCheckedAt = new Date().toISOString();
  if (!dry) writeJson(C.STATE, s);
  return s.calLastDay;
}

function startRun(C, mode, s) {
  fs.rmSync(path.join(C.dir, `run-${mode}.json`), { force: true });
  const child = spawn(process.execPath, [path.join(SELF, 'week-auto.mjs'), 'run', mode, s.runDate, '--client', C.slug], { detached: true, stdio: 'ignore', env: process.env });
  child.unref();
  return child.pid;
}

/** One step run by Claude Code with nobody watching. Started by a tick; writes its exit code for the next tick. */
function runHeadless(C, mode, runDate) {
  const lock = path.join(C.dir, 'run.lock');
  fs.mkdirSync(C.dir, { recursive: true });
  try { fs.mkdirSync(lock); } catch { fs.appendFileSync(C.LOG, `[week-auto] ${mode}: another step is running\n`); return 0; }
  let code = 1;
  try {
    const prompt = headlessPrompt(fs.readFileSync(path.join(PLUGIN_ROOT, 'commands', 'publicist.md'), 'utf8'), { slug: C.slug, mode, runDate, gateDir: C.gateDir(runDate) });
    fs.appendFileSync(C.LOG, `[week-auto] ${mode} start ${new Date().toISOString()} run ${runDate}\n`);
    const out = fs.openSync(C.LOG, 'a');
    const r = spawnSync(claudeBin(), ['--print', '--model', C.model, '--allowedTools', [...BASE_TOOLS, ...C.extraTools].join(',')], { input: prompt, stdio: ['pipe', out, out], cwd: C.project.dir, maxBuffer: 1 << 28 });
    fs.closeSync(out);
    code = r.error ? 127 : (r.status ?? 1);
    if (r.error) fs.appendFileSync(C.LOG, `[week-auto] could not start Claude Code: ${r.error.message}\n`);
  } finally {
    writeJson(path.join(C.dir, `run-${mode}.json`), { mode, exit: code, at: new Date().toISOString() });
    fs.appendFileSync(C.LOG, `[week-auto] ${mode} done (exit ${code}) ${new Date().toISOString()}\n`);
    try { fs.rmdirSync(lock); } catch {}
  }
  return code;
}

function serve(C, gateDir, s) {
  if (pidAlive(s.serverPid)) { try { process.kill(s.serverPid); } catch {} }
  const child = spawn(process.execPath, [path.join(SELF, 'review-server.mjs'), gateDir, '--port', String(C.port), '--host', C.listen], { detached: true, stdio: 'ignore' });
  child.unref();
  for (let i = 0; i < 20; i++) { if (sh('/usr/bin/curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '3', `http://127.0.0.1:${C.port}/data.json`]).out === '200') return child.pid; spawnSync('/bin/sleep', ['0.5']); }
  throw new Error(`the review server is not answering on port ${C.port}`);
}

async function tick(C, dry) {
  const log = (...a) => { const line = `[week-auto] ${a.join(' ')}`; console.log(line); if (!dry) { fs.mkdirSync(C.dir, { recursive: true }); fs.appendFileSync(C.LOG, `${new Date().toISOString()} ${line}\n`); } };
  if (!C.enabled) { console.log(`[week-auto] off for ${C.slug} (set modules.auto: true in brand.yaml)`); return; }
  const s = readJson(C.STATE, { phase: 'idle' });
  const gateDir = s.runDate ? C.gateDir(s.runDate) : null;
  const runFile = s.mode ? readJson(path.join(C.dir, `run-${s.mode}.json`)) : null;
  const sel = gateDir ? readJson(path.join(gateDir, 'selections.json')) : null;
  const lastDay = await cachedLastDay(C, s, dry);
  if (lastDay === undefined && (s.phase || 'idle') === 'idle') { log('idle -> wait: Buffer could not be read, so the calendar is unknown; no run is started on a guess'); return; }
  const facts = { lastDay: lastDay || null, today: todayIn(C.tz), startDays: C.startDays,
    gateReady: Boolean(gateDir && fs.existsSync(path.join(gateDir, 'ready.json')) && fs.existsSync(path.join(gateDir, 'data.json'))),
    selections: Boolean(sel), stamped: Boolean(sel && verifyStamp(gateDir, { sel }).ok), runAlive: pidAlive(s.pid), runExit: runFile ? runFile.exit : null };
  const step = nextStep(s, facts);
  log(`${s.phase || 'idle'} -> ${step.do}: ${step.why}`);
  // once a day: the trial reels that have come due (their own switch decides whether anything is booked)
  if (!dry && moduleOn(C.project, 'trials', 'trials.enabled') && (!s.trialTickAt || Date.now() - Date.parse(s.trialTickAt) > 20 * 3600000)) {
    const t = sh(process.execPath, [path.join(SELF, '..', 'modules', 'loops', 'trial-ladder.mjs'), 'tick', '--client', C.slug]); log(`trial reels: ${(t.out || t.err).split('\n').pop()}`);
    s.trialTickAt = new Date().toISOString(); writeJson(C.STATE, s);
  }
  if (dry || step.do === 'wait') return;
  const now = new Date().toISOString();
  const left = daysLeft(facts.lastDay, facts.today);

  if (step.do === 'start') {
    const next = { phase: 'making', mode: 'produce', runDate: todayIn(C.tz), startedAt: now, startedBecause: step.why, calLastDay: s.calLastDay, calCheckedAt: s.calCheckedAt, trialTickAt: s.trialTickAt };
    fs.rmSync(path.join(C.gateDir(next.runDate), 'ready.json'), { force: true });
    next.pid = startRun(C, 'produce', next); writeJson(C.STATE, next);
  } else if (step.do === 'serve') {
    const count = (readJson(path.join(gateDir, 'data.json'), {}).creatives || []).length;
    const serverPid = serve(C, gateDir, s);
    const w = reviewWords({ name: C.name, count, lastDay: facts.lastDay, left });
    notify(w.title, w.body, C.reviewUrl, log);
    writeJson(C.STATE, { ...s, phase: 'review', mode: null, pid: null, serverPid, pushedAt: now, remindedAt: null, count });
  } else if (step.do === 'remind') {
    notify(`${C.name}: the posts still need your review`, `${s.count} posts are waiting and the schedule runs out ${left <= 0 ? 'today' : 'tomorrow'}. Nothing new goes out until you decide.`, C.reviewUrl, log);
    writeJson(C.STATE, { ...s, remindedAt: now });
  } else if (step.do === 'post') {
    if (pidAlive(s.serverPid)) { try { process.kill(s.serverPid); } catch {} }
    const next = { ...s, phase: 'posting', mode: 'post', startedAt: now, serverPid: null, tries: 0 };
    next.pid = startRun(C, 'post', next); writeJson(C.STATE, next);
  } else if (step.do === 'finish') {
    const after = await bufferLastDay(C); const fixes = (sel?.fixes || []).length;
    notify(`${C.name}: the approved posts are scheduled`, `They are on the calendar${after && after !== 'none' ? ` through ${niceDay(after)}` : ''}.${fixes ? ` ${fixes} post${fixes === 1 ? '' : 's'} you asked to change are waiting: open Claude Code and say "fix the held posts for ${C.slug}".` : ''} The next batch starts by itself ${C.startDays} days before that runs out.`, null, log);
    writeJson(C.STATE, { phase: 'idle', lastRun: s.runDate, finishedAt: now, trialTickAt: s.trialTickAt });   // no cached calendar: the next tick reads the new one
  } else if (step.do === 'fail') {
    const tries = (s.tries || 0) + 1;
    if (tries <= 1 && s.mode) { const next = { ...s, tries, startedAt: now }; next.pid = startRun(C, s.mode, next); writeJson(C.STATE, next); log(`retrying ${s.mode} once (${step.why})`); }
    else {
      notify(`${C.name}: the next week did not finish`, `${step.why}. Step: ${s.mode || s.phase}. Nothing was scheduled. Open Claude Code and say "finish the content week run for ${C.slug}". Log: ${C.LOG}`, null, log);
      writeJson(C.STATE, { ...s, phase: 'stuck', stuckAt: now, stuckWhy: step.why });
    }
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); process.exit(0); }
  const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1] === '--client'));
  const cmd = pos[0]; const dry = argv.includes('--dry-run');
  if (!['status', 'tick', 'start', 'reset', 'install', 'uninstall', 'run'].includes(cmd)) { console.error(USAGE); process.exit(1); }
  const C = await ctx();
  if (cmd === 'run') process.exit(runHeadless(C, pos[1], pos[2]));
  if (cmd === 'tick') return tick(C, dry);
  if (cmd === 'status') {
    const s = readJson(C.STATE, { phase: 'idle' });
    const got = await bufferLastDay(C); const lastDay = got === null ? (s.calLastDay ?? null) : got === 'none' ? null : got;
    const left = daysLeft(lastDay, todayIn(C.tz));
    console.log(`${C.name}: auto start is ${C.enabled ? 'ON' : 'OFF (modules.auto in brand.yaml)'}`);
    console.log(`phase: ${s.phase || 'idle'}${s.runDate ? ` (run ${s.runDate})` : ''}`);
    console.log(`last scheduled post: ${lastDay || 'none'}${lastDay ? ` (${left} day(s) left)` : ''}${got === null ? ', Buffer could not be read' : ', read from Buffer'}`);
    if ((s.phase || 'idle') === 'idle' && lastDay) console.log(left <= C.startDays ? 'the next tick starts a run' : `the next run starts ${addDays(lastDay, -C.startDays)}`);
    if (s.phase === 'review') console.log(`review link: ${C.reviewUrl}`);
    if (s.phase === 'stuck') console.log(`stuck: ${s.stuckWhy}. Fix it, then run "week-auto.mjs reset --client ${C.slug}".`);
    return;
  }
  if (cmd === 'start') {
    const s = readJson(C.STATE, { phase: 'idle' }); if ((s.phase || 'idle') !== 'idle') throw new Error(`a run is already ${s.phase}`);
    const next = { phase: 'making', mode: 'produce', runDate: todayIn(C.tz), startedAt: new Date().toISOString(), startedBecause: 'started by hand' };
    fs.rmSync(path.join(C.gateDir(next.runDate), 'ready.json'), { force: true });
    next.pid = startRun(C, 'produce', next); writeJson(C.STATE, next); console.log(`[week-auto] run started for ${C.slug}; log: ${C.LOG}`); return;
  }
  if (cmd === 'reset') { const s = readJson(C.STATE, {}); if (pidAlive(s.serverPid)) { try { process.kill(s.serverPid); } catch {} } writeJson(C.STATE, { phase: 'idle', resetAt: new Date().toISOString() }); console.log('[week-auto] back to idle'); return; }

  const label = `com.publicist.${C.slug}.auto`;   // the same label modules/loops/schedule-jobs.mjs uses for this job
  const plistPath = path.join(os.homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
  if (cmd === 'install') {
    const plist = launchdPlist({ label, node: process.execPath, script: path.join(SELF, 'week-auto.mjs'), slug: C.slug, logFile: C.LOG, envPath: ENV_PATH });
    if (argv.includes('--print')) { console.log(plist); return; }
    if (process.platform !== 'darwin') { console.log(`This machine is not a Mac. Add this line to cron (crontab -e) to run a tick every 15 minutes:\n*/15 * * * * PUBLICIST_ENV="${ENV_PATH}" "${process.execPath}" "${path.join(SELF, 'week-auto.mjs')}" tick --client ${C.slug} >> "${C.LOG}" 2>&1`); return; }
    if (!C.enabled) throw new Error(`modules.auto is not true in ${C.slug}'s brand.yaml. Turn it on there first, so installing the job is a second, deliberate step`);
    fs.mkdirSync(C.dir, { recursive: true }); fs.mkdirSync(path.dirname(plistPath), { recursive: true }); fs.writeFileSync(plistPath, plist);
    const uid = process.getuid();
    sh('/bin/launchctl', ['bootout', `gui/${uid}/${label}`]);
    const r = sh('/bin/launchctl', ['bootstrap', `gui/${uid}`, plistPath]);
    if (r.code !== 0) throw new Error(`could not load the job: ${r.err || r.out}`);
    console.log(`[week-auto] installed ${label}: a tick every 15 minutes. Remove it with "week-auto.mjs uninstall --client ${C.slug}".`); return;
  }
  if (cmd === 'uninstall') {
    if (process.platform === 'darwin') { sh('/bin/launchctl', ['bootout', `gui/${process.getuid()}/${label}`]); fs.rmSync(plistPath, { force: true }); console.log(`[week-auto] removed ${label}`); }
    else console.log('Remove the week-auto.mjs line from cron (crontab -e).');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => { console.error(`[week-auto] ${e.message}`); process.exit(1); });
