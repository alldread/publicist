#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { jobDir, outDir, readJSON, writeJSON } from './lib/job.mjs';
import { progress, note, main, projectId } from './lib/progress.mjs';
import { overlaysFor } from './lib/overlays.mjs';
import { LIMITS } from './lib/overlay-rules.mjs';
import { studioRender } from './lib/studio.mjs';
import { tool } from '../../lib/env.mjs';

const id = await projectId();
const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : null; };
const FF = tool('ffmpeg'), FP = tool('ffprobe');
const ff = (args) => execFileSync(FF, ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 });
const frames = (f) => Number(execFileSync(FP, ['-v', 'error', '-select_streams', 'v', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim());

await main(async () => {
  const dir = jobDir(id);
  const O = outDir(id);
  const src = path.join(O, path.basename(arg('src') || 'long.mp4'));
  if (!fs.existsSync(src)) throw new Error(`there is no earlier render to splice onto (${src})`);
  const plan = readJSON(path.join(dir, 'plan.long.json'));
  const words = readJSON(path.join(dir, 'words.long.json'));
  const ov = readJSON(path.join(dir, 'overlays.json'), null);
  if (ov) plan.overlays = overlaysFor(ov.items || [], words, plan.duration);
  const hook = (plan.overlays || []).find((o) => o.kind === 'hook');
  const renders = readJSON(path.join(dir, 'renders.json'), {});
  const srcName = path.basename(src);
  const oldEnd = renders[srcName]?.hookEnd ?? LIMITS.hookSec[1];
  const want = Number(arg('to')) || (hook ? Math.max(hook.t1, oldEnd) + 1.6 : 0);
  if (!want) throw new Error('say where the change ends (--to seconds); there is no hook to go by');

  progress(0.05, 'Finding where the new opening can join');
  const kf = execFileSync(FP, ['-v', 'error', '-select_streams', 'v', '-skip_frame', 'nokey', '-show_entries', 'frame=pts_time', '-read_intervals', `${want}%+12`, '-of', 'csv=p=0', src], { encoding: 'utf8' })
    .split(/\r?\n/).map(Number).filter((x) => x >= want);
  if (!kf.length) throw new Error(`no keyframe within 12 s after ${want.toFixed(1)} s`);
  const cut = Math.round(kf[0] * plan.fps) / plan.fps;
  note(`splice at ${cut.toFixed(3)} s (frame ${Math.round(cut * plan.fps)})`);

  const D = cut;
  const seg = { ...plan, slug: `${plan.slug}-head`, duration: D,
    punches: (plan.punches || []).filter((x) => x.t0 < D),
    beats: (plan.beats || []).filter((b) => b.t0 < D).map((b) => ({ ...b, t1: Math.min(b.t1, D) })),
    overlays: (plan.overlays || []).filter((o) => o.t0 < D),
    sounds: (plan.sounds || []).filter((s) => (s.t ?? s.at ?? 0) < D),
    words: plan.words.filter((w) => w.start < D).map((w) => ({ ...w, end: Math.min(w.end, D) })) };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-head-'));
  try {
    if (arg('matte')) seg.matte = path.resolve(arg('matte'));
    const segPlan = path.join(tmp, 'head.plan.json');
    writeJSON(segPlan, seg);
    progress(0.15, `Rendering the first ${D.toFixed(1)} seconds`);
    await studioRender(segPlan, { composition: 'Long', out: path.join(tmp, 'seg.mp4') });

    progress(0.8, 'Joining it to the rest of the video');
    const names = fs.readdirSync(O).map((x) => Number((x.match(/^long\.v(\d+)\.mp4$/) || [])[1])).filter(Boolean);
    const outName = `long.v${Math.max(1, ...names) + 1}.mp4`, out = path.join(O, outName);
    const T = (f) => path.join(tmp, f);
    ff(['-i', T('seg.mp4'), '-map', '0:v', '-c', 'copy', T('head.mp4')]);
    ff(['-ss', (cut + 0.05).toFixed(3), '-i', src, '-map', '0:v', '-c', 'copy', '-avoid_negative_ts', 'make_zero', T('tail.mp4')]);
    fs.writeFileSync(T('list.txt'), "file 'head.mp4'\nfile 'tail.mp4'\n");
    ff(['-f', 'concat', '-safe', '0', '-i', T('list.txt'), '-c', 'copy', T('video.mp4')]);
    ff(['-i', T('video.mp4'), '-i', T('seg.mp4'), '-i', src, '-filter_complex', `[1:a]atrim=0:${cut.toFixed(4)},asetpts=PTS-STARTPTS[a0];[2:a]atrim=start=${cut.toFixed(4)},asetpts=PTS-STARTPTS[a1];[a0][a1]concat=n=2:v=0:a=1,aformat=sample_fmts=s16[a]`,
      '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-movflags', '+faststart', out]);
    const counts = [frames(src), frames(out)];
    if (counts[0] !== counts[1]) {
      fs.rmSync(out, { force: true });
      throw new Error(`the joined video has ${counts[1]} frames, the earlier one ${counts[0]}: not kept`);
    }
    writeJSON(path.join(dir, 'renders.json'), { ...renders, [outName]: { hookEnd: hook ? hook.t1 : 0, from: srcName, cut } });
    progress(1, `The new opening is in ${outName} (${counts[1]} frames, same as before)`);
    process.stdout.write(`${out}\n`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
