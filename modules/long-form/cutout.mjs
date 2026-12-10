#!/usr/bin/env node
// cutout.mjs <job> --client <slug>: the bases and the speaker's cutout (step 3 of the long form run).
//   1. where the face is in each source (scripts/facecrop.py on five small frames)                     -> faces.json
//   2. one base per video, cut from the kept segments at 30 fps on this computer: the YouTube video at 1920x1080, each
//      short at its look's size (the stage looks take 1620x1920 from a full width camera, stage.srcW). Two synced
//      cameras: a plain look's YouTube video switches angle at each real cut (lib/segments assignCameras)  -> bases.json
//   3. stage looks only (studio, loft, gallery, paper, ink, split):
//      a. one clean plate of the room per camera, cropped to each base (cutout/lib/plate.mjs roomPlate: Qwen Image
//         edit through ComfyUI on the GPU box, else an OpenCV fill on this computer)                         -> work/plates/
//      b. per base, in 30 s chunks: the matte (cutout/lib/matte.mjs: SAM 3 through ComfyUI, else MediaPipe here), then
//         optionally CorridorKey on the GPU box with that matte as its hint (CORRIDORKEY_PYTHON set; brand.yaml
//         long_form.cutout.corridorkey: intro | all | off). Each chunk becomes a VP9 webm with alpha; the chunks are
//         joined per base                                                                                    -> cutout.json
// Looks without a cutout (fullframe, letterbox) stop after step 2. Resumes chunk by chunk.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { jobDir, workDir, readJob, readJSON, writeJSON, SCRIPTS, MODULES, CUTOUT_LOOKS } from './lib/job.mjs';
import { progress, phase, note, main, projectId } from './lib/progress.mjs';
import { media, mkdirs, rmPaths } from './lib/media.mjs';
import { withGpu, comfyFree } from './lib/gpu-lock.mjs';
import { assignCameras, chunkFrames } from './lib/segments.mjs';
import { baseSize, cropFor, faceInFrame } from './lib/frame.mjs';
import { loadSettings } from './lib/settings.mjs';
import { getKey, pythonBin, tool } from '../../lib/env.mjs';
import { hasGpuHost, gpuSsh, gpuOs, gpuWorkdir, gpuCopyTo, gpuCopyFrom } from '../../lib/gpu.mjs';

const { matteVideo } = await import(path.join(MODULES, 'cutout', 'lib', 'matte.mjs'));
const { roomPlate } = await import(path.join(MODULES, 'cutout', 'lib', 'plate.mjs'));
const { comfyProblem } = await import(path.join(MODULES, 'cutout', 'lib', 'comfy.mjs'));

const id = await projectId();
const CHUNK = 900;   // 30 s at 30 fps: SAM and CorridorKey hold a chunk in memory
const sha = (x) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 8);
const exists = (f) => fs.existsSync(f) && fs.statSync(f).size > 0;

await main(async () => {
  const proj = readJob(id);
  const settings = await loadSettings();
  const dir = jobDir(id), W = workDir(id);
  const probe = readJSON(path.join(dir, 'probe.json'));
  const sync = readJSON(path.join(dir, 'sync.json'));
  const long = readJSON(path.join(dir, 'edit.long.json'));
  const shorts = readJSON(path.join(dir, 'edit.shorts.json'));
  const needCut = CUTOUT_LOOKS.has(proj.look);
  mkdirs(W, path.join(W, 'cut'));
  const info = Object.fromEntries(probe.filter((f) => !f.bad).map((f) => [f.name, f]));
  const camsOf = (file) => {
    if (file !== sync.ref) return [file];
    return [sync.ref, ...Object.entries(sync.files).filter(([n, s]) => n !== sync.ref && s.synced && info[n]?.video).map(([n]) => n)];
  };

  // ---- 1. faces ----
  phase(0, 0.08);
  const facesFile = path.join(dir, 'faces.json');
  const faces = readJSON(facesFile, {});
  const used = [...new Set([...long.segments, ...shorts.flatMap((s) => s.src)].flatMap((g) => camsOf(g.file)))].filter((n) => info[n]?.video);
  if (!used.length) throw new Error('the footage has no picture to cut');
  for (const [i, name] of used.entries()) {
    if (faces[name]) continue;
    progress(i / used.length, 'Finding the face in the footage');
    const gdir = path.join(W, `faces-${i}`);
    await media(['grab', info[name].path, gdir, '5']);
    const jpgs = fs.readdirSync(gdir).filter((f) => f.endsWith('.jpg')).map((f) => path.join(gdir, f));
    // facecrop.py (YuNet): the crop centre, and with --debug every face it kept; the speaker = the kept faces near that centre
    let fc = null, boxes = [];
    try {
      const r = spawnSync(pythonBin(), [path.join(SCRIPTS, 'facecrop.py'), '--aspect', '9:16', '--debug', ...jpgs], { encoding: 'utf8' });
      fc = JSON.parse(r.stdout.trim().split('\n').pop());
      boxes = [...r.stderr.matchAll(/face cx=(\d+) cy=(\d+) w=(\d+) h=(\d+)(?!.*dropped)/g)].map((m) => m.slice(1, 5).map(Number));
    } catch { note(`no face found in ${name}; using the middle of the frame`); }
    const { w: SW, h: SH } = info[name].video;
    const mid = fc && fc.face ? fc.x + fc.w / 2 : SW / 2;
    const near = boxes.filter((b) => Math.abs(b[0] - mid) < SW * 0.12);
    const med = (k) => { const v = near.map((b) => b[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
    faces[name] = near.length
      ? { x: med(0), y: med(1), w: med(2), h: med(3), found: true }
      : { x: mid, y: SH * 0.4, w: SH * 0.2, h: SH * 0.26, found: false };
    rmPaths(gdir);
    writeJSON(facesFile, faces);
  }
  progress(1, 'Found the face');

  // ---- 2. bases ----
  phase(0.08, needCut ? 0.25 : 1);
  const jobs = [{ name: 'long', kind: 'long', segs: long.segments }, ...shorts.map((s) => ({ name: `short${s.n}`, kind: 'short', segs: s.src }))];
  const basesFile = path.join(dir, 'bases.json');
  const bases = readJSON(basesFile, {});
  for (const [i, job] of jobs.entries()) {
    const size = baseSize(proj.look, job.kind);
    // a plain look's YouTube video switches camera at real cuts; cutout looks and shorts stay on one camera
    const multi = job.kind === 'long' && !needCut;
    let segs = job.segs;
    if (multi) {
      const cams = camsOf(sync.ref);
      segs = cams.length > 1 ? assignCameras(segs, cams, { minShot: 4 }) : segs.map((g) => ({ ...g, cam: g.file }));
    }
    const spec = {
      v: 2, w: size.w, h: size.h, fps: 30, crf: 12,
      segments: segs.map((g) => {
        let cam = g.cam || g.file;
        const off = cam === g.file ? 0 : (sync.files[cam]?.offset || 0);
        let vsrc = g.src0 - off;   // a sound at t in camera B is at t + offset in the reference
        if (vsrc < 0 || vsrc + g.frames / 30 > info[cam].dur) { cam = g.file; vsrc = g.src0; }
        const crop = cropFor(info[cam].video, size, faces[cam]);
        return { file: info[cam].path, src0: +vsrc.toFixed(4), frames: g.frames, vf: crop.vf, audioFile: info[g.file].path, audioSrc0: g.src0 };
      }),
    };
    const hash = sha(spec);
    const base = path.join(W, `base.${job.name}.${hash}.mp4`);
    const refCam = (segs[0].cam || segs[0].file);
    const crop = cropFor(info[refCam].video, size, faces[refCam]);
    const fif = faceInFrame(crop, size, faces[refCam], size.srcW ? 1080 : size.w);
    if (bases[job.name]?.hash === hash && exists(base)) { bases[job.name].face = fif; writeJSON(basesFile, bases); continue; }
    spec.out = base;
    const specFile = writeJSON(path.join(W, `base.${job.name}.spec.json`), spec);
    const label = job.kind === 'long' ? 'the YouTube video' : `short ${job.name.slice(5)}`;
    progress(i / jobs.length, `Cutting ${label} from the footage`);
    await media(['base', specFile], { onLine: (l) => {
      const m = l.match(/^PIECE (\d+) (\d+)/);
      if (m) progress((i + Number(m[1]) / Number(m[2])) / jobs.length, `Cutting ${label}: piece ${m[1]} of ${m[2]}`);
    } });
    if (!exists(base)) throw new Error(`the ${label} base was not made`);
    // the previous version of this base (a redo) and its cutout are ours to clear
    if (bases[job.name]?.file && bases[job.name].file !== base) rmPaths(bases[job.name].file, bases[job.name].file.replace(/\.mp4$/, '.cutout.webm'));
    const frames = spec.segments.reduce((s, g) => s + g.frames, 0);
    const made = Number((await media(['count', base])).trim().split('\n').pop());
    if (made !== frames) throw new Error(`the ${label} base came out ${made} frames long, ${frames} were planned`);
    bases[job.name] = { file: base, hash, w: size.w, h: size.h, srcW: size.srcW || null, frames, duration: +(frames / 30).toFixed(3), cams: [...new Set(spec.segments.map((g) => path.basename(g.file)))], crop: { cw: crop.cw, ch: crop.ch, cx: crop.cx, cy: crop.cy, mode: crop.mode, src: refCam }, face: fif };
    writeJSON(basesFile, bases);
  }
  // drop bases of shorts that are no longer in the plan
  for (const k of Object.keys(bases)) if (!jobs.some((j) => j.name === k)) delete bases[k];
  writeJSON(basesFile, bases);
  progress(1, 'Every video is cut');
  if (!needCut) { writeJSON(path.join(dir, 'cutout.json'), { look: proj.look, cutout: false }); return; }

  // which engines this run uses (said once, so the log explains a slow or a soft cutout)
  const engine = getKey('CUTOUT_ENGINE', settings.cutout.engine || 'auto');   // auto | sam | local
  const comfyIssue = await comfyProblem();
  const useSam = engine === 'sam' || (engine === 'auto' && !comfyIssue);
  if (engine === 'sam' && comfyIssue) throw new Error(`the SAM cutout needs ComfyUI: ${comfyIssue}`);
  const ckMode = getKey('LONG_FORM_CK', settings.cutout.corridorkey || 'intro');   // intro | all | off
  const useCk = ckMode !== 'off' && hasGpuHost() && Boolean(getKey('CORRIDORKEY_PYTHON')) && Boolean(gpuWorkdir());
  note(`cutout: ${useSam ? 'SAM 3 on the GPU box' : 'MediaPipe on this computer'}${useCk ? `, CorridorKey (${ckMode})` : ''}`);

  // ---- 3a. one clean plate of the room per camera, cropped to each base ----
  phase(0.25, 0.32);
  const pdir = path.join(W, 'plates'); fs.mkdirSync(pdir, { recursive: true });
  const cutFile = path.join(dir, 'cutout.json');
  const cut = readJSON(cutFile, { look: proj.look, cutout: true, plates: {}, mattes: {} });
  cut.look = proj.look; cut.cutout = true; cut.engine = useSam ? 'sam' : 'local'; cut.corridorkey = useCk ? ckMode : 'off';
  const plateCams = [...new Set(Object.values(bases).map((b) => b.crop.src))];
  for (const [i, cam] of plateCams.entries()) {
    const full = path.join(pdir, `room.${cam}.png`);
    if (exists(full)) continue;
    progress(i / plateCams.length, 'Painting the empty room behind the speaker');
    const src = path.join(pdir, `src.${cam}.jpg`);
    await media(['still', info[cam].path, src, String(Math.min(info[cam].dur / 2, 8).toFixed(2))]);
    let mask = null;
    if (!useSam) {   // the local fill needs to know where the person is: one MediaPipe frame
      const clip = path.join(pdir, `src.${cam}.mp4`), m = path.join(pdir, `src.${cam}.alpha.mp4`);
      execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-loop', '1', '-i', src, '-t', '0.2', '-r', '30', '-pix_fmt', 'yuv420p', clip]);
      await matteVideo(clip, m, { engine: 'local' });
      mask = path.join(pdir, `src.${cam}.mask.png`);
      execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-i', m, '-frames:v', '1', '-vf', 'format=gray', mask]);
      rmPaths(clip, m);
    }
    const paint = () => roomPlate(src, full, { mask, engine: useSam ? 'auto' : 'local', log: note });
    const r = useSam ? await withGpu('painting the empty room', paint, { pct: 0.25, needMiB: 12000 }) : await paint();
    note(`room plate for ${cam}: ${r.engine}`);
    if (!exists(full)) throw new Error('the empty room picture was not made');
  }
  for (const [name, b] of Object.entries(bases)) {
    const local = path.join(pdir, `plate.${name}.${b.hash}.png`);
    if (!exists(local)) {
      const full = path.join(pdir, `room.${b.crop.src}.png`);
      const [pw, ph] = execFileSync(tool('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', full], { encoding: 'utf8' }).trim().split(',').map(Number);
      const { w: SW, h: SH } = info[b.crop.src].video, sx = pw / SW, sy = ph / SH;
      const vf = b.crop.mode === 'crop' ? `crop=${Math.round(b.crop.cw * sx)}:${Math.round(b.crop.ch * sy)}:${Math.round(b.crop.cx * sx)}:${Math.round(b.crop.cy * sy)},scale=${b.w}:${b.h}:flags=lanczos` : `scale=${b.w}:${b.h}:force_original_aspect_ratio=increase,crop=${b.w}:${b.h}`;
      execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-i', full, '-vf', vf, local]);
      for (const old of fs.readdirSync(pdir).filter((f) => f.startsWith(`plate.${name}.`) && f !== path.basename(local))) fs.rmSync(path.join(pdir, old));
    }
    cut.plates[name] = { file: local };
  }
  writeJSON(cutFile, cut);

  // ---- 3b. the matte, then CorridorKey with the matte as its hint, chunk by chunk ----
  phase(0.32, 1);
  const total = Object.values(bases).reduce((s, b) => s + b.frames, 0);
  let doneF = 0, ckReady = false;
  for (const [name, b] of Object.entries(bases)) {
    const webm = b.file.replace(/\.mp4$/, '.cutout.webm');
    if (cut.mattes[name]?.file === webm && exists(webm)) { doneF += b.frames; continue; }
    const label = name === 'long' ? 'the YouTube video' : `short ${name.slice(5)}`;
    const stem = `${name}.${b.hash}`;
    const parts = [];
    const chunks = chunkFrames(b.frames, CHUNK);
    for (const [k, [f0, f1]] of chunks.entries()) {
      const n = f1 - f0, part = path.join(W, 'cut', `${stem}.c${k}.webm`);
      parts.push(part);
      if (exists(part)) { doneF += n; continue; }
      const at = (x) => progress((doneF + x * n) / total, `Cutting out the speaker: ${label}${chunks.length > 1 ? `, part ${k + 1} of ${chunks.length}` : ''}`);
      const clip = path.join(W, 'cut', `${stem}.c${k}.mp4`), alpha = path.join(W, 'cut', `${stem}.c${k}.alpha.mp4`);
      if (!exists(clip)) await media(['cutpart', b.file, clip, String(f0), String(n)]);
      at(0.05);
      if (!exists(alpha)) {
        const m = () => matteVideo(clip, alpha, { engine: useSam ? 'sam' : 'local', subject: settings.cutout.subject, log: note });
        const r = useSam ? await withGpu(`cutting out the speaker (${label})`, m, { pct: doneF / total, needMiB: 10000 }) : await m();
        if (r.empty) note(`${label} part ${k + 1}: ${r.empty} frame(s) with nobody found`);
      }
      at(0.3);
      // fast mode (intro): CorridorKey only on the long video's first part, where the intro puts the speaker on a dark
      // stage; after that they sit on a plate of their own room, so the matte alone hides its edge
      const ckHere = useCk && (ckMode === 'all' || (name === 'long' && k === 0));
      if (ckHere) {
        if (!ckReady) { await ckSetup(); ckReady = true; }
        await withGpu(`CorridorKey (${label})`, async () => { await comfyFree(); await ckChunk(clip, alpha, part, (l) => note(`CorridorKey: ${l}`)); }, { pct: doneF / total, needMiB: 16000 });
        if (fs.existsSync(`${part}.fallback`)) { cut.fallback = [...new Set([...(cut.fallback || []), `${stem}.c${k}`])]; rmPaths(`${part}.fallback`); }
      } else {
        await media(['merge', clip, alpha, part]);
      }
      if (!exists(part)) throw new Error(`the cutout of ${label} part ${k + 1} was not made`);
      rmPaths(clip, alpha);
      doneF += n;
      writeJSON(cutFile, cut);
    }
    if (parts.length === 1) fs.renameSync(parts[0], webm);
    else { await media(['concat', webm, ...parts]); rmPaths(...parts); }
    cut.mattes[name] = { file: webm, frames: b.frames };
    writeJSON(cutFile, cut);
  }
  progress(1, 'The speaker is cut out');
});

// ---- CorridorKey on the GPU box (optional) ----
const boxDir = () => `${gpuWorkdir().replace(/\\/g, '/').replace(/\/$/, '')}/long-form/ck`;
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

async function ckSetup() {
  const D = boxDir();
  const r0 = await gpuSsh(gpuOs() === 'windows' ? `New-Item -ItemType Directory -Force -Path ${q(D)} | Out-Null` : `mkdir -p ${q(D)}`);
  if (r0.code !== 0) throw new Error(`could not reach the GPU box for CorridorKey: ${r0.stderr.split('\n').pop()}`);
  for (const f of ['ck_chunk.py', 'ck_render.py', 'ck_cutout_any.py']) {
    const r = await gpuCopyTo(path.join(MODULES, 'cutout', 'gpu', f), `${D}/${f}`);
    if (r.code !== 0) throw new Error(`could not copy ${f} to the GPU box: ${r.stderr.split('\n').pop()}`);
  }
}

async function ckChunk(clip, alpha, out, log) {
  const D = boxDir(), stem = path.basename(clip, '.mp4');
  for (const [from, to] of [[clip, `${D}/${stem}.mp4`], [alpha, `${D}/${stem}.alpha.mp4`]]) {
    const r = await gpuCopyTo(from, to);
    if (r.code !== 0) throw new Error(`could not copy a chunk to the GPU box: ${r.stderr.split('\n').pop()}`);
  }
  const py = getKey('CORRIDORKEY_PYTHON'), models = getKey('CORRIDORKEY_MODELS');
  const args = `${q(`${D}/ck_chunk.py`)} ${q(`${D}/${stem}.mp4`)} ${q(`${D}/${stem}.alpha.mp4`)} ${q(`${D}/${stem}.webm`)}`;
  const cmd = gpuOs() === 'windows'
    ? `${models ? `$env:CORRIDORKEY_MODELS=${q(models)}; ` : ''}& ${q(py)} ${args} 2>&1 | ForEach-Object { "$_" }`
    : `${models ? `CORRIDORKEY_MODELS=${q(models)} ` : ''}${q(py)} ${args} 2>&1`;
  const r = await gpuSsh(cmd, { timeout: 3 * 3600 * 1000 });
  for (const l of String(r.stdout).split('\n')) if (/FALLBACK|Error|Traceback|failed/i.test(l)) log(l.slice(0, 200));
  if (r.code !== 0) throw new Error(`CorridorKey on the GPU box stopped: ${(r.stderr || r.stdout).trim().split('\n').pop()}`);
  const back = await gpuCopyFrom(`${D}/${stem}.webm`, out);
  if (back.code !== 0) throw new Error(`could not copy the CorridorKey cutout back: ${back.stderr.split('\n').pop()}`);
  if (/FALLBACK/.test(r.stdout)) fs.writeFileSync(`${out}.fallback`, '1');
  const files = [`${D}/${stem}.mp4`, `${D}/${stem}.alpha.mp4`, `${D}/${stem}.webm`];
  await gpuSsh(gpuOs() === 'windows' ? `Remove-Item -Force ${files.map(q).join(', ')}` : `rm -f ${files.map(q).join(' ')}`);
}
