import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { projectGet } from './env.mjs';

export const CONTRACTS = Object.freeze({
  posting: { builtin: ['buffer'], required: ['post'], optional: ['queue'] },
  newsletter: { builtin: ['beehiiv'], required: ['subscribe', 'enroll'], optional: ['live', 'check'] },
  storage: { builtin: ['supabase', 'local'], required: ['put'], optional: [] },
  transcription: { builtin: ['openai', 'groq', 'local', 'sidecar'], required: ['transcribe'], optional: [] },
});

const expandHome = (p) => String(p).replace(/^~(?=\/|$)/, os.homedir());

export function normalizeSpec(raw, kind, baseDir = process.cwd()) {
  const c = CONTRACTS[kind];
  if (!c) throw new Error(`unknown plug kind "${kind}" (${Object.keys(CONTRACTS).join(', ')})`);
  if (raw == null || raw === '') return null;
  const spec = typeof raw === 'string' ? (/\.(mjs|js|cjs)$/.test(raw) ? { module: raw } : { use: raw }) : { ...raw };
  if (spec.use != null && !c.builtin.includes(String(spec.use))) throw new Error(`connections.${kind}: "${spec.use}" is not built in (${c.builtin.join(', ')}); name a plug with { module: <file> } or { command: "<shell command>" }`);
  if (!spec.use && !spec.module && !spec.command) throw new Error(`connections.${kind} needs one of: a built in name (${c.builtin.join(', ')}), module: <file>, or command: "<shell command>"`);
  if (spec.module) spec.module = path.resolve(baseDir, expandHome(spec.module));
  return spec;
}

export function plugSpec(project, kind) {
  return normalizeSpec(projectGet(project, `connections.${kind}`), kind, project && project.dir);
}

export const isCustom = (spec) => Boolean(spec && !spec.use);

const optionsOf = (spec) => { const { use, module, command, timeout_s, ...rest } = spec || {}; return rest; };

export function runCommand(spec, kind, op, payload) {
  const ms = Math.max(1, Number(spec.timeout_s) || 300) * 1000;
  return new Promise((resolve) => {
    const child = spawn('/bin/sh', ['-c', spec.command], { env: { ...process.env, PUBLICIST_PLUG: kind, PUBLICIST_OP: op, PUBLICIST_PLUG_OPTIONS: JSON.stringify(optionsOf(spec)) }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), ms);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, why: e.message }); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const last = out.trim().split('\n').filter(Boolean).pop() || '';
      let parsed = null;
      try { parsed = JSON.parse(last); } catch {}
      if (code !== 0) return resolve({ ok: false, why: signal ? `timed out after ${ms / 1000}s` : (err.trim().split('\n').pop() || `exit ${code}`).slice(0, 300), ...(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}), exit: code });
      if (Array.isArray(parsed)) return resolve(parsed);
      resolve(parsed && typeof parsed === 'object' ? { ok: true, ...parsed } : { ok: true, raw: last });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(payload ?? {}));
  });
}

export async function loadPlug(spec, kind) {
  if (!isCustom(spec)) return null;
  const c = CONTRACTS[kind];
  const label = spec.module ? spec.module : `command "${spec.command}"`;
  const plug = { kind, label, spec, options: optionsOf(spec), has: {} };
  if (spec.command) {
    for (const op of [...c.required, ...c.optional]) plug[op] = (payload) => runCommand(spec, kind, op, payload);
    for (const op of [...c.required, ...c.optional]) plug.has[op] = true;
    return plug;
  }
  let mod;
  try { mod = await import(pathToFileURL(spec.module).href); }
  catch (e) { throw new Error(`connections.${kind}: could not load ${spec.module}: ${e.message}`); }
  const src = mod.default && typeof mod.default === 'object' ? { ...mod.default, ...mod } : mod;
  for (const op of [...c.required, ...c.optional]) {
    if (typeof src[op] !== 'function') { if (c.required.includes(op)) throw new Error(`connections.${kind}: ${spec.module} does not export ${op}()`); continue; }
    plug.has[op] = true;
    plug[op] = async (payload, extra = {}) => src[op](payload, { ...extra, options: plug.options, kind, op });
  }
  return plug;
}

export async function projectPlug(project, kind) {
  return loadPlug(plugSpec(project, kind), kind);
}

export async function checkPlug(spec, kind) {
  if (!spec) return { ok: true, what: `${kind}: built in default` };
  if (spec.use) return { ok: true, what: `${kind}: built in ${spec.use}` };
  try {
    const p = await loadPlug(spec, kind);
    const ops = Object.keys(p.has).filter((k) => p.has[k]);
    return { ok: true, what: `${kind}: plug ${p.label}${spec.module ? ` (exports ${ops.join(', ')})` : ''}` };
  } catch (e) { return { ok: false, what: e.message }; }
}
