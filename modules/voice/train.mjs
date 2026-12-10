#!/usr/bin/env node
/**
 * train.mjs: train and serve the writing model on the GPU box (lib/gpu.mjs), or on this computer when it has the card.
 *
 *   plan     what will happen, where, and roughly how long (no network)
 *   setup    copy the training scripts to the box and build their Python environment (once, about 15 minutes)
 *   push     copy the dataset (corpus.mjs dataset) and settings.env to the box
 *   start    start training as a process of its own (survives the ssh session). Refuses when the card is busy.
 *   status   where training is: status.txt and the last lines of the log
 *   fetch    copy the training log and the perplexity check back (the adapter stays on the box)
 *   serve    start the model server on the box and a tunnel to it here; prints the VOICE_MODEL_URL to use
 *   stop     stop the tunnel and the server (frees the card)
 *
 * Box folder: GPU_WORKDIR/voice/<client>. Settings from brand.yaml voice.writing_model (base_model, epochs, rank,
 * lr, gguf_arch, port) and the env file (VOICE_LLAMA_SERVER, VOICE_BASE_GGUF: llama.cpp, optional).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, loadProject, projectGet, wantsHelp } from '../../lib/env.mjs';
import { hasGpuHost, gpuOs, gpuWorkdir, gpuSsh, gpuCopyTo, gpuCopyFrom, gpuFreeFor, gpuHost, run } from '../../lib/gpu.mjs';
import { dirs } from './corpus.mjs';
import { settings } from './model.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GPU_FILES = ['train.py', 'ppl.py', 'serve-hf.py', 'lora2gguf.py', 'setup.ps1', 'setup.sh', 'run-train.ps1', 'run-train.sh', 'serve.ps1', 'serve.sh', 'requirements-gpu.txt'];
export const NEED_MIB = { train: 20000, serve: 13000 };

/** The settings file the box scripts read (model names and numbers only, never a key). */
export function settingsEnv(project) {
  const wm = projectGet(project, 'voice.writing_model', {}) || {};
  const cfg = settings(project);
  const lines = {
    VOICE_BASE_MODEL: cfg.baseModel,
    VOICE_TEMPLATE: cfg.templateName,
    VOICE_EPOCHS: wm.epochs ?? 2,
    VOICE_RANK: wm.rank ?? 32,
    VOICE_LR: wm.lr ?? 1e-4,
    VOICE_GGUF_ARCH: wm.gguf_arch || 'qwen3',
    VOICE_PORT: wm.port ?? 8191,
    VOICE_LLAMA_SERVER: getKey('VOICE_LLAMA_SERVER'),
    VOICE_BASE_GGUF: getKey('VOICE_BASE_GGUF'),
  };
  return Object.entries(lines).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
}

/** Where the files live: on the box (remote) or in the local cache (no box). */
export function layout(project, { box = hasGpuHost(), os = gpuOs(), workdir = gpuWorkdir() } = {}) {
  if (!box) {
    const root = path.join(dirs(project).root, 'gpu');
    return { box: false, os: process.platform === 'win32' ? 'windows' : 'linux', root, join: (...p) => path.join(root, ...p) };
  }
  if (!workdir) throw new Error('GPU_HOST is set but GPU_WORKDIR is empty: name the folder on the box (env file)');
  const root = `${workdir.replace(/[\\/]+$/, '').replace(/\\/g, '/')}/voice/${project.slug}`;
  return { box: true, os, root, join: (...p) => [root, ...p].join('/') };
}

/** The command that starts a script as its own process (it outlives ssh). */
export function detachedCommand(L, script) {
  if (L.os === 'windows') {
    const file = L.join(script).replace(/\//g, '\\');
    return `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine='powershell -NoProfile -ExecutionPolicy Bypass -File "${file}"'} | Select-Object -ExpandProperty ProcessId`;
  }
  return `cd '${L.root}' && nohup setsid sh '${L.join(script)}' > /dev/null 2>&1 < /dev/null & echo $!`;
}

async function sh(L, command, timeout = 60000) {
  if (L.box) return gpuSsh(command, { timeout });
  return L.os === 'windows' ? run('powershell', ['-NoProfile', '-Command', command], { timeout }) : run('/bin/sh', ['-c', command], { timeout });
}
async function mkdirs(L, ...sub) {
  if (!L.box) { for (const s of sub) fs.mkdirSync(L.join(s), { recursive: true }); return; }
  const list = sub.map((s) => L.join(s));
  await gpuSsh(L.os === 'windows' ? `New-Item -ItemType Directory -Force ${list.map((p) => `'${p}'`).join(',')} | Out-Null` : `mkdir -p ${list.map((p) => `'${p}'`).join(' ')}`);
}
async function put(L, local, rel) {
  if (!L.box) { fs.mkdirSync(path.dirname(L.join(rel)), { recursive: true }); fs.copyFileSync(local, L.join(rel)); return; }
  const r = await gpuCopyTo(local, L.join(rel));
  if (r.code !== 0) throw new Error(`copy to the box failed: ${r.stderr}`);
}
async function get(L, rel, local) {
  if (!L.box) { if (fs.existsSync(L.join(rel))) fs.copyFileSync(L.join(rel), local); return fs.existsSync(local); }
  const r = await gpuCopyFrom(L.join(rel), local);
  return r.code === 0;
}
async function readRemote(L, rel, tail = 0) {
  if (!L.box) { if (!fs.existsSync(L.join(rel))) return ''; const t = fs.readFileSync(L.join(rel), 'utf8'); return tail ? t.split('\n').slice(-tail).join('\n') : t; }
  const p = L.join(rel);
  const r = await gpuSsh(L.os === 'windows' ? `if (Test-Path '${p}') { Get-Content '${p}' ${tail ? `-Tail ${tail}` : ''} }` : `[ -f '${p}' ] && ${tail ? `tail -n ${tail}` : 'cat'} '${p}'`);
  return r.stdout || '';
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (wantsHelp() || !cmd) { console.log('usage: train.mjs <plan|setup|push|start|status|fetch|serve|stop> --client <slug>'); process.exit(wantsHelp() ? 0 : 1); }
  const project = await loadProject();
  const D = dirs(project);
  const L = layout(project);
  const log = (m) => console.error(`[train] ${m}`);
  const where = L.box ? `the GPU box (${gpuHost()}, ${L.os}) in ${L.root}` : `this computer in ${L.root}`;
  const pidFile = path.join(D.root, 'tunnel.pid');
  const port = Number(projectGet(project, 'voice.writing_model.port', 8191));
  const localPort = Number(projectGet(project, 'voice.writing_model.local_port', 18191));

  if (cmd === 'plan') {
    const stats = (() => { try { return JSON.parse(fs.readFileSync(path.join(D.data, 'dataset-stats.json'), 'utf8')); } catch { return null; } })();
    console.log(`Training runs on ${where}.`);
    console.log(`Base model: ${settings(project).baseModel}. Needs about ${NEED_MIB.train / 1000} GB of free video memory to train, ${NEED_MIB.serve / 1000} GB to serve.`);
    if (stats) {
      const hours = (stats.approx_tokens / 1e6) * 2 * 0.4; // ~0.4 h per million tokens per epoch on a 24 GB card for a 14B model
      console.log(`Dataset: ${stats.train_examples} examples, about ${(stats.approx_tokens / 1e6).toFixed(1)} million tokens. Two epochs take roughly ${Math.max(0.3, hours).toFixed(1)} hours.`);
    } else console.log('No dataset yet: corpus.mjs collect, pairs, dataset first.');
    console.log('Steps: setup (once), push, start, status until "all done", fetch, then serve.');
    return;
  }
  if (cmd === 'setup') {
    await mkdirs(L, '', 'data', 'out', 'cache');
    for (const f of GPU_FILES) await put(L, path.join(HERE, 'gpu', f), f);
    log(`scripts copied to ${where}; building the Python environment (about 15 minutes, several GB of downloads)`);
    const r = L.os === 'windows'
      ? await sh(L, `powershell -NoProfile -ExecutionPolicy Bypass -File "${L.join('setup.ps1').replace(/\//g, '\\')}"`, 90 * 60000)
      : await sh(L, `sh '${L.join('setup.sh')}'`, 90 * 60000);
    console.log((r.stdout || '').split('\n').slice(-4).join('\n'));
    if (r.code !== 0 && !/setup done/.test(r.stdout)) throw new Error(`setup stopped: ${(r.stderr || '').split('\n').slice(-3).join(' ')}`);
    return;
  }
  if (cmd === 'push') {
    for (const f of ['train.jsonl', 'eval.jsonl']) if (!fs.existsSync(path.join(D.data, f))) throw new Error(`no ${f}: run corpus.mjs dataset first`);
    await mkdirs(L, 'data', 'out');
    for (const f of GPU_FILES) await put(L, path.join(HERE, 'gpu', f), f);
    for (const f of ['train.jsonl', 'eval.jsonl', 'ppl-input.jsonl']) if (fs.existsSync(path.join(D.data, f))) await put(L, path.join(D.data, f), `data/${f}`);
    const tmp = path.join(D.root, 'settings.env');
    fs.writeFileSync(tmp, settingsEnv(project));
    await put(L, tmp, 'settings.env');
    console.log(`dataset and settings copied to ${where}`);
    return;
  }
  if (cmd === 'start') {
    const free = await gpuFreeFor(NEED_MIB.train, { log });
    if (!free.ok) { console.log(`Not starting: ${free.reason}`); process.exit(2); }
    const r = await sh(L, detachedCommand(L, L.os === 'windows' ? 'run-train.ps1' : 'run-train.sh'));
    if (r.code !== 0) throw new Error(`could not start: ${r.stderr}`);
    console.log(`training started (process ${r.stdout.split('\n').pop()}). Check with: train.mjs status`);
    return;
  }
  if (cmd === 'status') {
    const st = await readRemote(L, 'out/status.txt');
    const tail = await readRemote(L, 'out/train.log', 6);
    console.log(st.trim() || 'not started');
    if (tail.trim()) console.log(`--- last lines of the log\n${tail.trim()}`);
    return;
  }
  if (cmd === 'fetch') {
    const out = path.join(D.root, 'out');
    fs.mkdirSync(out, { recursive: true });
    for (const f of ['train-log.json', 'ppl.json', 'status.txt']) if (await get(L, `out/${f}`, path.join(out, f))) log(`got ${f}`);
    try {
      const tl = JSON.parse(fs.readFileSync(path.join(out, 'train-log.json'), 'utf8'));
      const ev = tl.log_history.filter((h) => h.eval_loss != null);
      console.log(`trained in ${Math.round(tl.wall_s / 60)} min, peak ${tl.peak_vram_gb} GB; eval loss ${ev[0]?.eval_loss?.toFixed(3)} -> ${ev.at(-1)?.eval_loss?.toFixed(3)}`);
    } catch { console.log('no training log yet'); }
    try {
      const p = JSON.parse(fs.readFileSync(path.join(out, 'ppl.json'), 'utf8'));
      console.log(`perplexity on their held out words: base ${p.base.perplexity}, trained ${p.tuned.perplexity} (lower is closer to them)`);
    } catch { /* not run */ }
    return;
  }
  if (cmd === 'serve') {
    if (L.box) {
      const free = await gpuFreeFor(NEED_MIB.serve, { log });
      if (!free.ok) { console.log(`Not starting: ${free.reason}`); process.exit(2); }
    }
    const r = await sh(L, L.box ? detachedCommand(L, L.os === 'windows' ? 'serve.ps1' : 'serve.sh') : `nohup sh '${L.join('serve.sh')}' > '${L.join('out', 'serve.log')}' 2>&1 < /dev/null & echo $!`);
    if (r.code !== 0) throw new Error(`could not start the server: ${r.stderr}`);
    let url = `http://127.0.0.1:${port}`;
    if (L.box) {
      const child = spawn('/bin/sh', ['-c', `while true; do ssh -N -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=10 -o ServerAliveCountMax=3 -L ${localPort}:127.0.0.1:${port} '${gpuHost()}' 2>/dev/null; sleep 2; done`], { detached: true, stdio: 'ignore' });
      child.unref();
      fs.writeFileSync(pidFile, String(child.pid));
      url = `http://127.0.0.1:${localPort}`;
    }
    for (let i = 0; i < 120; i++) {
      try { const h = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) }); if (h.ok) { console.log(`up. Put this in the env file: VOICE_MODEL_URL=${url}`); return; } } catch { /* loading */ }
      await new Promise((res) => setTimeout(res, 3000));
    }
    console.log(`not answering after 6 minutes; check ${L.join('out', 'serve.log')} or run train.mjs stop`);
    process.exit(1);
  }
  if (cmd === 'stop') {
    if (fs.existsSync(pidFile)) {
      const pid = Number(fs.readFileSync(pidFile, 'utf8'));
      try { process.kill(-pid); } catch { try { process.kill(pid); } catch { /* gone */ } }
      fs.rmSync(pidFile, { force: true });
      log('tunnel stopped');
    }
    const r = L.os === 'windows'
      ? await sh(L, `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'serve-hf.py|voice-lora.gguf' -and $_.CommandLine -match '${project.slug}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; 'stopped'`)
      : await sh(L, `pkill -f '${L.root}/(serve-hf.py|out/voice-lora.gguf)' ; echo stopped`);
    console.log((r.stdout || '').trim() || 'stopped');
    return;
  }
  throw new Error(`unknown command "${cmd}"`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
