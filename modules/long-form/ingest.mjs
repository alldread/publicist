#!/usr/bin/env node
// ingest.mjs <job> --client <slug>: get to know the footage (step 1 of the long form run).
//   1. probe every file in the job's footage/ folder                                       -> probe.json
//   2. two or more cameras: line them up by their sound (lib/sync.mjs)                     -> sync.json
//   3. words with times, one transcript per sound source (a synced camera shares the reference camera's words):
//        box    faster-whisper large-v3 on the GPU box (GPU_HOST; pc/whisper_words.py runs there with GPU_PYTHON)
//        api    the Whisper API through scripts/transcribe-words.mjs (OPENAI_API_KEY, or GROQ_API_KEY)
//        local  faster-whisper on this computer (slow without a card; needs the faster-whisper package)
//      LONG_FORM_TRANSCRIBE=box|api|local picks one; the default is box when there is a box, else api, else local
//                                                                                          -> whisper/<file>.json
//   4. the um and pause marks: scripts/filler-words.py (the um finder, a CTC aligner) on a 16 kHz mono FLAC
//                                                                                          -> aligned/<file>.json
//   -> words.json [{word, start, end, file}] (aligned times) and marks.json {file: {fillers, flagged, pauses}}
// Resumes: every finished piece is kept and skipped on the next run. The FLAC is deleted once aligned.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { jobDir, footageDir, workDir, readJob, readJSON, writeJSON, SCRIPTS, MODULE } from './lib/job.mjs';
import { progress, phase, note, main, projectId } from './lib/progress.mjs';
import { media, mkdirs, rmPaths } from './lib/media.mjs';
import { findOffset, pcm16 } from './lib/sync.mjs';
import { getKey, pythonBin } from '../../lib/env.mjs';
import { hasGpuHost, gpuSsh, gpuOs, gpuWorkdir, gpuPython, gpuCopyTo, gpuCopyFrom } from '../../lib/gpu.mjs';
import { withGpu } from './lib/gpu-lock.mjs';

const id = await projectId();

function runLocal(prog, args, { onLine, timeout = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const c = spawn(prog, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '', buf = '', out = '';
    c.on('error', (e) => reject(new Error(e.code === 'ENOENT' ? `${path.basename(prog)} is not installed (run node scripts/doctor.mjs --install)` : e.message)));
    const t = timeout ? setTimeout(() => c.kill('SIGTERM'), timeout) : null;
    c.stdout.on('data', (d) => { out += d; buf += d; const l = buf.split('\n'); buf = l.pop(); if (onLine) l.forEach((x) => x.trim() && onLine(x.trim())); });
    c.stderr.on('data', (d) => { err = (err + d).slice(-6000); });
    c.on('close', (code) => { if (t) clearTimeout(t); code === 0 ? resolve(out) : reject(new Error(`${path.basename(args[0] || prog)}: ${err.trim().split('\n').pop() || `exit ${code}`}`)); });
  });
}

await main(async () => {
  readJob(id);
  const dir = jobDir(id);
  mkdirs(dir, workDir(id));

  // ---- 1. probe ----
  phase(0, 0.05);
  progress(0, 'Looking at the footage');
  const files = JSON.parse((await media(['probe', footageDir(id)])).trim().split('\n').pop());
  const usable = files.filter((f) => !f.bad && (f.audio || f.video));
  if (!usable.length) throw new Error(files.length ? 'none of the uploaded files could be read as video or audio' : 'there is no footage in the project yet');
  if (!usable.some((f) => f.audio)) throw new Error('the footage has no sound, so there is nothing to listen to');
  writeJSON(path.join(dir, 'probe.json'), files);
  progress(1, `Found ${usable.length} file${usable.length > 1 ? 's' : ''}, ${Math.round(usable.reduce((s, f) => s + f.dur, 0) / 60 * 10) / 10} minutes`);

  // ---- 2. line up cameras by sound ----
  phase(0.05, 0.15);
  const withAudio = usable.filter((f) => f.audio);
  // reference: the longest file with sound (ties: the bigger picture)
  const ref = [...withAudio].sort((a, b) => (b.dur - a.dur) || ((b.video ? b.video.w * b.video.h : 0) - (a.video ? a.video.w * a.video.h : 0)))[0];
  const syncFile = path.join(dir, 'sync.json');
  let sync = readJSON(syncFile, null);
  if (!sync || sync.ref !== ref.name || Object.keys(sync.files).length !== withAudio.length) {
    sync = { ref: ref.name, files: { [ref.name]: { offset: 0, confidence: null, synced: true, ref: true } } };
    const others = withAudio.filter((f) => f.name !== ref.name);
    if (others.length) {
      progress(0, 'Lining up the cameras by their sound');
      const SR = 8000, SECS = 900;
      const tmp = path.join(dir, 'sync-tmp'); fs.mkdirSync(tmp, { recursive: true });
      const pull = async (f) => {
        const local = path.join(tmp, `${f.name}.raw`);
        await media(['pcm', f.path, local, String(SR), String(SECS)]);
        const x = pcm16(fs.readFileSync(local)); fs.rmSync(local, { force: true });
        return x;
      };
      const a = await pull(ref);
      for (const [i, f] of others.entries()) {
        const b = await pull(f);
        const r = findOffset(a, b, SR, { maxLag: SECS });
        sync.files[f.name] = { offset: r.offset, confidence: r.confidence, synced: r.synced };
        note(`sync ${f.name} against ${ref.name}: offset ${r.offset}s, confidence ${r.confidence}${r.synced ? '' : ' (not the same moment: treated as its own source)'}`);
        progress((i + 1) / others.length, `Lined up ${i + 1} of ${others.length} other camera${others.length > 1 ? 's' : ''}`);
      }
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    writeJSON(syncFile, sync);
  }
  progress(1, 'Cameras lined up');

  // ---- 3. words with times ----
  phase(0.15, 0.6);
  const sources = withAudio.filter((f) => f.name === ref.name || !sync.files[f.name].synced);
  const wdir = path.join(dir, 'whisper'); fs.mkdirSync(wdir, { recursive: true });
  const engine = transcribeEngine();
  note(`transcribing with: ${engine}`);
  for (const [i, f] of sources.entries()) {
    const local = path.join(wdir, `${f.name}.json`);
    if (fs.existsSync(local)) continue;
    progress(i / sources.length, `Listening to ${f.name}`);
    const flac = path.join(dir, 'audio', `${f.name}.16k.flac`);
    fs.mkdirSync(path.dirname(flac), { recursive: true });
    if (!fs.existsSync(flac)) await media(['flac', f.path, flac]);
    const onProgress = (x) => progress((i + x) / sources.length, `Listening to ${f.name}`);
    if (engine === 'box') await withGpu(`listening to ${f.name}`, () => whisperOnBox(flac, local, onProgress), { pct: i / sources.length, needMiB: 6000 });
    else if (engine === 'api') writeJSON(local, { words: await whisperApi(flac) });
    else await whisperLocal(flac, local, onProgress);
    if (!fs.existsSync(local)) throw new Error(`the transcript of ${f.name} did not come back`);
    progress((i + 1) / sources.length, `Listened to ${i + 1} of ${sources.length}`);
  }

  // ---- 4. um and pause marks ----
  phase(0.6, 1);
  const adir = path.join(dir, 'aligned'); fs.mkdirSync(adir, { recursive: true });
  const words = [], marks = {};
  for (const [i, f] of sources.entries()) {
    const out = path.join(adir, `${f.name}.json`);
    const wh = readJSON(path.join(wdir, `${f.name}.json`));
    if (!wh.words.length) { note(`${f.name}: no speech heard`); marks[f.name] = { fillers: [], flagged: [], pauses: [] }; continue; }
    if (!fs.existsSync(out)) {
      progress(i / sources.length, `Finding the ums in ${f.name}`);
      const flac = path.join(dir, 'audio', `${f.name}.16k.flac`);
      if (!fs.existsSync(flac)) await media(['flac', f.path, flac]);
      const wfile = path.join(adir, `${f.name}.whisper-words.json`);
      fs.writeFileSync(wfile, JSON.stringify(wh.words.map((w) => ({ word: w.word, start: w.start, end: w.end }))));
      await runLocal(pythonBin(), [path.join(SCRIPTS, 'filler-words.py'), '--audio', flac, '--words', wfile, '--out', out], { onLine: (l) => note(l) });
      fs.rmSync(flac, { force: true }); fs.rmSync(wfile, { force: true });
    }
    const al = readJSON(out);
    // aligned words keep whisper's text and order; a word the aligner could not place keeps whisper's own times
    al.words.forEach((w, k) => words.push({ word: String(w.word).trim(), start: +Number(w.start).toFixed(3), end: +Number(w.end).toFixed(3), file: f.name, ...(w.aligned === false ? { unaligned: true } : {}) }));
    const fw = words.filter((w) => w.file === f.name);
    repairOrder(fw);
    const pauses = [];
    for (let k = 1; k < fw.length; k++) if (fw[k].start - fw[k - 1].end >= 0.3) pauses.push([+fw[k - 1].end.toFixed(3), +fw[k].start.toFixed(3)]);
    marks[f.name] = {
      fillers: al.fillers.filter((x) => x.action === 'cut').map((x) => ({ start: x.start, end: x.end, kind: x.kind, said: x.decoded || '' })),
      flagged: al.fillers.filter((x) => x.action !== 'cut').map((x) => ({ start: x.start, end: x.end, kind: x.kind, said: x.decoded || '' })),
      pauses, stats: al.stats,
    };
    progress((i + 1) / sources.length, `Marked the ums in ${i + 1} of ${sources.length}`);
  }
  rmPaths(path.join(dir, 'audio'));
  writeJSON(path.join(dir, 'words.json'), words);
  writeJSON(path.join(dir, 'marks.json'), marks);
  const um = Object.values(marks).reduce((s, m) => s + m.fillers.length, 0);
  progress(1, `Heard ${words.length} words, found ${um} ums to cut`);
});

// the aligner now and then places a word before the one ahead of it (three in a 14 minute take). Whisper's
// order is right, so a word that starts before the previous one ends moves into the gap after it, keeping its length
// when the gap allows. Every later step expects the starts to climb.
export function repairOrder(fw) {
  let fixed = 0;
  for (let k = 1; k < fw.length; k++) {
    const prev = fw[k - 1], w = fw[k], next = fw[k + 1];
    if (w.start >= prev.start && w.start >= prev.end - 0.05) continue;
    const len = Math.max(0.05, w.end - w.start);
    const start = +prev.end.toFixed(3);
    const room = next && next.start > start ? next.start - start : len;
    w.start = start; w.end = +(start + Math.max(0.05, Math.min(len, room))).toFixed(3); w.reordered = true; fixed++;
  }
  if (fixed) note(`put ${fixed} misplaced word(s) back in order`);
  return fixed;
}

// ---- the three ways to get words ----
export function transcribeEngine() {
  const want = getKey('LONG_FORM_TRANSCRIBE');
  if (['box', 'api', 'local'].includes(want)) return want;
  if (hasGpuHost() && gpuWorkdir()) return 'box';
  if (getKey('OPENAI_API_KEY') || getKey('GROQ_API_KEY')) return 'api';
  return 'local';
}

/** faster-whisper large-v3 on the GPU box: the FLAC goes over, the words come back. */
async function whisperOnBox(flac, local, onProgress) {
  const W = `${gpuWorkdir().replace(/\\/g, '/').replace(/\/$/, '')}/long-form`;
  const name = path.basename(flac);
  await gpuSsh(gpuOs() === 'windows' ? `New-Item -ItemType Directory -Force -Path '${W}' | Out-Null` : `mkdir -p '${W}'`);
  for (const [from, to] of [[path.join(MODULE, 'pc', 'whisper_words.py'), `${W}/whisper_words.py`], [flac, `${W}/${name}`]]) {
    const r = await gpuCopyTo(from, to);
    if (r.code !== 0) throw new Error(`could not copy ${path.basename(from)} to the GPU box: ${r.stderr.split('\n').pop()}`);
  }
  const cmd = `${gpuPython()} '${W}/whisper_words.py' '${W}/${name}' '${W}/${name}.json'`;
  const r = await gpuSsh(cmd, { timeout: 4 * 3600 * 1000 });
  const m = [...String(r.stdout).matchAll(/PROGRESS ([\d.]+)/g)].pop();
  if (m) onProgress(Number(m[1]));
  if (r.code !== 0) throw new Error(`whisper on the GPU box: ${(r.stderr || r.stdout).trim().split('\n').pop()}`);
  const back = await gpuCopyFrom(`${W}/${name}.json`, local);
  if (back.code !== 0) throw new Error(`could not copy the transcript back: ${back.stderr.split('\n').pop()}`);
  await gpuSsh(gpuOs() === 'windows' ? `Remove-Item -Force '${W}/${name}', '${W}/${name}.json'` : `rm -f '${W}/${name}' '${W}/${name}.json'`);
}

/** The Whisper API (the repo's transcribe-words.mjs). */
async function whisperApi(flac) {
  const out = await runLocal(process.execPath, [path.join(SCRIPTS, 'transcribe-words.mjs'), flac]);
  const words = JSON.parse(String(out).trim().split('\n').pop());
  return words.map((w) => ({ word: String(w.word).trim(), start: Number(w.start), end: Number(w.end) })).filter((w) => w.word);
}

/** faster-whisper on this computer (the same script the box runs). */
async function whisperLocal(flac, local, onProgress) {
  await runLocal(pythonBin(), [path.join(MODULE, 'pc', 'whisper_words.py'), flac, local, '--device', 'auto'], { onLine: (l) => { const m = l.match(/^PROGRESS ([\d.]+)/); if (m) onProgress(Number(m[1])); } });
}
