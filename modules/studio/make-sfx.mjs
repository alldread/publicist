#!/usr/bin/env node
/**
 * make-sfx.mjs: draw the studio's sound effects with ffmpeg (no sound files ship with the repo; every one is made here
 * from sine waves and filtered noise). Writes sfx/*.wav and sfx/stage/*.wav, 48 kHz mono, into the cache's public
 * folder (paths.mjs), never into the repo.
 *
 *   node make-sfx.mjs [--force]
 *
 * render.mjs runs it by itself the first time. To use your own sounds instead, drop WAV files with the same names
 * into that sfx folder (they are never overwritten without --force). The names: swish-in, swish-out, shimmer, and in
 * stage/: paper, marker, squeak, tick, ding, whoosh, pop, click, thud, type1 to type8.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tool, wantsHelp } from '../../lib/env.mjs';
import { publicRoot } from './paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(publicRoot(), 'sfx');
const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log('usage: make-sfx.mjs [--force]'); process.exit(0); }
const force = argv.includes('--force');

// each sound: [lavfi source, audio filter chain]
const noise = (color, d) => `anoisesrc=color=${color}:duration=${d}:sample_rate=48000:amplitude=0.6`;
const tone = (expr, d) => `aevalsrc='${expr}':s=48000:d=${d}`;
const SOUNDS = {
  'swish-in': [noise('pink', 0.35), 'highpass=f=700,lowpass=f=4200,afade=t=in:d=0.22:curve=qsin,afade=t=out:st=0.22:d=0.13,volume=0.8'],
  'swish-out': [noise('pink', 0.3), 'highpass=f=500,lowpass=f=2600,afade=t=in:d=0.05,afade=t=out:st=0.05:d=0.25:curve=qsin,volume=0.7'],
  shimmer: [tone('0.18*sin(2*PI*1760*t)*exp(-2.5*t)+0.14*sin(2*PI*2637*t)*exp(-3.2*t)+0.1*sin(2*PI*3520*t)*exp(-4*t)+0.06*sin(2*PI*4435*t)*exp(-5*t)', 1.4), 'tremolo=f=9:d=0.35,afade=t=in:d=0.04'],
  'stage/paper': [noise('pink', 0.2), 'bandpass=f=3200:w=2500,afade=t=in:d=0.03,afade=t=out:st=0.05:d=0.15,volume=0.7'],
  'stage/marker': [noise('brown', 0.3), 'bandpass=f=1600:w=900,tremolo=f=28:d=0.6,afade=t=in:d=0.03,afade=t=out:st=0.2:d=0.1,volume=1.4'],
  'stage/squeak': [tone('0.35*sin(2*PI*(1700*t+2400*t*t))*exp(-6*t)', 0.18), 'afade=t=in:d=0.01,afade=t=out:st=0.12:d=0.06'],
  'stage/tick': [tone('0.5*sin(2*PI*2600*t)*exp(-70*t)+0.2*sin(2*PI*5200*t)*exp(-90*t)', 0.07), 'afade=t=out:st=0.05:d=0.02'],
  'stage/ding': [tone('0.32*sin(2*PI*1320*t)*exp(-3.5*t)+0.16*sin(2*PI*2640*t)*exp(-5*t)+0.06*sin(2*PI*3960*t)*exp(-7*t)', 1.0), 'afade=t=in:d=0.005'],
  'stage/whoosh': [noise('white', 0.6), 'lowpass=f=1100,highpass=f=120,afade=t=in:d=0.3:curve=qsin,afade=t=out:st=0.3:d=0.3:curve=qsin,volume=0.9'],
  'stage/pop': [tone('0.6*sin(2*PI*(520*t-1600*t*t))*exp(-35*t)', 0.09), 'afade=t=in:d=0.002,afade=t=out:st=0.07:d=0.02'],
  'stage/click': [tone('0.5*sin(2*PI*3800*t)*exp(-140*t)+0.3*sin(2*PI*1200*t)*exp(-100*t)', 0.04), 'afade=t=out:st=0.03:d=0.01'],
  'stage/thud': [tone('0.8*sin(2*PI*(90*t-90*t*t))*exp(-11*t)', 0.35), 'lowpass=f=400,afade=t=in:d=0.003'],
};
// the typewriter: eight keys, each a short click on a slightly different pitch
for (let i = 1; i <= 8; i++) {
  const f = 1700 + i * 190, g = 900 + i * 70;
  SOUNDS[`stage/type${i}`] = [tone(`0.45*sin(2*PI*${f}*t)*exp(-120*t)+0.25*sin(2*PI*${g}*t)*exp(-60*t)`, 0.06), 'afade=t=out:st=0.045:d=0.015'];
}

fs.mkdirSync(path.join(OUT, 'stage'), { recursive: true });
let made = 0;
for (const [name, [src, af]] of Object.entries(SOUNDS)) {
  const file = path.join(OUT, `${name}.wav`);
  if (!force && fs.existsSync(file)) continue;
  execFileSync(tool('ffmpeg'), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', src, '-af', af, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', file]);
  made++;
}
console.log(`sfx: ${made} made, ${Object.keys(SOUNDS).length - made} already there (${OUT})`);
