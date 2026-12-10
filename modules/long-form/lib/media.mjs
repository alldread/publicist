import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const OPS = path.join(path.dirname(new URL(import.meta.url).pathname), 'media-ops.mjs');

export function media(args, { onLine, timeout = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [OPS, ...args.map(String)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', buf = '';
    const timer = timeout ? setTimeout(() => c.kill('SIGTERM'), timeout) : null;
    c.stdout.on('data', (d) => {
      out += d;
      if (onLine) { buf += d; const lines = buf.split(/\r?\n/); buf = lines.pop(); for (const l of lines) if (l.trim()) onLine(l.trim()); }
    });
    c.stderr.on('data', (d) => { err = (err + d).slice(-8000); });
    c.on('error', (e) => { if (timer) clearTimeout(timer); reject(e); });
    c.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (onLine && buf.trim()) onLine(buf.trim());
      if (code === 0) resolve(out);
      else reject(new Error(`${args[0]}: ${err.trim().split('\n').pop() || `exit ${code}`}`.slice(0, 400)));
    });
  });
}

export const lastJSON = (out) => JSON.parse(String(out).trim().split('\n').pop());

export const exists = (p) => Boolean(p) && fs.existsSync(p);
export function mkdirs(...dirs) { for (const d of dirs.flat()) fs.mkdirSync(d, { recursive: true }); }
export function rmPaths(...paths) { for (const p of paths.flat().filter(Boolean)) fs.rmSync(p, { recursive: true, force: true }); }
