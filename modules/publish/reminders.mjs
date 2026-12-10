#!/usr/bin/env node
/**
 * reminders.mjs: tell the owner when a Buffer REMINDER post is due (the ones the matrix marks "notify":
 * silent reels that need a song added in the app, carousels posted by hand). Buffer's own phone reminder is
 * easy to miss, so a few minutes before each one this sends a notification (lib/notify.mjs: your own
 * command, Pushover, ntfy or a Mac notification) with the caption to copy, the first comment and the video link.
 * It only tells the owner; it never posts anything.
 *
 *   reminders.mjs --client <slug>              run by the scheduled job every 5 minutes
 *   reminders.mjs --client <slug> --dry-run    list the upcoming reminder posts and what would be sent
 *   reminders.mjs --client <slug> --test       send the next one now, titled TEST (to see how it looks)
 *
 * Settings: publish.reminders.lead_minutes (default 10) and late_minutes (default 60: a missed one is still sent
 * up to an hour late, when the computer was asleep). Needs BUFFER_API_KEY and BUFFER_ORG_ID.
 * State (what was already sent): <cache>/<slug>/state/reminders-sent.json
 */
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, loadProject, projectGet, projectKey, clientSlug, bufferCmd, wantsHelp } from '../../lib/env.mjs';
import { makeClock, defaultZone } from '../../lib/clock.mjs';
import { jsonStore } from '../../lib/store.mjs';
import { notify } from '../../lib/notify.mjs';

const USAGE = 'usage: reminders.mjs --client <slug> [--dry-run | --test]';

/** Which reminder posts to send now. posts: [{id, dueAt}], sent: {id: iso}. */
export function dueReminders(posts, sent, now, { lead = 10, late = 60 } = {}) {
  return posts.filter(p => { const due = Date.parse(p.dueAt); return !sent[p.id] && due - now <= lead * 60000 && now - due <= late * 60000; });
}

/** The words of one reminder. */
export function reminderText(p, when) {
  const kind = p.metadata?.type === 'carousel' || (p.assets || []).filter(a => a.type === 'image').length > 1 ? 'carousel' : 'reel';
  const video = (p.assets || []).find(a => a.type === 'video')?.source;
  return { title: `Post this ${kind} on ${p.channelService === 'instagram' ? 'Instagram' : p.channelService || 'the app'} now`, url: video || 'https://publish.buffer.com',
    body: [`Due ${when}.${kind === 'reel' ? ' Add the song in the app, then post.' : ''}`, '', 'Caption:', String(p.text || '').trim(), ...(p.metadata?.firstComment ? ['', `First comment: ${p.metadata.firstComment}`] : [])].join('\n') };
}

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv)) { console.log(USAGE); return; }
  const dry = argv.includes('--dry-run'), test = argv.includes('--test');
  const project = await loadProject(clientSlug(argv));
  const cfg = projectGet(project, 'publish.reminders', {}) || {};
  const clock = makeClock(defaultZone(project));
  const org = getKey('BUFFER_ORG_ID'), key = getKey('BUFFER_API_KEY');
  if (!org || !key) { console.error('[reminders] missing key: BUFFER_API_KEY and BUFFER_ORG_ID are needed to read the queue'); process.exit(1); }
  const channels = Object.keys(projectGet(project, 'channels', {})).map(c => projectKey(project, `channels.${c}.buffer_channel_env`)).filter(Boolean);
  const fields = ['id', 'dueAt', 'schedulingType', 'channelService', 'text', 'metadata.type', 'metadata.firstComment', 'assets.type', 'assets.source'].map(f => `items.${f}`).join(',');
  const tool = bufferCmd();
  const r = spawnSync(tool.cmd, [...tool.pre, 'posts', 'list', '--organization-id', org, '--json', JSON.stringify({ organizationId: org, filter: { status: ['scheduled'], ...(channels.length ? { channelIds: channels } : {}) }, sort: [{ field: 'dueAt', direction: 'asc' }] }), '--limit', '100', '--fields', fields, '--output', 'json', '--quiet'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`could not read the Buffer queue: ${(r.stderr || r.stdout).slice(0, 200)}`);
  const posts = (JSON.parse(r.stdout).items || []).filter(p => p.schedulingType === 'notification');
  const store = jsonStore('reminders-sent', { slug: project.slug });
  const sent = store.read({});
  const now = Date.now();
  const when = iso => { const p = clock.parts(Date.parse(iso)); return `${p.ymd} ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`; };
  const due = test ? posts.slice(0, 1) : dueReminders(posts, sent, now, { lead: Number(cfg.lead_minutes ?? 10), late: Number(cfg.late_minutes ?? 60) });
  if (dry) for (const p of posts) console.log(`upcoming: ${when(p.dueAt)} ${p.channelService} "${String(p.text || '').slice(0, 50).replace(/\n/g, ' ')}"${sent[p.id] ? ' (already sent)' : due.includes(p) ? ' (would send now)' : ''}`);
  let n = 0;
  for (const p of due) {
    const t = reminderText(p, when(p.dueAt));
    if (dry) continue;
    if ((await notify({ ...t, title: `${test ? 'TEST: ' : ''}${t.title}`, kind: 'reminder' })) === 'failed') { console.error(`[reminders] could not send the reminder for ${p.id}`); continue; }
    n++;
    if (!test) { sent[p.id] = new Date().toISOString(); store.write(sent); }
  }
  console.log(`[reminders] ${posts.length} reminder posts scheduled, ${dry ? `${due.length} would be sent now` : `${n} sent this run`}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(`[reminders] ${e.message}`); process.exit(1); });
}
