// claude.mjs: one headless Claude call (claude -p), the way every planner in this module asks for its JSON.
// The model is always named: SOCIAL_MACHINE_MODEL in the env file, default opus. An unattended run never uses the
// account's default model by accident.
// For tests and replays: <NAME>_REPLAY=<file> (or SOCIAL_MACHINE_REPLAY=<file>) returns that file's text instead of
// calling the model, so a planner's checks can be run offline on a saved answer.
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { getKey } from '../../../lib/env.mjs';

export const model = () => getKey('SOCIAL_MACHINE_MODEL', 'opus');

export function claude(prompt, { label = 'the planner', timeoutMs = 20 * 60000, replay } = {}) {
  const file = (replay && process.env[replay]) || process.env.SOCIAL_MACHINE_REPLAY;
  if (file) return Promise.resolve(fs.readFileSync(file, 'utf8'));
  const bin = getKey('CLAUDE_BIN', 'claude');
  return new Promise((resolve, reject) => {
    const p = spawn(bin, ['-p', '--model', model(), '--output-format', 'text'], { cwd: os.homedir(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error(`${label} took over ${Math.round(timeoutMs / 60000)} minutes`)); }, timeoutMs);
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => { clearTimeout(timer); reject(new Error(`could not start claude (${e.message}); is Claude Code installed? Set CLAUDE_BIN if it is not on PATH`)); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`${label} stopped: ${(err || out).trim().split('\n').pop()?.slice(0, 200) || `exit ${code}`}`));
      resolve(out);
    });
    p.stdin.end(prompt);
  });
}

/** The first JSON value of a kind ('{' or '[') out of a model answer. */
export function parseJSONOut(text, open = '{') {
  const s = String(text);
  const close = open === '[' ? ']' : '}';
  const a = s.indexOf(open), b = s.lastIndexOf(close);
  if (a < 0 || b <= a) throw new Error(`the answer has no JSON ${open === '[' ? 'array' : 'object'}`);
  return JSON.parse(s.slice(a, b + 1));
}
