import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { getKey, clientSlug } from '../../../lib/env.mjs';
import { MODULES } from './job.mjs';

export const STUDIO = path.join(MODULES, 'studio');

let core;
export async function planCore() {
  if (core !== undefined) return core;
  const file = path.join(STUDIO, 'src', 'plan-core.js');
  try { core = fs.existsSync(file) ? await import(pathToFileURL(file).href) : null; } catch { core = null; }
  return core;
}

export function renderCommand() {
  const own = getKey('STUDIO_RENDER');
  if (own) return own;
  for (const f of ['render.mjs', 'scripts/render.mjs', 'cli.mjs']) if (fs.existsSync(path.join(STUDIO, f))) return path.join(STUDIO, f);
  return null;
}

export function studioProblem() {
  return renderCommand() ? '' : 'the studio module (modules/studio) is not installed, so there is nothing to render with';
}

export function studioRender(planFile, { composition, out, args = [], onLine, props = false } = {}) {
  const cmd = renderCommand();
  if (!cmd) return Promise.reject(new Error(studioProblem()));
  const client = clientSlug();
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [cmd, ...(props ? ['--props', planFile] : [planFile]), ...(composition ? ['--composition', composition] : []), ...(out ? ['--out', out] : []), ...(client ? ['--client', client] : []), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '', all = '';
    const feed = (d) => { for (const l of String(d).split('\n')) if (l.trim()) onLine?.(l.trim()); };
    c.stdout.on('data', (d) => { all += d; feed(d); });
    c.stderr.on('data', (d) => { err = (err + d).slice(-6000); feed(d); });
    c.on('error', (e) => reject(e));
    c.on('close', (code) => (code === 0 ? resolve(all + err) : reject(new Error(`the render stopped: ${(err.trim().split('\n').filter((l) => /error|problem|fail/i.test(l)).pop() || err.trim().split('\n').pop() || `exit ${code}`).slice(0, 300)}`))));
  });
}
