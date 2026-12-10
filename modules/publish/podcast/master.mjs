#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { cacheDir, tool, wantsHelp } from '../../../lib/env.mjs';

const ASSET_DIR = path.join(cacheDir(null), 'models');
const MODEL_PATH = path.join(ASSET_DIR, 'bd.rnnn');
const MODEL_URL = 'https://raw.githubusercontent.com/GregorR/rnnoise-models/master/beguiling-drafter-2018-08-30/bd.rnnn';
const WORK_DIR = path.join(cacheDir(), 'podcast-master');
const USAGE = 'usage: master.mjs --audio EP.mp3 [--turns speakers.json] [--out-dir DIR] [--target -16] [--denoise arnndn|afftdn|off] [--nr-mix 0.6] [--deess 0.15]';

const argv = process.argv.slice(2);
function flag(name, def) {
  const i = argv.findIndex(x => x === `--${name}` || x.startsWith(`--${name}=`));
  if (i === -1) return def;
  const a = argv[i];
  if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  const next = argv[i + 1];
  if (next != null && !next.startsWith('--')) return next;
  return true;
}

function ff(args) {
  const r = spawnSync(tool('ffmpeg'), ['-y', '-hide_banner', '-nostats', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${(r.stderr || '').split('\n').filter(Boolean).slice(-4).join(' | ')}`);
  return r.stderr || '';
}
function parseLoudnormJson(stderr) {
  const m = stderr.match(/\{[^{}]*"input_i"[^{}]*\}/g);
  if (!m) throw new Error('no loudnorm JSON in ffmpeg output');
  return JSON.parse(m[m.length - 1]);
}
function parseNoiseFloor(stderr) {
  const m = stderr.match(/Noise floor dB:\s*(-?(?:inf|[\d.]+))/g);
  if (!m) return null;
  return m[m.length - 1].split(':')[1].trim();
}

function balancedSum(terms) {
  if (terms.length === 1) return terms[0];
  const mid = Math.ceil(terms.length / 2);
  return `(${balancedSum(terms.slice(0, mid))}+${balancedSum(terms.slice(mid))})`;
}
function turnTree(turns, speaker) {
  const t = turns.filter(x => x.speaker === speaker).map(x => `between(t,${x.start},${x.end})`);
  return t.length ? balancedSum(t) : null;
}

async function ensureModel() {
  if (fs.existsSync(MODEL_PATH) && fs.statSync(MODEL_PATH).size > 100000) return;
  process.stderr.write('downloading the RNNoise voice model (public domain, one time)...\n');
  fs.mkdirSync(ASSET_DIR, { recursive: true });
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`model download failed: HTTP ${res.status}`);
  await fsp.writeFile(MODEL_PATH, Buffer.from(await res.arrayBuffer()));
}

const LN = (target) => `loudnorm=I=${target}:TP=-1.5:LRA=11`;

function measureSpeaker(audio, tree, target) {
  const graph = `[0:a]aselect='${tree}',asetpts=N/SR/TB,${LN(target)}:print_format=json[m]`;
  const gfile = path.join(WORK_DIR, `pm-measure-${process.pid}.txt`);
  fs.writeFileSync(gfile, graph);
  const err = ff(['-i', audio, '-/filter_complex', gfile, '-map', '[m]', '-f', 'null', '-']);
  return Number(parseLoudnormJson(err).input_i);
}

async function main() {
  const audio = flag('audio');
  if (!audio || audio === true || !fs.existsSync(audio)) throw new Error(USAGE);
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const target = Number(flag('target', '-16'));
  const denoise = String(flag('denoise', 'arnndn'));
  const nrMix = Number(flag('nr-mix', '0.6'));
  const deess = Number(flag('deess', '0.15'));
  const outDir = flag('out-dir') || path.dirname(path.resolve(audio));
  const base = path.basename(audio).replace(/\.[a-z0-9]+$/i, '');
  const outMp3 = path.join(outDir, `${base}-mastered.mp3`);
  const outFlac = path.join(outDir, `${base}-mastered.flac`);
  const pre48 = path.join(WORK_DIR, `${base}-pre48.flac`);

  const gInput = path.join(WORK_DIR, `pm-input-${process.pid}.txt`);
  fs.writeFileSync(gInput, `[0:a]astats=measure_perchannel=none:measure_overall=Noise_floor,${LN(target)}:print_format=json[m]`);
  const inErr = ff(['-i', audio, '-/filter_complex', gInput, '-map', '[m]', '-f', 'null', '-']);
  const inMeter = parseLoudnormJson(inErr);
  const inFloor = parseNoiseFloor(inErr);

  let turns = null, speakers = [];
  const turnsPath = flag('turns');
  if (turnsPath && fs.existsSync(turnsPath)) {
    const report = JSON.parse(fs.readFileSync(turnsPath, 'utf8'));
    if (report.ok && Array.isArray(report.turns)) {
      turns = report.turns;
      speakers = [...new Set(turns.map(t => t.speaker))];
    } else {
      process.stderr.write('speaker matching skipped: turns report gate is not ok\n');
    }
  }

  const spkI = {};
  if (turns && speakers.length === 2) {
    for (const s of speakers) {
      const secs = turns.filter(t => t.speaker === s).reduce((a, t) => a + (t.end - t.start), 0);
      if (secs < 30) { process.stderr.write(`speaker matching skipped: ${s} has only ${secs.toFixed(0)}s\n`); turns = null; break; }
      spkI[s] = measureSpeaker(audio, turnTree(turns, s), target);
    }
  }

  let matchGain = 0, quieter = null;
  let louderI = Number(inMeter.input_i);
  if (turns && speakers.length === 2) {
    const [a, b] = speakers;
    const delta = spkI[a] - spkI[b];
    quieter = delta > 0 ? b : a;
    louderI = Math.max(spkI[a], spkI[b]);
    if (Math.abs(delta) > 1) {
      matchGain = Math.min(Math.abs(delta), 6);
      if (Math.abs(delta) > 6) process.stderr.write(`match gain clamped to 6 dB (real delta ${Math.abs(delta).toFixed(1)} dB)\n`);
    }
  }
  const preGain = Math.max(-12, Math.min(12, -18 - louderI));

  const chain = ['aresample=48000', 'highpass=f=75'];
  if (denoise === 'arnndn') { await ensureModel(); chain.push(`arnndn=m=${MODEL_PATH}:mix=${nrMix}`); }
  else if (denoise === 'afftdn') chain.push('afftdn=nr=10:nf=-50:tn=1');
  if (deess > 0) chain.push(`deesser=i=${deess}`);
  chain.push(`volume=${preGain.toFixed(2)}dB`);
  if (matchGain > 0) chain.push(`volume=${matchGain.toFixed(2)}dB:enable='${turnTree(turns, quieter)}'`);
  chain.push('acompressor=threshold=0.125:ratio=2:attack=15:release=250:knee=4');
  const g1 = path.join(WORK_DIR, `pm-pass1-${process.pid}.txt`);
  fs.writeFileSync(g1, `[0:a]${chain.join(',')},asplit=2[pre][meas];[meas]${LN(target)}:print_format=json[m]`);
  process.stderr.write(`pass 1: ${denoise} denoise, deess ${deess}, pregain ${preGain.toFixed(1)} dB${matchGain ? `, +${matchGain.toFixed(1)} dB on ${quieter}` : ''}...\n`);
  const p1Err = ff(['-i', audio, '-/filter_complex', g1, '-map', '[pre]', '-c:a', 'flac', pre48, '-map', '[m]', '-f', 'null', '-']);
  const m1 = parseLoudnormJson(p1Err);

  const gainDb = target - Number(m1.input_i);
  const needsLimiter = Number(m1.input_tp) + gainDb > -1.5;
  const gain2 = needsLimiter
    ? `volume=${gainDb.toFixed(2)}dB,alimiter=limit=0.7943:attack=5:release=50:level=false`
    : `volume=${gainDb.toFixed(2)}dB`;
  let mode = needsLimiter ? 'linear+limiter' : 'linear';
  const encodeOut = (graphBody) => {
    const g2 = path.join(WORK_DIR, `pm-pass2-${process.pid}.txt`);
    fs.writeFileSync(g2, `[0:a]${graphBody},aresample=44100,asplit=2[a][b]`);
    return ff(['-i', pre48, '-/filter_complex', g2, '-map', '[a]', '-sample_fmt', 's16', outFlac, '-map', '[b]', '-c:a', 'libmp3lame', '-b:a', '192k', outMp3]);
  };
  process.stderr.write(`pass 2: ${mode} (+${gainDb.toFixed(1)} dB) + encode...\n`);
  encodeOut(gain2);
  {
    const gc = path.join(WORK_DIR, `pm-check-${process.pid}.txt`);
    fs.writeFileSync(gc, `[0:a]${LN(target)}:print_format=json[m]`);
    const check = parseLoudnormJson(ff(['-i', outFlac, '-/filter_complex', gc, '-map', '[m]', '-f', 'null', '-']));
    if (Math.abs(Number(check.input_i) - target) > 0.5) {
      mode = 'dynamic loudnorm (fallback)';
      process.stderr.write(`pass 2 retry: ${mode} (linear landed at ${check.input_i} LUFS)\n`);
      encodeOut(`${LN(target)}:measured_I=${m1.input_i}:measured_TP=${m1.input_tp}:measured_LRA=${m1.input_lra}:measured_thresh=${m1.input_thresh}:offset=${m1.target_offset}:print_format=json`);
    }
  }

  const gv = path.join(WORK_DIR, `pm-verify-${process.pid}.txt`);
  fs.writeFileSync(gv, `[0:a]astats=measure_perchannel=none:measure_overall=Noise_floor,${LN(target)}:print_format=json[m]`);
  const vErr = ff(['-i', outFlac, '-/filter_complex', gv, '-map', '[m]', '-f', 'null', '-']);
  const outMeter = parseLoudnormJson(vErr);
  const outFloor = parseNoiseFloor(vErr);
  const outSpk = {};
  if (turns && speakers.length === 2) for (const s of speakers) outSpk[s] = measureSpeaker(outFlac, turnTree(turns, s), target);

  const spkStr = (o) => speakers.map(s => `${s}=${o[s]?.toFixed(1)}`).join('  ');
  const outDelta = speakers.length === 2 && turns ? Math.abs(outSpk[speakers[0]] - outSpk[speakers[1]]) : null;
  process.stderr.write(
    `input:   I=${Number(inMeter.input_i).toFixed(1)} LUFS  TP=${Number(inMeter.input_tp).toFixed(1)}  floor=${inFloor ?? '?'} dB  ${turns ? spkStr(spkI) + `  delta=${Math.abs(spkI[speakers[0]] - spkI[speakers[1]]).toFixed(1)} dB` : '(no speaker data)'}\n` +
    `applied: pregain ${preGain.toFixed(1)} dB${matchGain ? `, match +${matchGain.toFixed(1)} dB on ${quieter}` : ', no match needed'}, ${denoise} mix=${nrMix}, deess ${deess}, comp 2:1@-18, final ${mode}\n` +
    `output:  I=${Number(outMeter.input_i).toFixed(1)} LUFS  TP=${Number(outMeter.input_tp).toFixed(1)}  floor=${outFloor ?? '?'} dB  ${turns ? spkStr(outSpk) + `  delta=${outDelta.toFixed(1)} dB` : ''}\n`);

  const errs = [];
  if (Math.abs(Number(outMeter.input_i) - target) > 1) errs.push(`output loudness ${outMeter.input_i} LUFS is >1 LU off target ${target}`);
  if (outDelta != null && outDelta > 1.5) errs.push(`residual speaker delta ${outDelta.toFixed(1)} dB > 1.5`);
  if (errs.length) throw new Error(errs.join('; '));

  console.log(outMp3);
  console.log(outFlac);
}

if (wantsHelp(argv)) console.log(USAGE);
else main().catch(e => { console.error(`error: ${e.message}`); process.exit(1); });
