/**
 * claude.mjs: one cold, tool free model call, used by the AI test (does a plain model already
 * answer this?) and by the script writer.
 *
 *   await askClaude({ prompt, system, model, timeoutMs })  -> the reply text
 *
 * The model is named every time: the caller's model, else PUBLICIST_MODEL, else "opus"
 * (cheap checks pass model: 'sonnet'). The call runs Claude Code in print mode with no tools,
 * so a page it reads cannot make it do anything.
 *
 * Tests never call a model: SM_CLAUDE_FAKE=<file.json> returns canned replies instead.
 * The file is { "replies": ["first reply", "second reply", ...] } (used in order, the last one
 * repeats) or { "match": [{ "when": "regex", "reply": "..." }], "default": "..." }.
 */
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { getKey } from '../../../lib/env.mjs';

let fakeCursor = 0;
export function resetFake() { fakeCursor = 0; }

function fakeReply(prompt, system) {
  const spec = JSON.parse(fs.readFileSync(process.env.SM_CLAUDE_FAKE, 'utf8'));
  if (Array.isArray(spec.replies)) {
    const r = spec.replies[Math.min(fakeCursor, spec.replies.length - 1)];
    fakeCursor++;
    return r;
  }
  for (const m of spec.match || []) if (new RegExp(m.when, 'i').test(`${system || ''}\n${prompt}`)) return m.reply;
  return spec.default ?? '';
}

export function claudeBin() { return getKey('CLAUDE_BIN', 'claude'); }
export function defaultModel() { return getKey('PUBLICIST_MODEL', 'opus'); }

/** cold: true also drops CLAUDE.md, skills, hooks, plugins and MCP servers, so the model answers like a plain chat (the AI test needs that). */
export async function askClaude({ prompt, system = '', model, cold = false, timeoutMs = 5 * 60000 } = {}) {
  if (process.env.SM_CLAUDE_FAKE) return fakeReply(prompt, system);
  const m = model || defaultModel();
  const args = ['-p', '--model', m, '--tools', '', '--output-format', 'text'];
  // cold: without these the user's own settings (auto mode, hooks) leak in and the "plain" model
  // sometimes answers like an agent ("I'll check the folder") instead of like a chat
  if (cold) args.push('--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands', '--permission-mode', 'manual', '--setting-sources', '');
  if (system) args.push('--system-prompt', system);
  return new Promise((resolve, reject) => {
    // a run started inside a Claude Code session inherits its session variables; drop them
    const env = { ...process.env };
    if (cold) for (const k of Object.keys(env)) if (k.startsWith('CLAUDE_CODE_') || k === 'CLAUDECODE') delete env[k];
    const child = spawn(claudeBin(), args, { stdio: ['pipe', 'pipe', 'pipe'], env, cwd: cold ? os.tmpdir() : process.cwd() });
    let out = ''; let err = '';
    const t = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`model call timed out after ${Math.round(timeoutMs / 1000)}s`)); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(t); reject(new Error(`could not start "${claudeBin()}": ${e.message}. Install Claude Code or set CLAUDE_BIN.`)); });
    child.on('close', (code) => {
      clearTimeout(t);
      if (code !== 0) reject(new Error(`model call failed (${code}): ${err.trim().slice(0, 300)}`));
      else resolve(out.trim());
    });
    child.stdin.end(prompt);
  });
}

export function claude(prompt, { label = 'the planner', timeoutMs = 20 * 60000, replay } = {}) {
  const file = (replay && process.env[replay]) || process.env.PUBLICIST_REPLAY;
  if (file) return Promise.resolve(fs.readFileSync(file, 'utf8'));
  return new Promise((resolve, reject) => {
    const p = spawn(claudeBin(), ['-p', '--model', defaultModel(), '--output-format', 'text'], { cwd: os.homedir(), stdio: ['pipe', 'pipe', 'pipe'] });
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

/** Pull the first JSON object or array out of a model reply (it may wrap it in prose or a code fence). */
export function parseModelJson(text) {
  const s = String(text || '');
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : s;
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error('no JSON in the reply');
  const open = body[start]; const close = open === '{' ? '}' : ']';
  let depth = 0; let inStr = false; let escp = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inStr) { if (escp) escp = false; else if (c === '\\') escp = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close) { depth--; if (depth === 0) return JSON.parse(body.slice(start, i + 1)); }
  }
  throw new Error('the JSON in the reply is cut off');
}
