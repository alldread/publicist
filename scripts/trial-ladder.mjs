#!/usr/bin/env node
/**
 * trial-ladder.mjs: every scheduled clip gets up to three more shots at people who do not follow
 * the account, as Instagram TRIAL reels. Off unless the project says `trials.enabled: true`.
 *
 * The ladder for one clip, built around the main feed post the weekly run booked:
 *
 *   first   the clip as shipped, as a trial reel, the day BEFORE its main feed post (a trial posted
 *           after the main feed copy gets held back by Instagram, so the trial goes first)
 *   (main)  the weekly run's own Instagram post. Not this script's.
 *   zoom    the same clip zoomed in a little (1.05x), as a trial reel, a week after the main post
 *   hook    the same clip with a different hook on screen, as a trial reel, a week after that.
 *           Only when the run rendered that second version (`hookAltFile` on the creative).
 *
 * One thing changes per step, so a better number can be put down to that one change.
 * Trials are booked through buffer-push.mjs --trial: Buffer publishes them at the slot, Instagram shows
 * them to non followers only, and with `graduation: manual` Instagram never shares one to followers by
 * itself. buffer-push reads every trial back and deletes it if Buffer did not store the trial setting.
 * A trial reel is never counted as a post: week-push.mjs and week-auto.mjs leave them out of the calendar.
 *
 *   trial-ladder.mjs status --client <slug>             every clip on the ladder and each step
 *   trial-ladder.mjs plan   --client <slug>             what the next tick would book (books nothing)
 *   trial-ladder.mjs tick   --client <slug> [--dry-run] book the trials due inside the next 3 days
 *   trial-ladder.mjs register <file.json> --client <slug>   add clips (week-push.mjs real does this)
 *   trial-ladder.mjs skip <clip id> <first|zoom|hook> "<why>" --client <slug>   never make this step
 *
 * A tick only looks 3 days ahead, so the later steps need later ticks: week-push.mjs runs one after
 * every real booking, /social-machine runs one at the start of every run, and week-auto.mjs runs one a day.
 * State: <cache>/<slug>/trials/state.json. Tests: tests/week-push.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadProject, projectGet, cacheDir, tool, wantsHelp } from '../lib/env.mjs';
import { offsetAt, todayIn, addDays } from './schedule.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const USAGE = 'usage: trial-ladder.mjs <status|plan|tick|register <file>|skip <clip> <step> "<why>"> --client <slug> [--dry-run]';
export const STEPS = ['first', 'zoom', 'hook'];
export const STEP_NAME = { first: 'trial before the main post', zoom: 'trial, zoomed in', hook: 'trial, second hook' };
export const ZOOM = 1.05;
export const FIRST_BEFORE_MAIN_H = 10;   // the first trial is out at least this long before the main post
export const FIRST_BACK_DAYS = 3;        // how many posting days before the main post a first trial may sit
export const LEAD_MIN = 45;              // never book a slot closer than this
export const LOOKAHEAD_DAYS = 3;         // how far ahead a tick books
export const HORIZON_DAYS = 45;          // how far ahead slots are reserved on paper
const H = 3600000, D = 86400000;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const weekdayOf = ymd => { const [Y, M, Dd] = ymd.split('-').map(Number); return DAYS[new Date(Date.UTC(Y, M - 1, Dd)).getUTCDay()]; };

/** The project's trial settings with their defaults. */
export function trialConfig(project) {
  const t = projectGet(project, 'trials', {}) || {};
  const times = (t.times || ['12:00', '18:00']).map(String);
  for (const x of times) if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(x)) throw new Error(`trials.times entry "${x}" must look like "12:00"`);
  const graduation = t.graduation || 'manual';
  if (!['manual', 'automatic'].includes(graduation)) throw new Error('trials.graduation must be manual or automatic');
  return { enabled: !!t.enabled, graduation, times, zoomAfter: Number(t.zoom_after_days ?? 7), hookAfter: Number(t.hook_after_days ?? 14),
    tz: projectGet(project, 'posting.timezone'), skip: (projectGet(project, 'posting.skip_days', []) || []).map(s => String(s).toLowerCase()) };
}

const instant = (tz, ymd, hm) => Date.parse(`${ymd}T${hm}:00${offsetAt(tz, ymd, hm)}`);
const isoIn = (tz, ms) => { const ymd = todayIn(tz, new Date(ms)); const hm = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms)); return `${ymd}T${hm}:00${offsetAt(tz, ymd, hm)}`; };
const minuteOf = t => Math.round(t / 60000);

/**
 * Decide every step still owed, on paper, out to the horizon. Books nothing.
 *   clips: { id: { mainAt (ISO), hookAltFile?, steps: {step: {at}}, skipped: {step: why} } }
 * Returns { assign: [{ id, step, at (ms), when (ISO) }], skip: [{ id, step, why }] }.
 */
export function planLadder(clips, cfg, now = Date.now()) {
  const busy = new Set();
  for (const c of Object.values(clips)) for (const s of Object.values(c.steps || {})) if (s.at) busy.add(minuteOf(Date.parse(s.at)));
  const assign = [], skip = [];
  const earliest = now + LEAD_MIN * 60000, horizon = now + HORIZON_DAYS * D;
  const ids = Object.keys(clips).sort((a, b) => Date.parse(clips[a].mainAt) - Date.parse(clips[b].mainAt) || a.localeCompare(b));
  const owed = (c, step) => !(c.steps && c.steps[step]) && !(c.skipped && c.skipped[step]);
  const take = (id, step, t) => { busy.add(minuteOf(t)); assign.push({ id, step, at: t, when: isoIn(cfg.tz, t) }); };
  const slotsOn = ymd => (cfg.skip.includes(weekdayOf(ymd)) ? [] : cfg.times.map(hm => instant(cfg.tz, ymd, hm)));

  // the first trials have a deadline, so they pick before anything else
  for (const id of ids) {
    const c = clips[id]; if (!owed(c, 'first')) continue;
    const main = Date.parse(c.mainAt);
    if (!(main > now)) { skip.push({ id, step: 'first', why: 'it was already on the main feed before the ladder reached it' }); continue; }
    const mainDay = todayIn(cfg.tz, new Date(main)); let picked = null;
    for (let back = 1, used = 0; used < FIRST_BACK_DAYS && back <= FIRST_BACK_DAYS + 4 && picked === null; back++) {
      const ymd = addDays(mainDay, -back); const slots = slotsOn(ymd); if (!slots.length) continue;
      used++;
      picked = slots.find(t => t >= earliest && t <= main - FIRST_BEFORE_MAIN_H * H && !busy.has(minuteOf(t))) ?? null;
    }
    if (picked === null) { skip.push({ id, step: 'first', why: 'no trial slot was left before its main post' }); continue; }
    take(id, 'first', picked);
  }
  // zoom and hook: the first free slot on or after their day
  for (const [step, after] of [['zoom', cfg.zoomAfter], ['hook', cfg.hookAfter]]) {
    for (const id of ids) {
      const c = clips[id]; if (!owed(c, step)) continue;
      if (step === 'hook' && !c.hookAltFile) { skip.push({ id, step, why: 'no second hook version was rendered for this clip' }); continue; }
      const from = Math.max(earliest, Date.parse(c.mainAt) + after * D);
      if (from > horizon) continue;
      let picked = null;
      for (let ymd = todayIn(cfg.tz, new Date(from)), n = 0; n < 21 && picked === null; ymd = addDays(ymd, 1), n++) picked = slotsOn(ymd).find(t => t >= from && !busy.has(minuteOf(t))) ?? null;
      if (picked !== null) take(id, step, picked);
    }
  }
  return { assign: assign.sort((a, b) => a.at - b.at), skip };
}

// ---- disk and booking -------------------------------------------------------------------------------------

const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 1)); };

/** Make the zoomed copy of a clip. Returns its path. */
function zoomFile(src, outDir, id) {
  const out = path.join(outDir, `${id}-zoom.mp4`);
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(outDir, { recursive: true });
  const r = spawnSync(tool('ffmpeg'), ['-y', '-loglevel', 'error', '-i', src, '-vf', `scale=iw*${ZOOM}:ih*${ZOOM},crop=iw/${ZOOM}:ih/${ZOOM},scale=trunc(iw/2)*2:trunc(ih/2)*2`, '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', out], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`could not make the zoomed copy: ${(r.stderr || '').trim().split('\n').pop()}`);
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); process.exit(0); }
  const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1] === '--client'));
  const cmd = pos[0]; const DRY = argv.includes('--dry-run');
  if (!['status', 'plan', 'tick', 'register', 'skip'].includes(cmd)) { console.error(USAGE); process.exit(1); }
  const project = await loadProject();
  const cfg = trialConfig(project);
  const dir = path.join(cacheDir(project.slug), 'trials'); const stateFile = path.join(dir, 'state.json');
  const state = readJson(stateFile, { clips: {} }); state.clips = state.clips || {};
  const log = (...a) => console.log('[trials]', ...a);

  if (cmd === 'register') {
    const rows = readJson(pos[1]); if (!Array.isArray(rows)) throw new Error('register needs a JSON file: [{ id, mainAt, mainPostId, file, caption, hookAltFile? }]');
    let n = 0;
    for (const r of rows) {
      if (!r.id || !r.mainAt || !r.file) continue;
      const key = `${todayIn(cfg.tz, new Date(r.mainAt))}_${r.id}`;   // the same id next month is a different clip
      if (state.clips[key]) continue;
      state.clips[key] = { id: r.id, mainAt: r.mainAt, mainPostId: r.mainPostId || null, file: r.file, caption: r.caption || '', hookAltFile: r.hookAltFile || null, registeredAt: new Date().toISOString(), steps: {}, skipped: {} }; n++;
    }
    writeJson(stateFile, state); log(`${n} clip(s) added to the ladder`); return;
  }
  if (cmd === 'skip') {
    const [, id, step, why] = pos; const key = Object.keys(state.clips).find(k => k === id || state.clips[k].id === id);
    if (!key || !STEPS.includes(step)) throw new Error('skip needs <clip id> <first|zoom|hook> "<why>"');
    state.clips[key].skipped[step] = why || 'skipped by hand'; writeJson(stateFile, state); log(`${id}: ${step} will not be made`); return;
  }
  if (cmd === 'status') {
    if (!cfg.enabled) console.log(`trial reels are OFF for ${project.slug} (set trials.enabled: true in brand.yaml)`);
    const keys = Object.keys(state.clips).sort(); if (!keys.length) { console.log('no clips on the ladder yet'); return; }
    for (const k of keys) { const c = state.clips[k]; console.log(`${c.id}  main ${c.mainAt}`); for (const s of STEPS) console.log(`    ${s.padEnd(6)} ${c.steps[s] ? `booked ${c.steps[s].at} (${c.steps[s].postId})` : c.skipped[s] ? `skipped: ${c.skipped[s]}` : 'not yet'}`); }
    return;
  }
  if (!cfg.enabled) { log(`off for ${project.slug}: nothing booked (set trials.enabled: true in brand.yaml to turn trial reels on)`); return; }
  if (!cfg.tz) throw new Error(`project "${project.slug}" has no posting.timezone`);
  if (!projectGet(project, 'channels.instagram')) { log('the project has no Instagram channel; trial reels are an Instagram feature'); return; }

  const P = planLadder(state.clips, cfg);
  for (const s of P.skip) state.clips[s.id].skipped[s.step] = s.why;
  const due = P.assign.filter(a => a.at <= Date.now() + LOOKAHEAD_DAYS * D);
  if (cmd === 'plan') {
    for (const a of P.assign) console.log(`  ${a.when}  ${state.clips[a.id].id.padEnd(22)} ${STEP_NAME[a.step]}${a.at <= Date.now() + LOOKAHEAD_DAYS * D ? '   (the next tick books this)' : ''}`);
    for (const s of P.skip) console.log(`  skipped ${state.clips[s.id].id} ${s.step}: ${s.why}`);
    if (!P.assign.length && !P.skip.length) console.log('  nothing owed');
    return;
  }
  // tick
  let booked = 0, failed = 0;
  for (const a of due) {
    const c = state.clips[a.id];
    try {
      let file = c.file;
      if (a.step === 'hook') file = c.hookAltFile;
      if (!/^https?:/.test(file) && !fs.existsSync(file)) { c.skipped[a.step] = `the clip's file is gone (${path.basename(file)})`; continue; }
      if (a.step === 'zoom') file = DRY && !fs.existsSync(path.join(dir, 'media', `${a.id}-zoom.mp4`)) ? c.file : zoomFile(c.file, path.join(dir, 'media'), a.id);
      const args = [path.join(SELF, 'buffer-push.mjs'), '--client', project.slug, '--channel', 'instagram', '--type', 'reel', '--auto', '--trial', cfg.graduation, '--text', c.caption, '--media', file, '--when', a.when];
      if (DRY) args.push('--dry-run');
      const r = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 1 << 24 });
      const tail = (r.stdout || '').trim().split('\n').pop() || '';
      if (r.status !== 0) throw new Error((r.stderr || '').trim().split('\n').pop() || 'buffer-push failed');
      if (DRY) { log(`would book ${c.id} ${a.step} at ${a.when}`); continue; }
      const postId = tail.match(/[0-9a-f]{24}/)?.[0]; if (!postId) throw new Error('Buffer returned no post id');
      c.steps[a.step] = { at: a.when, postId, file, bookedAt: new Date().toISOString() }; booked++;
      writeJson(stateFile, state);
      log(`booked ${c.id} ${a.step} at ${a.when}`);
    } catch (e) { failed++; log(`FAILED ${c.id} ${a.step}: ${e.message}`); }
  }
  if (!DRY) writeJson(stateFile, state);
  log(`${DRY ? 'dry run: ' : ''}${booked} trial(s) booked, ${failed} failed, ${P.assign.length - due.length} more owed later`);
  if (failed) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => { console.error(`[trials] ${e.message}`); process.exit(1); });
