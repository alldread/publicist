#!/usr/bin/env node
/**
 * run-headless.mjs: run one of the plugin's commands with nobody at the keyboard, for a
 * scheduler you set up yourself (cron, launchd, Task Scheduler). Nothing installs a schedule
 * for you.
 *
 *   node run-headless.mjs <command> --client <slug> [--every-hours N] [--force] [--tools "<list>"] [--dry-run]
 *
 * What it does, in order:
 *   1. Due check: skips quietly when the last success was less than --every-hours ago
 *      (each command has a default below; --force runs anyway).
 *   2. A lock, so two runs of the same command for the same brand never overlap.
 *   3. Pipes commands/<command>.md to Claude Code in print mode, with the model named
 *      (SOCIAL_MACHINE_MODEL, default opus) and only the tools that command needs. The tool
 *      list is also the spending fence: a paid tool that is not on it cannot be called.
 *   4. A watchdog stops a run that hangs past its time limit and counts it as a failure.
 *   5. On failure it marks the board as failed (the page shows it) and sends a notification
 *      through lib/notify.mjs. On success it records the time for the next due check.
 *
 * --dry-run prints exactly what it would run and changes nothing.
 * Logs: <cache>/<slug>/logs/<command>.log (appended).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PLUGIN_ROOT, cacheDir, getKey, wantsHelp, projectDir } from '../../lib/env.mjs';
import { notify } from '../../lib/notify.mjs';
import { arg, has, positionals, acquireLock, readJson, writeJsonAtomic } from './lib/state.mjs';

const BASE_TOOLS = ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep'];
const WEB = ['WebFetch', 'WebSearch'];
const VIDIQ_READ = ['mcp__vidiq__vidiq_balance', 'mcp__vidiq__vidiq_instagram_tiktok_outlier_search', 'mcp__vidiq__vidiq_watch_shortform_content', 'mcp__vidiq__vidiq_outliers', 'mcp__vidiq__vidiq_trend_categories'];

export const PRESETS = {
  radar: { everyHours: 20, limitHours: 2, tools: [...BASE_TOOLS, ...WEB, ...VIDIQ_READ], failed: ['modules/research/radar-state.mjs', 'mark-failed'] },
  podradar: { everyHours: 20, limitHours: 2, tools: [...BASE_TOOLS, ...WEB, 'mcp__vidiq__vidiq_balance', 'mcp__vidiq__vidiq_outliers', 'mcp__vidiq__vidiq_comment_insights', 'mcp__vidiq__vidiq_job_poll'], failed: ['modules/research/podradar-state.mjs', 'mark-failed'] },
  research: { everyHours: 144, limitHours: 3, tools: [...BASE_TOOLS, ...WEB, ...VIDIQ_READ, 'mcp__vidiq__vidiq_channel_videos', 'mcp__vidiq__vidiq_video_transcript'], failed: null },
  ideas: { everyHours: 144, limitHours: 3, tools: BASE_TOOLS, failed: ['modules/ideas/ideas-state.mjs', 'mark-failed'] },
  scripts: { everyHours: 0, limitHours: 3, tools: BASE_TOOLS, failed: null },
};

/** the command text with its placeholders filled for an unattended run */
export function promptFor(command, slug, text) {
  return `Arguments: ${slug} unattended\n(This run has nobody at the keyboard. Never stop to ask; where the command would ask, take the safe default and say so in the report.)\n\n${
    text.replaceAll('$ARGUMENTS', `${slug} unattended`).replaceAll('${CLAUDE_PLUGIN_ROOT}', PLUGIN_ROOT)}`;
}

export function isDue(lastSuccessSec, everyHours, nowSec = Math.floor(Date.now() / 1000)) {
  if (!everyHours || !lastSuccessSec) return true;
  return nowSec - lastSuccessSec >= everyHours * 3600;
}

export async function main(argv = process.argv.slice(2)) {
  const [command] = positionals(argv, ['client', 'every-hours', 'tools', 'model']);
  if (!command || wantsHelp(argv)) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*?/, '').replace(/^ \* ?/gm, ''));
    console.log(`Commands with presets: ${Object.keys(PRESETS).join(', ')}`);
    return command ? 0 : 1;
  }
  const slug = arg(argv, 'client');
  if (!slug) { console.error('run-headless needs --client <slug>'); return 1; }
  const file = path.join(PLUGIN_ROOT, 'commands', `${command}.md`);
  if (!fs.existsSync(file)) { console.error(`no command file at ${file}`); return 1; }
  const preset = PRESETS[command] || { everyHours: 0, limitHours: 2, tools: BASE_TOOLS, failed: null };
  const everyHours = Number(arg(argv, 'every-hours', preset.everyHours));
  const tools = arg(argv, 'tools', preset.tools.join(','));
  const model = arg(argv, 'model', getKey('SOCIAL_MACHINE_MODEL', 'opus'));
  const claude = getKey('CLAUDE_BIN', 'claude');
  const home = cacheDir(slug);
  const runDir = path.join(home, 'runs', command);
  const logFile = path.join(home, 'logs', `${command}.log`);
  const stateFile = path.join(runDir, 'last.json');
  const cwd = projectDir(slug) || home;
  const args = ['--print', '--model', model, '--allowedTools', tools];
  const say = (s) => { const line = `[${command}] ${new Date().toISOString()} ${s}`; console.log(line); if (!has(argv, 'dry-run')) { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, `${line}\n`); } };

  const last = readJson(stateFile, {});
  if (!has(argv, 'force') && !isDue(last.lastSuccess, everyHours)) {
    say(`ran ${Math.round((Date.now() / 1000 - last.lastSuccess) / 3600)}h ago, not due (every ${everyHours}h; --force runs it anyway)`);
    return 0;
  }
  if (has(argv, 'dry-run')) {
    console.log(JSON.stringify({ wouldRun: [claude, ...args], stdin: file, cwd, model, everyHours, limitHours: preset.limitHours, onFailure: preset.failed ? ['node', path.join(PLUGIN_ROOT, preset.failed[0]), preset.failed[1], '--client', slug] : null, log: logFile }, null, 2));
    return 0;
  }
  const release = acquireLock(runDir, (preset.limitHours + 1) * 3600 * 1000);
  if (!release) { say('another run holds the lock, exiting'); return 0; }
  let status = 1;
  try {
    say(`start (model ${model})`);
    const out = fs.openSync(logFile, 'a');
    const child = spawn(claude, args, { cwd, stdio: ['pipe', out, out], env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, SOCIAL_MACHINE_CLIENT: slug } });
    const dog = setTimeout(() => { say(`still running after ${preset.limitHours}h, stopping it`); child.kill('SIGTERM'); }, preset.limitHours * 3600 * 1000);
    child.stdin.end(promptFor(command, slug, fs.readFileSync(file, 'utf8')));
    status = await new Promise((resolve) => { child.on('close', (c) => resolve(c ?? 1)); child.on('error', (e) => { say(`could not start ${claude}: ${e.message}`); resolve(127); }); });
    clearTimeout(dog);
    fs.closeSync(out);
  } finally { release(); }
  if (status === 0) {
    writeJsonAtomic(stateFile, { lastSuccess: Math.floor(Date.now() / 1000), at: new Date().toISOString() });
    say('done');
    return 0;
  }
  say(`FAILED (exit ${status})`);
  if (preset.failed) spawnSync(process.execPath, [path.join(PLUGIN_ROOT, preset.failed[0]), preset.failed[1], '--client', slug], { stdio: 'inherit' });
  await notify({ title: `${command} run failed`, body: `${slug}: exit ${status}. Log: ${logFile}`, kind: 'failed' }).catch(() => {});
  return status;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((c) => process.exit(c || 0), (e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
