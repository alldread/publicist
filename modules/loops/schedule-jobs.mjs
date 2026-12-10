#!/usr/bin/env node
/**
 * schedule-jobs.mjs: the timed jobs a brand turns on, installed as launchd jobs on a Mac or printed as crontab
 * lines on Linux. One place lists every job, its command, when it runs and the brand setting that turns it on.
 *
 *   schedule-jobs.mjs list      --client <slug> [--json]   every job: wanted by the brand? installed?
 *   schedule-jobs.mjs print     --client <slug>            what install would write (plists or crontab lines); changes nothing
 *   schedule-jobs.mjs install   --client <slug>            Mac: write and load a launchd job for each wanted job, remove
 *                                                          the ones no longer wanted. Linux: print the crontab lines to add.
 *   schedule-jobs.mjs uninstall --client <slug>            remove every job of this brand
 *
 * Labels: com.socialmachine.<slug>.<job>. Logs: <cache>/<slug>/logs/<job>.log.
 * A job is wanted when its brand setting is on (the table below). The brand can force one on or off with a
 * `jobs:` block, for example  jobs: { podcast-latest: true, replies: false }.
 * Times are in the brand's zone (posting.timezone) and are turned into this computer's clock when installed.
 * If the two zones change clocks on different days, install again after the change.
 * Every job only does what its own switch and the review page allow: installing a job never approves anything.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadProject, projectGet, clientSlug, cacheDir, ENV_PATH, PLUGIN_ROOT, wantsHelp } from '../../lib/env.mjs';
import { makeClock, defaultZone } from '../../lib/clock.mjs';

const USAGE = 'usage: schedule-jobs.mjs list|print|install|uninstall --client <slug> [--json]';
const on = (p, key) => Boolean(projectGet(p, key));

/**
 * The jobs. cmd: the script (relative to the plugin) and its arguments (--client is added).
 * when: { every: minutes } or { at: ['HH:MM', ...], setting?: a brand key that overrides at } in the brand's zone. wanted(project): the default switch.
 */
export const JOBS = [
  { job: 'auto', what: 'starting the next week by itself', cmd: ['scripts/week-auto.mjs', 'tick'], when: { every: 15 }, wanted: p => on(p, 'auto.enabled') },
  { job: 'trials', what: 'booking trial reels as they come due and reading their numbers back', cmd: ['modules/loops/trial-ladder.mjs', 'tick'], when: { at: ['07:30', '15:30'] }, wanted: p => on(p, 'trials.enabled') },
  { job: 'formats', what: 'the format test', cmd: ['modules/loops/format-lab.mjs', 'tick'], when: { at: ['06:45', '14:00'] }, wanted: p => on(p, 'loops.formats.enabled') },
  { job: 'cliploop', what: 'the TikTok retention clip loop', cmd: ['modules/loops/clip-loop.mjs', 'tick'], when: { at: ['06:15', '13:00'], setting: 'loops.clip_loop.run_times' }, wanted: p => on(p, 'loops.clip_loop.enabled') },
  { job: 'tiktok-read', what: 'an extra nightly read of TikTok numbers (the clip loop tick reads them too)', cmd: ['modules/loops/tiktok-metrics.mjs', 'all'], when: { at: ['05:30'] }, wanted: () => false },
  { job: 'replies', what: 'sending approved comment replies at a human pace', cmd: ['modules/loops/replies.mjs', 'tick'], when: { every: 2 }, wanted: p => projectGet(p, 'replies') != null },
  { job: 'yt-swap', what: 'the launch hour title and thumbnail change', cmd: ['modules/publish/youtube.mjs', 'swap'], when: { every: 10 }, wanted: p => projectGet(p, 'publish.youtube.launch_swap_minutes') != null },
  { job: 'reminders', what: 'reminders for posts finished by hand', cmd: ['modules/publish/reminders.mjs'], when: { every: 5 }, wanted: p => on(p, 'publish.reminders.enabled') },
  { job: 'watch', what: 'the daily check for dropped balls', cmd: ['modules/publish/watch.mjs'], when: { at: ['08:30'] }, wanted: p => on(p, 'publish.watch.enabled') },
  { job: 'phone', what: 'posting drafts from the spare iPhone', cmd: ['modules/publish/phone/phone.mjs', 'run'], when: { at: ['09:00', '09:30', '10:30', '13:00'] }, wanted: p => on(p, 'publish.phone.enabled'), macOnly: true },
  { job: 'intake', what: 'picking up new recordings', cmd: ['modules/publish/intake.mjs', 'run'], when: { every: 15 }, wanted: p => on(p, 'intake.enabled') },
  { job: 'podcast-release', what: 'releasing approved podcast episodes on their day', cmd: ['modules/publish/podcast/release.mjs', 'run'], when: { every: 30 }, wanted: p => Boolean(projectGet(p, 'podcast.show')) },
  { job: 'podcast-autopilot', what: 'preparing new podcast episodes for review', cmd: ['modules/publish/podcast/autopilot.mjs', 'tick'], when: { at: ['10:00'] }, wanted: p => on(p, 'podcast.autopilot.enabled') },
  { job: 'podcast-latest', what: 'the newest episode pointer', cmd: ['modules/publish/podcast/latest.mjs', 'run'], when: { every: 360 }, wanted: () => false },
];

export const labelOf = (slug, job) => `com.socialmachine.${slug}.${job}`;

/** Is the job wanted for this brand? The `jobs:` block wins over the default switch. */
export function isWanted(project, j) {
  const forced = (projectGet(project, 'jobs', {}) || {})[j.job];
  if (typeof forced === 'boolean') return forced;
  return Boolean(j.wanted(project));
}

/** Brand zone "HH:MM" -> this computer's {Hour, Minute} today. */
export function localTimes(at, tz, localTz = Intl.DateTimeFormat().resolvedOptions().timeZone, now = new Date()) {
  const brand = makeClock(tz), here = makeClock(localTz);
  const day = brand.ymd(now);
  return at.map(hm => { const [h, m] = hm.split(':').map(Number); const p = here.parts(brand.clockMs(day, h, m)); return { Hour: p.h, Minute: p.mi }; });
}

const x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One launchd job. */
export function plist({ label, args, when, times, logFile, envPath, pathEnv }) {
  const sched = when.every
    ? `  <key>StartInterval</key><integer>${when.every * 60}</integer>`
    : `  <key>StartCalendarInterval</key>\n  <array>\n${times.map(t => `    <dict><key>Hour</key><integer>${t.Hour}</integer><key>Minute</key><integer>${t.Minute}</integer></dict>`).join('\n')}\n  </array>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${x(label)}</string>
  <key>ProgramArguments</key>
  <array>
${args.map(a => `    <string>${x(a)}</string>`).join('\n')}
  </array>
${sched}
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>${x(logFile)}</string>
  <key>StandardErrorPath</key><string>${x(logFile)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${x(pathEnv)}</string>
    <key>SOCIAL_MACHINE_ENV</key><string>${x(envPath)}</string>
  </dict>
</dict>
</plist>
`;
}

/** One crontab line. Times already in this computer's clock. */
export function cronLine({ args, when, times, logFile }) {
  const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const cmd = `${args.map(q).join(' ')} >> ${q(logFile)} 2>&1`;
  if (when.every) {
    const n = when.every;
    if (n < 60) return `*/${n} * * * * ${cmd}`;
    return `0 */${Math.round(n / 60)} * * * ${cmd}`;
  }
  const byMinute = new Map();
  for (const t of times) byMinute.set(t.Minute, [...(byMinute.get(t.Minute) || []), t.Hour]);
  return [...byMinute].map(([m, hs]) => `${m} ${hs.join(',')} * * * ${cmd}`).join('\n');
}

/** Everything install would do, worked out without touching the disk. */
export function buildJobs(project, { platform = process.platform, node = process.execPath, localTz } = {}) {
  const tz = defaultZone(project);
  const logs = path.join(cacheDir(project.slug), 'logs');
  const pathEnv = [...new Set([path.dirname(node), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'])].join(':');
  return JOBS.map(j => {
    const label = labelOf(project.slug, j.job);
    const args = [node, path.join(PLUGIN_ROOT, j.cmd[0]), ...j.cmd.slice(1), '--client', project.slug];
    const at = j.when.setting ? (projectGet(project, j.when.setting) || j.when.at) : j.when.at;
    const times = at ? localTimes(at, tz, localTz) : null;
    const logFile = path.join(logs, `${j.job}.log`);
    const wanted = isWanted(project, j) && !(j.macOnly && platform !== 'darwin');
    return { ...j, label, args, times, logFile, wanted, plist: plist({ label, args, when: j.when, times, logFile, envPath: ENV_PATH, pathEnv }), cron: cronLine({ args, when: j.when, times, logFile }) };
  });
}

const agentsDir = () => path.join(os.homedir(), 'Library', 'LaunchAgents');
const loadedLabels = () => (process.platform === 'darwin' ? spawnSync('/bin/launchctl', ['list'], { encoding: 'utf8' }).stdout || '' : spawnSync('crontab', ['-l'], { encoding: 'utf8' }).stdout || '');

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return; }
  const cmd = argv[0];
  const project = await loadProject(clientSlug(argv));
  const jobs = buildJobs(project);
  if (cmd === 'list') {
    const loaded = loadedLabels();
    const rows = jobs.map(j => ({ job: j.job, label: j.label, what: j.what, wanted: j.wanted, loaded: process.platform === 'darwin' ? loaded.includes(j.label) : loaded.includes(j.args[1]) && loaded.includes(`--client' '${project.slug}`) || loaded.includes(`${j.args[1]}' '${j.cmd.slice(1).join("' '")}`) }));
    if (argv.includes('--json')) { console.log(JSON.stringify(rows)); return; }
    for (const r of rows) console.log(`${(r.wanted ? 'on ' : 'off').padEnd(4)} ${(r.loaded ? 'installed' : '-').padEnd(10)} ${r.job.padEnd(18)} ${r.what}`);
    return;
  }
  if (cmd === 'print') {
    for (const j of jobs.filter(j => j.wanted)) {
      if (process.platform === 'darwin') console.log(`# ${path.join(agentsDir(), `${j.label}.plist`)}\n${j.plist}`);
      else console.log(`# ${j.label}: ${j.what}\n${j.cron}`);
    }
    if (!jobs.some(j => j.wanted)) console.log(`no jobs are turned on for ${project.slug}`);
    return;
  }
  if (cmd === 'install' || cmd === 'uninstall') {
    if (process.platform !== 'darwin') {
      if (cmd === 'install') { console.log('# Add these lines with: crontab -e'); for (const j of jobs.filter(j => j.wanted)) console.log(`# ${j.label}: ${j.what}\n${j.cron}`); }
      else console.log(`# Remove every line that ends with --client ${project.slug} from: crontab -e`);
      return;
    }
    const uid = process.getuid();
    for (const j of jobs) {
      const file = path.join(agentsDir(), `${j.label}.plist`);
      spawnSync('/bin/launchctl', ['bootout', `gui/${uid}/${j.label}`]);
      if (cmd === 'uninstall' || !j.wanted) { if (fs.existsSync(file)) { fs.rmSync(file); console.log(`removed ${j.label}`); } continue; }
      fs.mkdirSync(path.dirname(file), { recursive: true }); fs.mkdirSync(path.dirname(j.logFile), { recursive: true });
      fs.writeFileSync(file, j.plist);
      const r = spawnSync('/bin/launchctl', ['bootstrap', `gui/${uid}`, file], { encoding: 'utf8' });
      console.log(r.status === 0 ? `installed ${j.label}: ${j.what}` : `could not load ${j.label}: ${(r.stderr || '').trim()}`);
    }
    return;
  }
  console.error(USAGE); process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(`[schedule-jobs] ${e.message}`); process.exit(1); });
}
