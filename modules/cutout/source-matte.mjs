#!/usr/bin/env node
// source-matte.mjs: the speaker's cutout made from the UNCUT footage, then cut with the clip's own edit.
//
// SAM 3 tracks a person from frame 1 of whatever it is given. Given a finished base (a jump cut every few seconds) it
// loses them at the first cut and stays lost (905 of 979 frames empty on one real clip). Given the continuous source it
// follows them the whole way. So the stretch of source a clip comes from is matted once, and every piece of the clip is
// cut from that matte with exactly the crop, scale and frame rate the video piece got.
//
// Usage:
//   node source-matte.mjs <recipe.json> --out <base>.alpha.mp4 [--fill <base.mp4>] [--engine auto|sam|local] [--subject "person"]
//   node source-matte.mjs --fill-only <alpha.mp4> --fill <base.mp4>    fill empty frames of any matte with MediaPipe
//
// The recipe (written next to a base, `<base>.matte-recipe.json`):
//   { "size": [w, h], "fps": 30, "pieces": [ { "src", "start", "dur", "vf", "roi"?: [x, y, w, h] } | { "stack": [piece, piece] } ] }
//   vf is the video piece's own geometry chain from source pixels (no grade); roi bounds what the piece shows, in source
//   pixels, so SAM spends its resolution on that area (null = the whole frame). stack = pieces drawn top over bottom.
// --fill: any frame where the matte is empty (SAM lost the person) takes MediaPipe's per frame matte of the base instead.
// Exit 4 when no matte could be made (the caller falls back to its own path).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tool, wantsHelp } from '../../lib/env.mjs';
import { matteVideo, localMatte } from './lib/matte.mjs';

const FFMPEG = tool('ffmpeg'), FFPROBE = tool('ffprobe');
const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 20).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(0); }
const flag = (n) => { const i = argv.indexOf('--' + n); return i < 0 ? null : argv[i + 1]; };
const log = (m) => process.stderr.write(`[source-matte] ${m}\n`);
const ff = (args) => execFileSync(FFMPEG, ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 26 });
const SPAN_GAP = 15;      // pieces less than 15 s apart in the source share one continuous matte run
const SPAN_MAX = 600;     // and one run is never longer than 10 minutes
const SPAN_LONG = 1920;   // the stretch is sent at most 1920 px on its long side (the SAM matte halves it again)

function dims(src) {
  const [w, h] = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', src], { encoding: 'utf8' }).trim().split(',').map(Number);
  return { w, h };
}
function frameCount(file) {
  const out = execFileSync(FFPROBE, ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim();
  return Number(out) || 0;
}
// seek a little before on the input, then exactly (remote sources seek fast this way, local ones are exact either way)
const seekIn = (src, t, d) => { const c = Math.max(0, t - 3); return ['-ss', String(c), '-i', src, '-ss', String(+(t - c).toFixed(3)), '-t', String(d)]; };

// frames where the matte is empty (under 1% of the picture), as [first, last] frame ranges
function emptyRanges(alpha) {
  const raw = execFileSync(FFMPEG, ['-v', 'error', '-i', alpha, '-vf', 'scale=64:48,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
  const n = Math.floor(raw.length / 3072), ranges = [];
  let start = -1;
  for (let f = 0; f <= n; f++) {
    let on = 0;
    if (f < n) for (let i = f * 3072; i < (f + 1) * 3072; i++) if (raw[i] > 128) on++;
    const miss = f < n && on / 3072 < 0.01;
    if (miss && start < 0) start = f;
    if (!miss && start >= 0) { ranges.push([start, f - 1]); start = -1; }
  }
  return { frames: n, ranges };
}

// SAM where it has the person, MediaPipe on the empty frames only (the best of both: SAM's clean edge, no empty frame)
async function fillEmpty(alpha, base) {
  const { frames, ranges } = emptyRanges(alpha);
  if (!ranges.length) return 0;
  const missing = ranges.reduce((s, [a, b]) => s + b - a + 1, 0);
  log(`${missing} of ${frames} frames have nobody in them; filling them with MediaPipe's per frame matte of the base`);
  const mp = alpha.replace(/\.mp4$/, '') + '.mp.mp4';
  await localMatte(base, mp);
  const { w, h } = dims(alpha);
  // blend takes B (MediaPipe) on the empty frames, A (SAM) everywhere else; ranges are merged so the expression stays short
  const merged = [];
  for (const r of ranges) { const l = merged[merged.length - 1]; if (l && r[0] - l[1] <= 3) l[1] = r[1]; else merged.push([...r]); }
  const expr = merged.slice(0, 400).map(([a, b]) => `between(N\\,${a}\\,${b})`).join('+');
  const tmp = alpha.replace(/\.mp4$/, '') + '.filled.mp4';
  ff(['-i', alpha, '-i', mp, '-filter_complex', `[0:v]format=gray[a];[1:v]scale=${w}:${h},format=gray[b];[a][b]blend=all_expr='if(${expr}\\,B\\,A)',format=yuv420p[v]`,
    '-map', '[v]', '-c:v', 'libx264', '-crf', '8', tmp]);
  fs.renameSync(tmp, alpha);
  fs.rmSync(mp, { force: true });
  return missing;
}

if (argv[0] === '--fill-only') {
  const alpha = argv[1], base = flag('fill');
  if (!alpha || !base) { console.error('usage: source-matte.mjs --fill-only <alpha.mp4> --fill <base.mp4>'); process.exit(1); }
  await fillEmpty(alpha, base);
  process.exit(0);
}

const recipePath = argv.find((a) => a.endsWith('.json'));
const out = flag('out');
if (!recipePath || !out) { console.error('usage: source-matte.mjs <recipe.json> --out <alpha.mp4> [--fill <base.mp4>]'); process.exit(1); }
const recipe = JSON.parse(fs.readFileSync(recipePath, 'utf8'));
const FPS = recipe.fps || 30;
const [OW, OH] = recipe.size;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'source-matte-'));

// 1. the leaves (stacked pieces are two leaves), grouped by source into continuous stretches
const leaves = [];
for (const p of recipe.pieces) for (const l of (p.stack || [p])) leaves.push(l);
const srcDims = new Map();
for (const l of leaves) if (!srcDims.has(l.src)) srcDims.set(l.src, dims(l.src));
const spans = [];
for (const src of new Set(leaves.map((l) => l.src))) {
  const mine = leaves.filter((l) => l.src === src).sort((a, b) => a.start - b.start);
  let cur = null;
  for (const l of mine) {
    if (cur && l.start - cur.e <= SPAN_GAP && l.start + l.dur - cur.s <= SPAN_MAX) { cur.e = Math.max(cur.e, l.start + l.dur); cur.leaves.push(l); }
    else { cur = { src, s: l.start, e: l.start + l.dur, leaves: [l] }; spans.push(cur); }
    l.span = cur;
  }
}

// 2. each stretch: the area the pieces show (plus a margin, so SAM sees the whole body), matted
for (const [i, sp] of spans.entries()) {
  const D = srcDims.get(sp.src);
  let roi = null;
  if (sp.leaves.every((l) => Array.isArray(l.roi))) {
    let x0 = Math.min(...sp.leaves.map((l) => l.roi[0])), y0 = Math.min(...sp.leaves.map((l) => l.roi[1]));
    let x1 = Math.max(...sp.leaves.map((l) => l.roi[0] + l.roi[2])), y1 = Math.max(...sp.leaves.map((l) => l.roi[1] + l.roi[3]));
    const mx = (x1 - x0) * 0.1, my = (y1 - y0) * 0.1;
    x0 = Math.max(0, Math.floor((x0 - mx) / 2) * 2); y0 = Math.max(0, Math.floor((y0 - my) / 2) * 2);
    x1 = Math.min(D.w, Math.ceil((x1 + mx) / 2) * 2); y1 = Math.min(D.h, Math.ceil((y1 + my) / 2) * 2);
    roi = [x0, y0, x1 - x0, y1 - y0];
  }
  const [rx, ry, rw, rh] = roi || [0, 0, D.w, D.h];
  const k = Math.min(1, SPAN_LONG / Math.max(rw, rh));
  const sw = Math.round(rw * k / 16) * 16, sh = Math.round(rh * k / 16) * 16;
  sp.roi = [rx, ry, rw, rh];
  sp.clip = path.join(work, `span${i}.mp4`);
  sp.alpha = path.join(work, `span${i}.alpha.mp4`);
  log(`stretch ${i + 1}/${spans.length}: ${(sp.e - sp.s).toFixed(1)} s of uncut source (${sp.leaves.length} pieces), area ${rw}x${rh}, sent at ${sw}x${sh}`);
  ff([...seekIn(sp.src, sp.s, +(sp.e - sp.s).toFixed(3)), '-an', '-vf', `crop=${rw}:${rh}:${rx}:${ry},scale=${sw}:${sh}:flags=lanczos,setsar=1,fps=${FPS}`,
    '-c:v', 'libx264', '-crf', '16', '-preset', 'fast', '-pix_fmt', 'yuv420p', sp.clip]);
  try { const r = await matteVideo(sp.clip, sp.alpha, { engine: flag('engine') || 'auto', subject: flag('subject') || 'person', log }); log(`stretch ${i + 1}: ${r.engine} matte`); }
  catch (e) { log(`the matte failed (${String(e.message).split('\n').filter(Boolean).pop()?.slice(0, 160)})`); process.exit(4); }
}

// 3. every piece of the clip cut from its stretch's matte with the video piece's own geometry
const leafOut = (l, name, frames) => {
  const sp = l.span, D = srcDims.get(sp.src), [rx, ry, rw, rh] = sp.roi;
  const o = path.join(work, name);
  // back to source pixels first (the matte covers the area only; the rest of the frame is not the speaker), then the piece's chain
  const back = `scale=${rw}:${rh},pad=${D.w}:${D.h}:${rx}:${ry}:black,format=gray`;
  // exactly the video piece's frame count when the recipe has it (held on the last frame if the matte runs short)
  const n = frames || l.frames;
  ff(['-ss', String(+(l.start - sp.s).toFixed(3)), '-i', sp.alpha, ...(n ? [] : ['-t', String(l.dur)]), '-an', '-vf', `${back},${l.vf},format=gray${n ? ',tpad=stop_mode=clone:stop=15' : ''}`,
    ...(n ? ['-frames:v', String(n)] : []), '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', o]);
  return o;
};
const pieceFiles = recipe.pieces.map((p, i) => {
  if (!p.stack) return leafOut(p, `p${i}.mp4`);
  const parts = p.stack.map((l, j) => leafOut(l, `p${i}-${j}.mp4`, p.frames));
  const o = path.join(work, `p${i}.mp4`);
  ff([...parts.flatMap((f) => ['-i', f]), '-filter_complex', `${parts.map((_, j) => `[${j}:v]`).join('')}vstack=inputs=${parts.length}[v]`, '-map', '[v]', '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', o]);
  return o;
});

// 4. joined in the clip's order at the base's size and frame count (the frames must line up one to one)
const fc = pieceFiles.map((_, i) => `[${i}:v]scale=${OW}:${OH},setsar=1,fps=${FPS},format=yuv420p[v${i}]`).join(';') + ';' +
  pieceFiles.map((_, i) => `[v${i}]`).join('') + `concat=n=${pieceFiles.length}:v=1:a=0[cat]`;
const base = flag('fill');
const want = base && fs.existsSync(base) ? frameCount(base) : 0;
// the pieces must add up to the clip frame for frame, or the cutout drifts off the person (6 frames by the end on one real clip)
const sum = recipe.pieces.reduce((t, p) => t + (p.frames || (p.stack && p.stack[0].frames) || 0), 0);
if (want && recipe.pieces.every((p) => p.frames || (p.stack && p.stack[0].frames)) && Math.abs(sum - want) > 1) {
  log(`refused: the pieces are ${sum} frames and the clip is ${want}, the cutout would drift off the person`); process.exit(5);
}
ff([...pieceFiles.flatMap((f) => ['-i', f]), '-filter_complex', fc + (want ? `;[cat]tpad=stop_mode=clone:stop=30[v]` : ';[cat]null[v]'), '-map', '[v]',
  ...(want ? ['-frames:v', String(want)] : []), '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', '-r', String(FPS), out]);
log(`matte from the uncut footage -> ${path.basename(out)}${want ? ` (${frameCount(out)} frames, base ${want})` : ''}`);

if (base) await fillEmpty(out, base);
fs.rmSync(work, { recursive: true, force: true });
console.log(out);
