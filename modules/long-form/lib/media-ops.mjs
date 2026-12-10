// media-ops.mjs: the long form module's hands on the footage. Every heavy ffmpeg job runs here, on this computer, as its
// own process so no filter ever has to survive a shell's quoting. lib/media.mjs starts it; its last stdout line is the
// answer (a path, a number or one JSON line).
//   node media-ops.mjs probe <dir>                               JSON list of the media files in <dir>
//   node media-ops.mjs pcm <in> <out.raw> <rate> [secs]          mono 16 bit PCM (for the camera sync)
//   node media-ops.mjs flac <in> <out.flac>                      16 kHz mono FLAC (for the um finder)
//   node media-ops.mjs base <spec.json>                          cut a base from kept segments (resumable pieces)
//   node media-ops.mjs alpha <sam.mp4> <ref.mp4> <out.mp4> <python>  SAM mask -> clean full size soft alpha
//   node media-ops.mjs frames <in> <dir> <f0> <n> [gray]         PNG frames f_0001.png.. (gray: 0001.png..)
//   node media-ops.mjs cutpart <in> <out> <f0> <n>               frames f0..f0+n of a video as its own clip
//   node media-ops.mjs webm <rgbaDir> <out.webm>                 RGBA PNGs -> VP9 with alpha
//   node media-ops.mjs merge <in.mp4> <alpha.mp4> <out.webm>     footage + a gray matte -> VP9 with alpha
//   node media-ops.mjs concat <out> <in1> <in2> ...              join clips of one shape (stream copy)
//   node media-ops.mjs even <in> <out> [fps]                     clock times without gaps (see below)
//   node media-ops.mjs master <in.mp4> <out.mp4> [target]        voice master, two pass loudnorm, video copied
//   node media-ops.mjs loud <file>                               integrated loudness and true peak (JSON)
//   node media-ops.mjs count <file>                              frames in the video stream
//   node media-ops.mjs preview <in> <out> <w> <h>                small H.264 copy for review
//   node media-ops.mjs still <in> <out.jpg> <sec> [w]            one frame
//   node media-ops.mjs sheet <in> <out.jpg> <n> <w>              n frames across the clip in one row
//   node media-ops.mjs grab <in> <dir> <n> [w]                   n JPEG frames across the file (face finding)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';

import { tool, getKey, CONFIG_DIR } from '../../../lib/env.mjs';

const FF = tool('ffmpeg');
const FP = tool('ffprobe');
const [cmd, ...a] = process.argv.slice(2);
const die = (m) => { console.error(m); process.exit(1); };
const MEDIA = /\.(mp4|mov|m4v|mkv|webm|avi|mts|m2ts|mxf|wav|mp3|m4a|aac|flac)$/i;

function ff(args, { quiet = true } = {}) {
  const r = spawnSync(FF, ['-hide_banner', ...(quiet ? ['-loglevel', 'error'] : []), '-y', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) die(`ffmpeg failed: ${(r.stderr || '').trim().split('\n').slice(-3).join(' | ').slice(0, 400)}`);
  return r.stderr || '';
}
function ffStderr(args) { return spawnSync(FF, ['-hide_banner', '-nostats', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 }).stderr || ''; }
function probe(file) {
  const r = spawnSync(FP, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) return null;
  const j = JSON.parse(r.stdout);
  const v = (j.streams || []).find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const au = (j.streams || []).find((s) => s.codec_type === 'audio');
  const fr = v ? String(v.avg_frame_rate || v.r_frame_rate || '0/1').split('/').map(Number) : [0, 1];
  let rot = 0;
  if (v) { const sd = (v.side_data_list || []).find((x) => x.rotation != null); rot = sd ? Number(sd.rotation) : Number((v.tags || {}).rotate || 0); }
  const swap = Math.abs(rot) % 180 === 90;
  return {
    dur: Number(j.format.duration) || 0, bytes: Number(j.format.size) || 0,
    video: v ? { w: swap ? v.height : v.width, h: swap ? v.width : v.height, fps: fr[1] ? +(fr[0] / fr[1]).toFixed(3) : 0, codec: v.codec_name, rotation: rot } : null,
    audio: au ? { sr: Number(au.sample_rate), ch: au.channels, codec: au.codec_name } : null,
  };
}
const loudJSON = (s) => { const m = s.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/); return m ? JSON.parse(m[0]) : null; };

const cmds = {
  probe([dir]) {
    const out = [];
    for (const name of fs.readdirSync(dir).sort()) {
      const p = path.join(dir, name).replace(/\\/g, '/');
      if (name.startsWith('.') || !fs.statSync(p).isFile() || !MEDIA.test(name)) continue;
      const info = probe(p);
      out.push({ name, path: p, ...(info || { bad: true }) });
    }
    console.log(JSON.stringify(out));
  },
  pcm([inp, out, rate, secs]) {
    ff(['-i', inp, ...(secs ? ['-t', secs] : []), '-vn', '-ac', '1', '-ar', rate, '-f', 's16le', out]);
    console.log(out);
  },
  flac([inp, out]) {
    ff(['-i', inp, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'flac', out]);
    console.log(out);
  },
  // spec: {out, w, h, fps, crf, segments:[{file, src0, frames, vf, audioFile?, audioSrc0?}]}
  base([specFile]) {
    const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
    if (fs.existsSync(spec.out)) { console.log(`DONE ${spec.out}`); return; }
    const dir = spec.out.replace(/\.mp4$/i, '') + '.pieces';
    fs.mkdirSync(dir, { recursive: true });
    const fps = spec.fps || 30, list = [];
    spec.segments.forEach((g, i) => {
      const piece = `${dir}/p${String(i).padStart(5, '0')}.mkv`;
      list.push(`file '${piece}'`);
      if (fs.existsSync(piece) && fs.statSync(piece).size > 0) return;
      const dur = g.frames / fps, fade = Math.min(0.012, dur / 4);
      const aFile = g.audioFile || g.file, aStart = g.audioSrc0 != null ? g.audioSrc0 : g.src0;
      const args = ['-ss', Math.max(0, g.src0).toFixed(4), '-t', (dur + 1).toFixed(3), '-i', g.file];
      const sameAudio = aFile === g.file && Math.abs(aStart - g.src0) < 1e-4;
      if (!sameAudio) args.push('-ss', Math.max(0, aStart).toFixed(4), '-t', (dur + 1).toFixed(3), '-i', aFile);
      // exactly g.frames frames: the fps filter can come up a frame short at a piece's edge, so the last frame is
      // held a little (tpad) and -frames:v cuts at the count; the sound is trimmed and padded to the same length
      const vf = `fps=${fps},${g.vf || `scale=${spec.w}:${spec.h}`},setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=0.5`;
      const af = `aresample=48000,atrim=0:${dur.toFixed(4)},apad=whole_dur=${dur.toFixed(4)},afade=t=in:st=0:d=${fade},afade=t=out:st=${(dur - fade).toFixed(4)}:d=${fade}`;
      args.push('-map', '0:v:0', '-map', `${sameAudio ? 0 : 1}:a:0`, '-vf', vf, '-frames:v', String(g.frames), '-af', af,
        '-c:v', 'libx264', '-preset', spec.preset || 'veryfast', '-crf', String(spec.crf || 12), '-g', String(fps), '-c:a', 'pcm_s16le', '-ac', '2', `${piece}.tmp.mkv`);
      ff(args);
      fs.renameSync(`${piece}.tmp.mkv`, piece);
      console.log(`PIECE ${i + 1} ${spec.segments.length}`);
    });
    fs.writeFileSync(`${dir}/list.txt`, list.join('\n') + '\n');
    ff(['-f', 'concat', '-safe', '0', '-i', `${dir}/list.txt`, '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', `${spec.out}.tmp.mp4`]);
    fs.renameSync(`${spec.out}.tmp.mp4`, spec.out);
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`DONE ${spec.out}`);
  },
  // SAM's mask -> the speaker's soft full size alpha: floating regions dropped (mask_clean.py, a person in a painting),
  // then the cutout module's buildAlpha non green path (scaled up, 1.5 px blur, a 1 2 1 blend over three frames)
  alpha([sam, ref, out, py]) {
    const info = probe(ref);
    const { w: W, h: H } = info.video;
    const d = `${out}.d`;
    fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(`${d}/raw`, { recursive: true });
    ff(['-i', sam, '-vf', 'format=gray', '-start_number', '1', `${d}/raw/%04d.png`]);
    const clean = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'cutout', 'gpu', 'mask_clean.py');
    const r = spawnSync(py, [clean, `${d}/raw`, `${d}/clean`], { encoding: 'utf8' });
    if (r.status !== 0) die(`mask clean failed: ${(r.stderr || r.stdout || '').trim().split('\n').pop()}`);
    ff(['-framerate', '30', '-start_number', '1', '-i', `${d}/clean/%04d.png`, '-vf', `scale=${W}:${H},format=gray,gblur=sigma=1.5,tmix=frames=3:weights='1 2 1',format=yuv420p`, '-an', '-c:v', 'libx264', '-crf', '8', `${out}.tmp.mp4`]);
    fs.renameSync(`${out}.tmp.mp4`, out);
    fs.rmSync(d, { recursive: true, force: true });
    console.log(`${out} ${(r.stdout || '').trim()}`);
  },
  frames([inp, dir, f0, n, gray]) {
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const sel = `select='between(n\\,${f0}\\,${Number(f0) + Number(n) - 1})',setpts=N/FRAME_RATE/TB`;
    ff(['-i', inp, '-vf', gray ? `${sel},format=gray` : sel, '-start_number', '1', '-frames:v', String(n), `${dir}/${gray ? '' : 'f_'}%04d.png`]);
    console.log(fs.readdirSync(dir).length);
  },
  // a part cut out by the matte alone (no CorridorKey): the footage with SAM's matte as its alpha, straight to
  // VP9, the same result as ck_cutout_any.py without CorridorKey's frames and no PNGs in between
  merge([inp, alpha, out]) {
    ff(['-i', inp, '-i', alpha, '-filter_complex', '[1:v]format=gray[a0];[a0][0:v]scale2ref[a][v];[v][a]alphamerge,format=yuva420p', '-an',
      '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '28', '-row-mt', '1', '-auto-alt-ref', '0', '-deadline', 'good', '-cpu-used', '4', `${out}.tmp.webm`]);
    fs.renameSync(`${out}.tmp.webm`, out);
    console.log('merged');
  },
  cutpart([inp, out, f0, n]) {
    const sel = `select='between(n\\,${f0}\\,${Number(f0) + Number(n) - 1})',setpts=N/FRAME_RATE/TB`;
    ff(['-i', inp, '-vf', sel, '-an', '-frames:v', String(n), '-c:v', 'libx264', '-crf', '10', '-preset', 'veryfast', `${out}.tmp.mp4`]);
    fs.renameSync(`${out}.tmp.mp4`, out);
    console.log(out);
  },
  webm([dir, out]) {
    const first = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort()[0];
    if (!first) die(`no frames in ${dir}`);
    const pat = first.startsWith('f_') ? 'f_%04d.png' : '%04d.png';
    ff(['-framerate', '30', '-start_number', '1', '-i', `${dir}/${pat}`, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '28', '-row-mt', '1', '-auto-alt-ref', '0', '-deadline', 'good', '-cpu-used', '4', `${out}.tmp.webm`]);
    fs.renameSync(`${out}.tmp.webm`, out);
    console.log(out);
  },
  concat([out, ...parts]) {
    if (parts.length === 1) { fs.copyFileSync(parts[0], out); console.log(out); return; }
    const list = `${out}.list.txt`;
    fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n') + '\n');
    const ext = path.extname(out);
    ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', `${out}.tmp${ext}`]);
    fs.renameSync(`${out}.tmp${ext}`, out); fs.rmSync(list, { force: true });
    console.log(out);
  },
  // even([inp, out, fps]): the same picture and sound with clock times that run without gaps. The base is
  // joined from cut pieces and its clock skips a little at every join (0.75 s over 10 minutes on one real job), while the
  // transcript, the cutout and the long render all count frames and samples. Anything that SEEKS the base by clock time
  // (a clip cut from the middle of it) lands late by the skips so far: the voice ran 0.65 s behind their lips and the
  // words. Here frame n sits at n / fps and the sound runs sample after sample, so the clock and the count agree.
  even([inp, out, fps = '30']) {
    ff(['-i', inp, '-map', '0:v:0', '-map', '0:a:0', '-vf', `setpts=N/(${fps}*TB)`, '-r', String(fps), '-af', 'asetpts=N/SR/TB', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-g', String(fps), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', `${out}.tmp.mp4`]);
    fs.renameSync(`${out}.tmp.mp4`, out);
    console.log(out);
  },
  // the clip-master.mjs chain: 48 kHz, high pass 75, noise reduction (RNNoise mix 0.6 when its model file is there and
  // this ffmpeg has arnndn, else the built in afftdn), de esser 0.15, 2:1 compressor, two pass loudnorm. A 16 bit step
  // right after the noise filter clamps the odd NaN sample some arnndn builds let through (the AAC encoder refuses it).
  master([inp, out, target = '-16']) {
    const rnn = getKey('RNNOISE_MODEL', path.join(CONFIG_DIR, 'models', 'bd.rnnn'));
    const hasArnndn = fs.existsSync(rnn) && /arnndn/.test(spawnSync(FF, ['-hide_banner', '-filters'], { encoding: 'utf8' }).stdout || '');
    // arnndn's model path is given relative to the output folder: a colon in an absolute path breaks the filter parser
    const nr = hasArnndn ? `arnndn=m=${path.relative(path.dirname(path.resolve(out)), rnn).replace(/\\/g, '/')}:mix=0.6` : 'afftdn=nf=-25';
    const pre = ['aresample=48000', 'highpass=f=75', nr, 'aformat=sample_fmts=s16', 'deesser=i=0.15', 'acompressor=threshold=-18dB:ratio=2:attack=15:release=150:knee=4'].join(',');
    const opts = { cwd: path.dirname(path.resolve(out)) };
    const run = (args) => spawnSync(FF, ['-hide_banner', '-nostats', ...args], { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
    const inAbs = path.resolve(inp), outAbs = path.resolve(out);
    const r1 = run(['-i', inAbs, '-vn', '-af', `${pre},loudnorm=I=${target}:TP=-1.5:LRA=11:print_format=json`, '-f', 'null', '-']);
    const s = loudJSON(r1.stderr || '');
    if (!s) die(`loudness pass failed: ${(r1.stderr || '').slice(-300)}`);
    const ln = `loudnorm=I=${target}:TP=-1.5:LRA=11:measured_I=${s.input_i}:measured_TP=${s.input_tp}:measured_LRA=${s.input_lra}:measured_thresh=${s.input_thresh}:offset=${s.target_offset}:linear=true`;
    const r2 = run(['-y', '-loglevel', 'error', '-i', inAbs, '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-af', `${pre},${ln},aresample=48000`, '-ac', '2', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', `${outAbs}.tmp.mp4`]);
    if (r2.status !== 0) die(`master failed: ${(r2.stderr || '').slice(-300)}`);
    fs.renameSync(`${outAbs}.tmp.mp4`, outAbs);
    const v = loudJSON(ffStderr(['-i', outAbs, '-vn', '-af', 'loudnorm=print_format=json', '-f', 'null', '-']));
    console.log(JSON.stringify({ out: outAbs, denoise: hasArnndn ? 'rnnoise' : 'afftdn', input_i: Number(s.input_i), output_i: v ? Number(v.input_i) : null, output_tp: v ? Number(v.input_tp) : null }));
  },
  count([file]) {
    const r = spawnSync(FP, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file], { encoding: 'utf8' });
    console.log(String(Number(r.stdout.trim()) || 0));
  },
  loud([file]) {
    const v = loudJSON(ffStderr(['-i', file, '-vn', '-af', 'loudnorm=print_format=json', '-f', 'null', '-']));
    console.log(JSON.stringify(v ? { i: Number(v.input_i), tp: Number(v.input_tp), lra: Number(v.input_lra) } : null));
  },
  preview([inp, out, w, h]) {
    ff(['-i', inp, '-vf', `scale=${w}:${h}:flags=lanczos,setsar=1`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', `${out}.tmp.mp4`]);
    fs.renameSync(`${out}.tmp.mp4`, out);
    console.log(out);
  },
  still([inp, out, sec, w]) {
    ff(['-ss', sec, '-i', inp, '-frames:v', '1', ...(w ? ['-vf', `scale=${w}:-2`] : []), '-q:v', '3', out]);
    console.log(out);
  },
  sheet([inp, out, n = '6', w = '270']) {
    const info = probe(inp); const N = Number(n);
    const dir = `${out}.d`; fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < N; i++) {
      const t = Math.min(info.dur - 0.05, (info.dur * i) / Math.max(1, N - 1));
      ff(['-ss', Math.max(0, t).toFixed(3), '-i', inp, '-frames:v', '1', '-vf', `scale=${w}:-2`, `${dir}/f${String(i).padStart(2, '0')}.png`]);
    }
    ff(['-framerate', '1', '-i', `${dir}/f%02d.png`, '-vf', `tile=${N}x1:padding=6:margin=6:color=0x111111`, '-frames:v', '1', '-q:v', '3', out]);
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(out);
  },
  grab([inp, dir, n = '5', w = '0']) {
    const info = probe(inp); fs.mkdirSync(dir, { recursive: true }); const N = Number(n);
    for (let i = 0; i < N; i++) {
      const t = (info.dur * (i + 0.5)) / N;
      ff(['-ss', t.toFixed(3), '-i', inp, '-frames:v', '1', ...(Number(w) ? ['-vf', `scale=${w}:-2`] : []), '-q:v', '4', `${dir}/g${i}.jpg`]);
    }
    console.log(dir);
  },
};
if (!cmds[cmd]) die(`unknown command ${cmd}`);
cmds[cmd](a);
