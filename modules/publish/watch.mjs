#!/usr/bin/env node
/**
 * watch.mjs: the daily "did a ball drop" check for one brand. It tells the owner once per problem; the only
 * thing it does by itself is the archive housekeeping in 5.
 *
 *   watch.mjs --client <slug>              run the checks, send ONE notification when something new is wrong
 *   watch.mjs --client <slug> --dry-run    print what it found, notify nothing, change nothing
 *
 * What it looks for:
 *   1. A post that failed in Buffer, or is still "scheduled" an hour after its time (the last 3 days), on any channel.
 *   2. A channel gone quiet: nothing booked or sent for publish.watch.quiet_days.<channel> days (default 5).
 *   3. No new recording in the intake folder for publish.watch.recording_days (default 8), when intake is on.
 *   4. From publish.watch.long_video_warn_days before the weekly long video slot: no long video scheduled for it.
 *   5. Housekeeping: a long video public for archive.after_days (default 7) gets its finals archived
 *      (archive.mjs apply), when archive.finals_folder is set. A failure is a finding.
 *   6. A scheduled job this brand turned on is not loaded (modules/loops/schedule-jobs.mjs).
 * Each finding is sent once, then stays quiet until it clears and comes back.
 * State: <cache>/<slug>/state/watch-seen.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, loadProject, projectGet, projectKey, moduleOn, clientSlug, bufferCmd, cacheDir, wantsHelp } from '../../lib/env.mjs';
import { makeClock, defaultZone } from '../../lib/clock.mjs';
import { jsonStore } from '../../lib/store.mjs';
import { notify } from '../../lib/notify.mjs';
import { slotConfig } from './youtube.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const USAGE = 'usage: watch.mjs --client <slug> [--dry-run]';
const NAME = { instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube', tiktok: 'TikTok', linkedin: 'LinkedIn', twitter: 'X' };
const sh = (cmd, a, o = {}) => { const r = spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 60000, ...o }); return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }; };

// ---- pure parts (tested) ------------------------------------------------------------------------------------

/** posts on one channel -> findings for failed and late posts in the last 3 days */
export function postFindings(channel, posts, now) {
  const out = [];
  for (const p of posts) {
    const due = Date.parse(p.dueAt); const what = `"${String(p.text || '').replace(/\s+/g, ' ').slice(0, 50)}"`;
    if (p.status === 'error') out.push({ key: `err:${p.id}`, line: `${NAME[channel] || channel} refused a post: ${what}` });
    else if (p.status === 'scheduled' && Number.isFinite(due) && due < now - 3600e3 && due > now - 3 * 86400e3) out.push({ key: `late:${p.id}`, line: `A ${NAME[channel] || channel} post did not go out at its time: ${what}` });
  }
  return out;
}
export function quietFinding(channel, posts, now, quietDays, month) {
  const last = Math.max(0, ...posts.filter(p => ['sent', 'scheduled', 'sending'].includes(p.status)).map(p => Date.parse(p.dueAt)).filter(Number.isFinite));
  const days = (now - last) / 86400e3;
  return days > quietDays ? [{ key: `quiet:${channel}:${month}`, line: `${NAME[channel] || channel} has had nothing booked or posted for ${last ? `${Math.floor(days)} days` : 'a long time'}` }] : [];
}
/** newest recording time (ms) -> a finding when it is older than `days` */
export function recordingFinding(newestMs, now, days, ymd) {
  if (!Number.isFinite(newestMs)) return [];
  const age = Math.floor((now - newestMs) / 86400e3);
  return age > days ? [{ key: `norec:${ymd}`, line: `No new recording in ${age} days (the last one is from ${ymd})` }] : [];
}
/** From `warnDays` before the weekly slot: is that slot's day covered? schedule: [{publishAt}] */
export function slotFinding(schedule, now, config, warnDays = 2) {
  const clock = makeClock(config.tz);
  const today = clock.ymd(new Date(now));
  const ahead = (config.dow - clock.weekday(today) + 7) % 7;
  if (ahead === 0 || ahead > warnDays) return [];
  const day = clock.ymdShift(today, ahead);
  return (schedule || []).some(s => clock.ymd(new Date(Date.parse(s.publishAt))) === day) ? [] : [{ key: `noslot:${day}`, line: `No long video is scheduled for ${day}` }];
}
/** Long videos public for `afterDays` and not archived yet. */
export function archiveDue(ledger, archived, now, afterDays = 7) {
  return (ledger || []).filter(r => !archived[`${r.gateDir}|${r.id}`] && now - Date.parse(r.publishAt) >= afterDays * 86400e3);
}
/** Only what was not already sent; findings that cleared are forgotten so they can ring again. */
export function fresh(findings, seen) {
  return { news: findings.filter(f => !seen.includes(f.key)), seen: findings.map(f => f.key) };
}

function bufferPosts(channelId, fromMs, toMs) {
  const org = getKey('BUFFER_ORG_ID'), key = getKey('BUFFER_API_KEY');
  if (!org || !key || !channelId) throw new Error('Buffer is not set up (BUFFER_API_KEY, BUFFER_ORG_ID and the channel id)');
  const filter = { organizationId: org, filter: { channelIds: [channelId], dueAt: { start: new Date(fromMs).toISOString(), end: new Date(toMs).toISOString() }, status: ['scheduled', 'sending', 'sent', 'error'] }, sort: [{ field: 'dueAt', direction: 'asc' }] };
  const tool = bufferCmd();
  const r = sh(tool.cmd, [...tool.pre, 'posts', 'list', '--organization-id', org, '--limit', '100', '--output', 'json', '--quiet', '--json', JSON.stringify(filter), '--fields', 'items.id,items.status,items.dueAt,items.text']);
  if (r.code !== 0) throw new Error((r.err || r.out).slice(0, 160));
  return JSON.parse(r.out).items || [];
}

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv)) { console.log(USAGE); return; }
  const dry = argv.includes('--dry-run');
  const project = await loadProject(clientSlug(argv));
  const tz = defaultZone(project); const clock = makeClock(tz);
  const w = projectGet(project, 'publish.watch', {}) || {};
  const now = Date.now(); const findings = [], notes = [];
  const month = clock.ymd(new Date(now)).slice(0, 7);
  // 1 and 2: every Buffer channel
  for (const ch of Object.keys(projectGet(project, 'channels', {}))) {
    try {
      const posts = bufferPosts(projectKey(project, `channels.${ch}.buffer_channel_env`), now - 14 * 86400e3, now + 14 * 86400e3);
      findings.push(...postFindings(ch, posts, now), ...quietFinding(ch, posts, now, Number((w.quiet_days || {})[ch] ?? 5), month));
    } catch (e) { findings.push({ key: `buffer:${ch}`, line: `Could not read ${NAME[ch] || ch} in Buffer: ${e.message}` }); }
  }
  // 3: the intake folder
  const intake = projectGet(project, 'intake', {}) || {};
  if (moduleOn(project, 'intake', 'intake.enabled') && intake.folder) {
    const dir = String(intake.folder).replace(/^~(?=\/|$)/, process.env.HOME);
    try {
      const newest = Math.max(...fs.readdirSync(dir).filter(f => /\.(mp4|mov|mkv)$/i.test(f)).map(f => fs.statSync(path.join(dir, f)).mtimeMs));
      findings.push(...recordingFinding(newest, now, Number(w.recording_days ?? 8), Number.isFinite(newest) ? clock.ymd(new Date(newest)) : ''));
    } catch (e) { findings.push({ key: `intake:${month}`, line: `The recordings folder could not be read (${e.message})` }); }
  }
  // 4: the weekly long video
  const ledger = jsonStore('youtube-schedule', { slug: project.slug }).read([]);
  if (ledger.length) findings.push(...slotFinding(ledger, now, slotConfig(projectGet(project, 'publish.youtube', {}) || {}, tz), Number(w.long_video_warn_days ?? 2)));
  else notes.push('the long video check starts once the first one is scheduled');
  // 5: archive housekeeping
  const finals = projectGet(project, 'archive.finals_folder');
  if (finals) {
    const archived = jsonStore('archived', { slug: project.slug }).read({});
    for (const r of archiveDue(ledger, archived, now, Number(projectGet(project, 'archive.after_days', 7)))) {
      if (dry) { notes.push(`would archive "${r.title}"`); continue; }
      const a = sh(process.execPath, [path.join(SELF, 'archive.mjs'), 'apply', r.gateDir, '--id', r.id, '--client', project.slug], { timeout: 5 * 3600e3 });
      if (a.code !== 0) findings.push({ key: `archive:${r.id}`, line: `Archiving "${r.title}" stopped: ${(a.err || a.out).split('\n').pop().slice(0, 160)}` });
      else notes.push(`archived "${r.title}"`);
    }
  }
  // 6: the scheduled jobs this brand turned on
  const jobs = sh(process.execPath, [path.join(SELF, '..', 'loops', 'schedule-jobs.mjs'), 'list', '--client', project.slug, '--json']);
  if (jobs.code === 0) { try { for (const j of JSON.parse(jobs.out)) if (j.wanted && !j.loaded) findings.push({ key: `job:${j.label}`, line: `The ${j.job} job is turned on but not installed, so ${j.what} has stopped (${j.label}).` }); } catch {} }

  const store = jsonStore('watch-seen', { slug: project.slug });
  const { news, seen } = fresh(findings, store.read([]));
  for (const f of findings) console.log(`${news.includes(f) ? 'NEW ' : 'seen'} ${f.line}`);
  for (const n of notes) console.log(`note ${n}`);
  if (!findings.length) console.log('all clear');
  if (dry) return;
  store.write(seen);
  if (news.length) await notify({ title: news.length === 1 ? `${project.data.name || project.slug}: one thing needs a look` : `${project.data.name || project.slug}: ${news.length} things need a look`, body: news.map(f => f.line).join('. ') + '.', kind: 'failed' });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(`[watch] ${e.message}`); process.exit(1); });
}
