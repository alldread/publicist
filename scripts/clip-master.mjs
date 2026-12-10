#!/usr/bin/env node
/**
 * clip-master.mjs: the sound pass every clip gets before the second review gate.
 * Clips ship in stereo at broadcast loudness (mono AAC plays as silence on some setups).
 *
 * Chain:
 *   resample 48 kHz -> high pass 75 Hz -> light noise reduction -> de-esser 0.15
 *   -> compressor 2:1 (threshold -18 dBFS, attack 15 ms, release 150 ms, knee 4)
 *   -> two pass loudnorm to -16 LUFS integrated, -1.5 dBTP, LRA 11
 *   -> stereo AAC 192k, 48 kHz. The video stream is copied untouched.
 *
 * Noise reduction: RNNoise (ffmpeg's arnndn) when its model file is present, else ffmpeg's
 * built in afftdn. The model path is RNNOISE_MODEL in the env file, default
 * ~/.config/social-machine/models/bd.rnnn (doctor.mjs --install fetches it).
 *
 * Usage:
 *   node clip-master.mjs <in.mp4> [--out <out.mp4>] [--in-place] [--target -16] [--tp -1.5]
 *                        [--denoise arnndn|afftdn|off] [--nr-mix 0.6] [--deess 0.15]
 *   Default --out is <in>-mastered.mp4; --in-place overwrites the input.
 * Prints the measured input loudness and the output loudness.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getKey, tool, CONFIG_DIR, wantsHelp } from '../lib/env.mjs';

const USAGE = 'usage: clip-master.mjs <in.mp4> [--out <out.mp4>] [--in-place] [--target -16] [--tp -1.5] [--denoise arnndn|afftdn|off] [--nr-mix 0.6] [--deess 0.15]';
const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const FLAGS_WITH_VALUE = new Set(['out', 'target', 'tp', 'denoise', 'nr-mix', 'deess']);
const input = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && FLAGS_WITH_VALUE.has(argv[i - 1].slice(2))));
const flag = (n, d) => { const i = argv.findIndex(x => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : (argv[i + 1] ?? true); };
if (!input || !fs.existsSync(input)) { console.error(USAGE); process.exit(1); }
const FFMPEG = tool('ffmpeg'), FFPROBE = tool('ffprobe');
const target = Number(flag('target', -16));
const tp = Number(flag('tp', -1.5));
const inPlace = argv.includes('--in-place');
const out = inPlace ? input.replace(/\.mp4$/i, '') + '.mastered.tmp.mp4' : (flag('out') || input.replace(/\.mp4$/i, '') + '-mastered.mp4');

const MODEL_PATH = getKey('RNNOISE_MODEL', path.join(CONFIG_DIR, 'models', 'bd.rnnn'));
let denoise = String(flag('denoise', 'arnndn'));
const nrMix = Number(flag('nr-mix', 0.6));
const deess = Number(flag('deess', 0.15));
if (denoise === 'arnndn' && !fs.existsSync(MODEL_PATH)) {
  console.error(`[clip-master] no RNNoise model at ${MODEL_PATH}; using the built in noise filter instead (run doctor.mjs --install to fetch the model)`);
  denoise = 'afftdn';
}
const chain = ['aresample=48000', 'highpass=f=75'];
if (denoise === 'arnndn') chain.push(`arnndn=m=${MODEL_PATH}:mix=${nrMix}`);
else if (denoise === 'afftdn') chain.push('afftdn=nf=-25');
if (deess > 0) chain.push(`deesser=i=${deess}`);
chain.push('acompressor=threshold=-18dB:ratio=2:attack=15:release=150:knee=4');
const PRE = chain.join(',');
console.log(`[clip-master] chain: ${PRE.replace(MODEL_PATH, path.basename(MODEL_PATH))}`);

// pass 1: measure (loudnorm prints its JSON on stderr; capture it on success AND failure)
function ffmpegStderr(args) {
  const r = spawnSync(FFMPEG, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  return (r.stderr || '') + (r.stdout || '');
}
const stderr = ffmpegStderr(['-hide_banner', '-nostats', '-i', input, '-vn', '-af', `${PRE},loudnorm=I=${target}:TP=${tp}:LRA=11:print_format=json`, '-f', 'null', '-']);
const m = stderr.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/);
if (!m) { console.error('loudnorm pass 1 failed to report stats:\n' + stderr.slice(-800)); process.exit(1); }
const s = JSON.parse(m[0]);
console.log(`[clip-master] input: I=${s.input_i} LUFS TP=${s.input_tp} LRA=${s.input_lra} thresh=${s.input_thresh}`);

// pass 2: apply with the measured values (linear mode), stereo out
const ln = `loudnorm=I=${target}:TP=${tp}:LRA=11:measured_I=${s.input_i}:measured_TP=${s.input_tp}:measured_LRA=${s.input_lra}:measured_thresh=${s.input_thresh}:offset=${s.target_offset}:linear=true:print_format=summary`;
execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-af', `${PRE},${ln},aresample=48000`, '-ac', '2', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out], { stdio: 'inherit' });

// verify
const v = ffmpegStderr(['-hide_banner', '-nostats', '-i', out, '-vn', '-af', 'loudnorm=print_format=json', '-f', 'null', '-']);
const mv = v.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/);
const chans = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels,codec_name,sample_rate', '-of', 'csv=p=0', out], { encoding: 'utf8' }).trim();
if (mv) { const o = JSON.parse(mv[0]); console.log(`[clip-master] output: I=${o.input_i} LUFS TP=${o.input_tp} · audio ${chans}`); }
if (inPlace) { fs.renameSync(out, input); console.log(`[clip-master] wrote ${input} (in place)`); } else console.log(`[clip-master] wrote ${out}`);
