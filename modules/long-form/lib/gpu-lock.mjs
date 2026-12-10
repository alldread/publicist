// gpu-lock.mjs: one heavy job on the graphics card at a time.
//   - the lock is a folder, <cache>/gpu.lock (mkdir is atomic); owner.json inside says which process holds it
//   - a lock whose owner process is gone (a crash) is cleared; a live owner is always waited for, never stopped
//   - with a GPU box (GPU_HOST), the card itself is asked too (lib/gpu.mjs gpuFreeFor): a card busy with someone
//     else's work (a game, another program) means wait, never fight
// The box is optional. Without one, the steps that need a card say so and use their fallback.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cacheDir } from '../../../lib/env.mjs';
import { hasGpuHost, gpuFreeFor, comfyQueue, comfy } from '../../../lib/gpu.mjs';
import { progress, note } from './progress.mjs';

const LOCK = () => path.join(cacheDir(null), 'gpu.lock');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function owner() {
  try { const o = JSON.parse(fs.readFileSync(path.join(LOCK(), 'owner.json'), 'utf8')); if (o.pid) return o; } catch { /* none */ }
  return null;
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

let held = 0;
function release() {
  if (held <= 0) return;
  held = 0;
  try { if (owner()?.pid === process.pid) fs.rmSync(LOCK(), { recursive: true, force: true }); } catch { /* already gone */ }
}
process.on('exit', release);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { release(); process.exit(130); });

/** Take the GPU lock (waiting for other holders and, with a box, for a busy card), run fn, release. Re-entrant. */
export async function withGpu(label, fn, { pct = 0, maxWaitMin = 360, needMiB = 0 } = {}) {
  if (held > 0) { held++; try { return await fn(); } finally { held--; } }
  fs.mkdirSync(path.dirname(LOCK()), { recursive: true });
  const t0 = Date.now();
  let told = '';
  for (;;) {
    let ok = false;
    try {
      fs.mkdirSync(LOCK());
      fs.writeFileSync(path.join(LOCK(), 'owner.json'), JSON.stringify({ pid: process.pid, host: os.hostname(), label, at: new Date().toISOString() }));
      held = 1; ok = true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const o = owner();
      const age = (() => { try { return Date.now() - fs.statSync(LOCK()).mtimeMs; } catch { return 0; } })();
      if ((o && (!o.host || o.host === os.hostname()) && !alive(o.pid)) || (!o && age > 6 * 3600 * 1000)) {
        note(`clearing a GPU lock left by a finished process (${o ? o.pid : 'no owner'})`);
        fs.rmSync(LOCK(), { recursive: true, force: true });
        continue;
      }
      if (told !== 'lock') { progress(pct, 'Waiting for the graphics card, another job is using it'); told = 'lock'; }
    }
    if (ok && hasGpuHost() && needMiB) {
      const free = await gpuFreeFor(needMiB, { log: note });
      if (!free.ok) {
        release();
        if (told !== 'busy') { progress(pct, `Waiting for the graphics card: ${free.reason}`); told = 'busy'; }
        ok = false;
      }
    }
    if (ok) break;
    if (Date.now() - t0 > maxWaitMin * 60000) throw new Error(`waited ${maxWaitMin} minutes for the graphics card`);
    await sleep(15000);
  }
  try { return await fn(); } finally { release(); }
}

/** Ask an idle ComfyUI to let go of its models (only when its queue is empty; never touches a running job). */
export async function comfyFree() {
  const q = await comfyQueue();
  if (!q || q.running || q.pending) return false;
  await comfy('POST', '/free', { unload_models: true, free_memory: true });
  await sleep(3000);
  return true;
}
