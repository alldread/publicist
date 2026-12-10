import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const tmp = (p = 'sm-test-') => fs.mkdtempSync(path.join(os.tmpdir(), p));

const KEYDIR = tmp('sm-stamp-');
export const STAMP_KEY_FILE = path.join(KEYDIR, 'review-stamp.key');
export const NO_ENV = path.join(os.tmpdir(), 'sm-no-such-env-file');
process.env.PUBLICIST_STAMP_KEY_FILE = STAMP_KEY_FILE;
process.env.PUBLICIST_ENV = NO_ENV;

export const cleanEnv = (extra = {}) => ({ PATH: process.env.PATH, HOME: process.env.HOME, PUBLICIST_ENV: NO_ENV, PUBLICIST_STAMP_KEY_FILE: STAMP_KEY_FILE, PUBLICIST_CACHE_DIR: tmp('sm-cache-'), ...extra });

export const runNode = (rel, args = [], env = {}) => spawnSync(process.execPath, [path.join(ROOT, rel), ...args], { encoding: 'utf8', env: cleanEnv(env), timeout: 60000 });

export async function makeGate({ items, approve = [], reject = [], stamped = true, mode = 'creative', content = 'x' }) {
  const dir = tmp('sm-gate-');
  for (const it of items) for (const a of it.assets || []) if (!/^https?:/.test(a)) fs.writeFileSync(path.join(dir, a), `${content}:${it.id}:${a}`);
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ mode, client: 'Alex Sample', dateline: 'test', creatives: items }));
  const picks = { mode, approved: approve.map(id => ({ id })), rejected: reject, fixes: [] };
  let sel = picks;
  if (stamped === true) { const { makeStamp } = await import('../approval.mjs'); sel = makeStamp(dir, picks); }
  else if (stamped === 'forged') sel = { ...picks, _submitted: { at: new Date().toISOString(), via: 'review-server' } };
  if (stamped !== null) fs.writeFileSync(path.join(dir, 'selections.json'), JSON.stringify(sel));
  return dir;
}
