#!/usr/bin/env node
/**
 * phone.mjs: OPTIONAL posting from a spare iPhone, for reels that need something only the Instagram app adds
 * (a trending song). Off unless the brand says publish.phone.enabled: true. Mac only (iPhone Mirroring).
 *
 * How it goes:
 *   1. The reel is approved on the review page like everything else.
 *   2. Someone makes it an Instagram DRAFT on the phone with the song and the approved caption, named "MMDD name"
 *      (for example "0114 pricing"). Claude can do this through the mirroir MCP tools with the owner watching.
 *   3. phone.mjs add records it: the gate, the item, the day. It refuses an item the page did not approve.
 *   4. The scheduled job runs phone.mjs run: on the day, after publish.phone.earliest, it checks the approval
 *      again, opens the draft through iPhone Mirroring, checks the caption, taps Share, and confirms it left Drafts.
 *
 *   phone.mjs add --client <slug> --gate <dir> --id <id> --date YYYY-MM-DD --draft-name "MMDD name" [--song "..."] [--dry-run]
 *   phone.mjs list --client <slug>
 *   phone.mjs run --client <slug> [--dry [MMDD]] [--probe]
 *
 * Needs: macOS iPhone Mirroring with the phone paired, Node allowed Screen Recording and Accessibility in
 * System Settings (the job runs under node, and a child process runs with its parent's permissions), and
 * python 3.9 or newer. The mirroir MCP server is fetched by npx the first time.
 * State: <cache>/<slug>/state/phone-scheduled.json. Log: printed (the scheduled job keeps it).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadProject, projectGet, clientSlug, pythonBin, wantsHelp, PLUGIN_ROOT } from '../../../lib/env.mjs';
import { defaultZone } from '../../../lib/clock.mjs';
import { jsonStore } from '../../../lib/store.mjs';
import { requireApproval, approvalArgs } from '../approval.mjs';
import { approvedCaption } from '../youtube.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const USAGE = 'usage: phone.mjs add --client <slug> --gate <dir> --id <id> --date YYYY-MM-DD --draft-name "MMDD name" [--song "..."] [--dry-run] | list --client <slug> | run --client <slug> [--dry [MMDD]] [--probe]';
const PHONE_KINDS = ['reel', 'clip', 'recut'];

/** The entry the phone job needs. The caption check uses the start of the APPROVED caption. */
export function phoneEntry({ gateDir, id, date, draftName, song = null, caption }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('--date must be YYYY-MM-DD');
  const m = /^(\d{4}) \S/.exec(String(draftName || ''));
  if (!m) throw new Error('--draft-name must look like "MMDD name", for example "0114 pricing"');
  if (m[1] !== `${date.slice(5, 7)}${date.slice(8, 10)}`) throw new Error(`the draft name starts ${m[1]} but the day is ${date}`);
  const captionStart = String(caption || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (captionStart.length < 10) throw new Error('the approved caption is too short to check on the phone');
  return { date, id, gateDir: path.resolve(gateDir), draft: m[1], draftName, captionStart, song, status: 'drafted' };
}

const python = () => { const p = pythonBin(); return fs.existsSync(p) ? p : 'python3'; };

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return; }
  const flag = n => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
  const cmd = argv[0];
  const project = await loadProject(clientSlug(argv));
  const store = jsonStore('phone-scheduled', { slug: project.slug });
  const cfg = projectGet(project, 'publish.phone', {}) || {};
  if (cmd === 'list') { for (const e of store.read([])) console.log(`${e.date}  ${e.draftName.padEnd(24)} ${e.status}${e.lastError ? `  (${e.lastError})` : ''}`); return; }
  if (cmd === 'add') {
    const ap = approvalArgs(argv);
    const { item } = requireApproval(ap);                       // even a dry run of add needs the item approved
    if (!PHONE_KINDS.includes(item.kind)) throw new Error(`"${ap.id}" is a ${item.kind}; the phone posts reels only`);
    const entry = phoneEntry({ gateDir: ap.gateDir, id: ap.id, date: flag('date'), draftName: flag('draft-name'), song: flag('song'), caption: approvedCaption(path.resolve(ap.gateDir), ap.id) });
    if (argv.includes('--dry-run')) { console.log(JSON.stringify(entry, null, 2)); console.log('dry-run OK: nothing recorded'); return; }
    const all = store.read([]).filter(e => !(e.gateDir === entry.gateDir && e.id === entry.id));
    if (all.some(e => e.date === entry.date && e.status === 'drafted')) throw new Error(`${entry.date} already has a phone reel; one a day`);
    store.write([...all, entry].sort((a, b) => a.date.localeCompare(b.date)));
    console.log(`recorded: ${entry.draftName} posts on ${entry.date} after ${cfg.earliest || '09:00'}`);
    return;
  }
  if (cmd === 'run') {
    if (!cfg.enabled && !argv.includes('--probe') && !argv.includes('--dry')) { console.log(`phone posting is off for ${project.slug} (set publish.phone.enabled: true in brand.yaml)`); return; }
    if (process.platform !== 'darwin') throw new Error('phone posting needs a Mac (iPhone Mirroring)');
    fs.mkdirSync(path.dirname(store.file), { recursive: true });
    const pass = ['--dry', '--probe'].filter(f => argv.includes(f));
    const mmdd = argv.find(a => /^\d{4}$/.test(a));
    const args = [path.join(SELF, 'phone-publish.py'), '--sched', store.file, '--tz', defaultZone(project), '--earliest', cfg.earliest || '09:00', '--give-up', cfg.give_up || '13:00',
      '--approval-cmd', `${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(SELF, '..', 'approval.mjs'))}`,
      '--notify-cmd', `${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(PLUGIN_ROOT, 'lib', 'notify.mjs'))}`, ...pass, ...(mmdd ? [mmdd] : [])];
    const r = spawnSync(python(), args, { stdio: 'inherit' });
    process.exit(r.status ?? 1);
  }
  console.error(USAGE); process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(`[phone] ${e.message}`); process.exit(1); });
}
