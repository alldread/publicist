/**
 * gpu.mjs: the optional GPU box.
 *
 * The heavy jobs (cutouts with SAM 3 and CorridorKey, painted backgrounds, thumbnails' plates,
 * long video renders, training a writing model) want an NVIDIA card. Social Machine runs them on:
 *   - this computer, when COMFY_URL points at a local ComfyUI and GPU_HOST is empty, or
 *   - a second machine you reach over ssh (Windows or Linux), when GPU_HOST is set.
 * Everything else runs on a plain laptop, and modules that need the box say so and stop cleanly.
 *
 * Settings (env file):
 *   GPU_HOST       an ssh host alias from ~/.ssh/config (key login, no password prompt). Empty: no box.
 *   GPU_HOST_OS    windows | linux (default windows: commands run in PowerShell)
 *   GPU_WORKDIR    the folder on the box jobs work in, e.g. D:/SocialMachine or /home/me/social-machine
 *   COMFY_URL      ComfyUI's address as seen from THIS computer (default http://127.0.0.1:8188).
 *                  With GPU_HOST set and COMFY_URL empty, ComfyUI is reached through ssh instead.
 *   GPU_PYTHON     the python on the box that has torch (default: python)
 *
 * House rule kept from the original: one heavy job at a time. A job never kills someone else's
 * job; when the card is busy it exits and says why.
 */
import { spawn } from 'node:child_process';
import { getKey } from './env.mjs';

export function run(program, args, { input, timeout = 60000, env = process.env, cwd, quiet = false } = {}) {
  return new Promise((resolve) => {
    if (quiet) {
      const child = spawn(program, args, { env, cwd, stdio: 'ignore' });
      const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
      child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, stdout: '', stderr: String(e.message) }); });
      child.on('exit', (code) => { clearTimeout(timer); resolve({ code, stdout: '', stderr: '' }); });
      return;
    }
    const child = spawn(program, args, { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, timeout);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-8000); });
    child.stdin.on('error', () => {});
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(e.message), timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: timedOut ? -1 : code, stdout: stdout.trim(), stderr: stderr.trim(), timedOut }); });
    child.stdin.end(input);
  });
}

export const gpuHost = () => getKey('GPU_HOST');
export const gpuOs = () => (getKey('GPU_HOST_OS', 'windows').toLowerCase() === 'linux' ? 'linux' : 'windows');
export const gpuWorkdir = () => getKey('GPU_WORKDIR');
export const gpuPython = () => getKey('GPU_PYTHON', 'python');
export const hasGpuHost = () => Boolean(gpuHost());
export const hasComfy = () => Boolean(getKey('COMFY_URL') || gpuHost());

/** Run a command on the box (PowerShell on Windows, sh on Linux). Key login only, never prompts. */
export function gpuSsh(command, { timeout = 60000 } = {}) {
  const host = gpuHost();
  if (!host) return Promise.resolve({ code: -1, stdout: '', stderr: 'GPU_HOST is not set' });
  return run('ssh', ['-o', 'AddressFamily=inet', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', host, command], { timeout });
}

/** Copy files to or from the box with scp. remote paths use forward slashes. */
export function gpuCopyTo(localPath, remotePath, { timeout = 30 * 60000 } = {}) {
  return run('scp', ['-q', '-o', 'BatchMode=yes', localPath, `${gpuHost()}:${remotePath}`], { timeout });
}
export function gpuCopyFrom(remotePath, localPath, { timeout = 30 * 60000 } = {}) {
  return run('scp', ['-q', '-o', 'BatchMode=yes', `${gpuHost()}:${remotePath}`, localPath], { timeout });
}

export async function gpuReachable() {
  if (!hasGpuHost()) return false;
  const r = await gpuSsh(gpuOs() === 'windows' ? 'hostname' : 'hostname', { timeout: 20000 });
  return r.code === 0 && r.stdout.length > 0;
}

/** {util, usedMiB, freeMiB}: the busier of two samples two seconds apart. Local card when there is no box. */
export async function gpuState() {
  const q = 'nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.free --format=csv,noheader,nounits';
  const twice = gpuOs() === 'windows' ? `${q}; Start-Sleep 2; ${q}` : `${q}; sleep 2; ${q}`;
  const r = hasGpuHost() ? await gpuSsh(twice, { timeout: 30000 }) : await run('/bin/sh', ['-c', `${q}; sleep 2; ${q}`], { timeout: 30000 });
  if (r.code !== 0) return null;
  const rows = r.stdout.split('\n').map((l) => l.split(',').map((x) => Number(x.trim()))).filter((a) => a.length === 3 && a.every(Number.isFinite));
  if (!rows.length) return null;
  return { util: Math.max(...rows.map((a) => a[0])), usedMiB: Math.max(...rows.map((a) => a[1])), freeMiB: Math.min(...rows.map((a) => a[2])) };
}

/**
 * Talk to ComfyUI. Direct HTTP when COMFY_URL is set; otherwise through ssh + curl on the box.
 * comfy('GET', '/queue') -> parsed JSON or null.
 */
export async function comfy(method, route, body) {
  const direct = getKey('COMFY_URL');
  if (direct || !hasGpuHost()) {
    const base = (direct || 'http://127.0.0.1:8188').replace(/\/$/, '');
    try {
      const r = await fetch(base + route, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
      const t = await r.text();
      return t ? JSON.parse(t) : {};
    } catch { return null; }
  }
  const curl = gpuOs() === 'windows' ? 'curl.exe' : 'curl';
  const data = body ? ` -H "Content-Type: application/json" -d '${JSON.stringify(body).replace(/"/g, gpuOs() === 'windows' ? '\\"' : '"')}'` : '';
  const r = await gpuSsh(`${curl} -s -m 10 -X ${method}${data} http://127.0.0.1:8188${route}`, { timeout: 30000 });
  try { return JSON.parse(r.stdout); } catch { return null; }
}

export async function comfyQueue() {
  const j = await comfy('GET', '/queue');
  return j ? { running: (j.queue_running || []).length, pending: (j.queue_pending || []).length } : null;
}

/**
 * Can a job that needs `needMiB` of video memory start now? Returns {ok, reason, gpu}.
 * An idle ComfyUI is asked to let go of its models; a busy card means stop, never fight.
 */
export async function gpuFreeFor(needMiB, { log = () => {} } = {}) {
  if (hasGpuHost() && !(await gpuReachable())) return { ok: false, reason: `The GPU box (${gpuHost()}) is not reachable over ssh.` };
  const queue = await comfyQueue();
  if (queue && (queue.running || queue.pending)) return { ok: false, reason: `ComfyUI is busy (${queue.running} running, ${queue.pending} waiting).` };
  let gpu = await gpuState();
  if (!gpu) return { ok: false, reason: 'Could not read the GPU state (is nvidia-smi on the box?).' };
  if (gpu.util >= 40) return { ok: false, reason: `The GPU is busy with another job (${gpu.util}% in use).`, gpu };
  if (gpu.freeMiB < needMiB && queue) {
    log('asking the idle ComfyUI to release its models');
    await comfy('POST', '/free', { unload_models: true, free_memory: true });
    await new Promise((r) => setTimeout(r, 4000));
    gpu = (await gpuState()) || gpu;
  }
  if (gpu.freeMiB < needMiB) return { ok: false, reason: `The GPU has ${gpu.freeMiB} MiB free and this job needs about ${needMiB}.`, gpu };
  return { ok: true, reason: '', gpu };
}
