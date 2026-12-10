#!/usr/bin/env node
/**
 * drive-archive.mjs: upload a finished creative to the client's Google Drive archive folder
 * (through the gws command line tool) and print its shareable link.
 *
 * Heavy video lives in Drive, not in the project folder. The project keeps only text
 * (research, ledger, captions) and the ledger links to these Drive files.
 *
 * The folder comes from, in order: --folder <id>, the env variable the project names in
 * archive.drive_folder_env, then ARCHIVE_DRIVE_FOLDER_ID in the env file.
 *
 * Usage:
 *   drive-archive.mjs <local-file> [--client <slug>] [--name <drive-name>] [--folder <folderId>] [--dry-run]
 * Prints "<webViewLink>\t<fileId>". --dry-run prints what would be uploaded and where, and calls nothing.
 * Note: gws only uploads files that sit under the current folder, so run this from the file's folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getKey, clientSlug, loadProject, projectKey, wantsHelp } from '../lib/env.mjs';

const USAGE = 'usage: drive-archive.mjs <local-file> [--client <slug>] [--name N] [--folder ID] [--dry-run]';
const execFileP = promisify(execFile);
const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const VALUE_FLAGS = new Set(['client', 'name', 'folder']);
const file = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && VALUE_FLAGS.has(argv[i - 1].replace(/^--/, '')) && argv[i - 1].startsWith('--')));
function flag(n) { const i = argv.findIndex(x => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return null; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : argv[i + 1]; }
function die(m) { console.error(`error: ${m}`); process.exit(1); }

if (!file || !fs.existsSync(file)) die(USAGE);
let folder = flag('folder');
if (!folder && clientSlug(argv)) {
  try { folder = projectKey(await loadProject(clientSlug(argv)), 'archive.drive_folder_env'); } catch (e) { die(e.message); }
}
if (!folder) folder = getKey('ARCHIVE_DRIVE_FOLDER_ID');
const name = flag('name') || path.basename(file);
const dryRun = argv.includes('--dry-run');

if (dryRun) {
  console.log(`dry-run OK: would upload ${name} (${(fs.statSync(file).size / 1e6).toFixed(1)} MB) to ${folder ? 'the configured Drive folder' : 'NO FOLDER (set one in the env file or pass --folder)'}`);
  process.exit(folder ? 0 : 1);
}
if (!folder) die('no archive folder: set the variable your project names in archive.drive_folder_env, or ARCHIVE_DRIVE_FOLDER_ID, or pass --folder');

// gws prints a "Using keyring backend" preamble before the JSON; strip non-JSON lines.
function parseGws(stdout) {
  const start = stdout.indexOf('{');
  if (start < 0) throw new Error('no JSON in gws output');
  return JSON.parse(stdout.slice(start));
}

const body = JSON.stringify({ name, parents: [folder] });
try {
  const { stdout } = await execFileP('gws', [
    'drive', 'files', 'create',
    '--json', body,
    '--params', '{"fields":"id,name,webViewLink","supportsAllDrives":true}',
    '--upload', file,
    '--format', 'json',
  ], { maxBuffer: 1 << 26 });
  const d = parseGws(stdout);
  // best effort: anyone with the link can view, so the ledger link opens for the client too
  try {
    await execFileP('gws', ['drive', 'permissions', 'create',
      '--params', `{"fileId":"${d.id}","supportsAllDrives":true}`,
      '--json', '{"role":"reader","type":"anyone"}', '--format', 'json'], { maxBuffer: 1 << 20 });
  } catch { /* sharing is optional; a private archive is still fine */ }
  process.stdout.write(`${d.webViewLink || ''}\t${d.id}\n`);
} catch (e) {
  if (e.code === 'ENOENT') die('the gws command is not installed. It is the Google Workspace command line tool; see the README, section "Keys you need".');
  die(`gws upload failed: ${e.stderr || e.message}`);
}
