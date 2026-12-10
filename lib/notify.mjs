/**
 * notify.mjs: tell the owner something happened (a review is ready, a job failed, a fix is needed).
 *
 * The first of these that is set up is used:
 *   1. SOCIAL_MACHINE_NOTIFY_CMD   your own command, run with SM_TITLE, SM_BODY, SM_URL, SM_KIND set
 *   2. Pushover                    PUSHOVER_USER_KEY + PUSHOVER_APP_TOKEN
 *   3. ntfy                        NTFY_TOPIC (and NTFY_SERVER, default https://ntfy.sh)
 *   4. a notification on this Mac  (osascript)
 *   5. the console
 *
 * Quiet hours: NOTIFY_QUIET_HOURS="00-07" holds alerts sent in that window (local time) and
 * `node lib/notify.mjs flush` (run it from your morning job) sends them as one message.
 *
 *   import { notify } from '../../lib/notify.mjs';
 *   await notify({ title: 'Review ready', body: '14 creatives to check', url: 'http://localhost:7842', kind: 'review' });
 *
 * Command line: node lib/notify.mjs "title" "body" [url]   |   node lib/notify.mjs flush
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, cacheDir } from './env.mjs';

const heldFile = () => path.join(cacheDir(null), 'notify-held.jsonl');

function inQuietHours(now = new Date()) {
  const q = getKey('NOTIFY_QUIET_HOURS');
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(q || '');
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  const h = now.getHours();
  return a <= b ? h >= a && h < b : h >= a || h < b;
}

const run = (cmd, args, env) => new Promise((resolve) => execFile(cmd, args, { env: { ...process.env, ...env }, timeout: 30000 }, (err) => resolve(!err)));

async function deliver({ title, body = '', url = '', kind = 'info' }) {
  const own = getKey('SOCIAL_MACHINE_NOTIFY_CMD');
  if (own) return run('/bin/sh', ['-c', own], { SM_TITLE: title, SM_BODY: body, SM_URL: url, SM_KIND: kind });
  const user = getKey('PUSHOVER_USER_KEY'), token = getKey('PUSHOVER_APP_TOKEN');
  if (user && token) {
    const form = new URLSearchParams({ user, token, title, message: body || title, ...(url ? { url } : {}), ...(kind === 'failed' ? { priority: '1' } : {}) });
    const r = await fetch('https://api.pushover.net/1/messages.json', { method: 'POST', body: form }).catch(() => null);
    return Boolean(r && r.ok);
  }
  const topic = getKey('NTFY_TOPIC');
  if (topic) {
    const server = getKey('NTFY_SERVER', 'https://ntfy.sh').replace(/\/$/, '');
    const r = await fetch(`${server}/${encodeURIComponent(topic)}`, { method: 'POST', body: body || title, headers: { Title: title, ...(url ? { Click: url } : {}) } }).catch(() => null);
    return Boolean(r && r.ok);
  }
  if (process.platform === 'darwin') {
    const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return run('osascript', ['-e', `display notification "${esc(body)}" with title "${esc(title)}"`]);
  }
  console.log(`[notify] ${title}${body ? `: ${body}` : ''}${url ? ` ${url}` : ''}`);
  return true;
}

export async function notify(msg) {
  if (!msg || !msg.title) throw new Error('notify needs a title');
  if (inQuietHours() && msg.kind !== 'urgent') {
    fs.mkdirSync(path.dirname(heldFile()), { recursive: true });
    fs.appendFileSync(heldFile(), JSON.stringify({ ...msg, at: new Date().toISOString() }) + '\n');
    return 'held';
  }
  return (await deliver(msg)) ? 'sent' : 'failed';
}

export async function flushHeld() {
  let lines = [];
  try { lines = fs.readFileSync(heldFile(), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return 0; }
  if (!lines.length) return 0;
  const body = lines.map((m) => `• ${m.title}${m.body ? `: ${m.body}` : ''}`).join('\n');
  const ok = await deliver({ title: `${lines.length} held overnight`, body, url: lines.find((m) => m.url)?.url || '' });
  if (ok) fs.rmSync(heldFile(), { force: true });
  return ok ? lines.length : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [a, b, c] = process.argv.slice(2);
  if (a === 'flush') console.log(`sent ${await flushHeld()} held alerts`);
  else if (a) console.log(await notify({ title: a, body: b || '', url: c || '' }));
  else console.log('usage: node lib/notify.mjs "title" "body" [url] | flush');
}
