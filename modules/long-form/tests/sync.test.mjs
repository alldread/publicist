// Camera sync by sound: node --test modules/long-form/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fft, xcorr, envelope, findOffset, pcm16 } from '../lib/sync.mjs';

// a deterministic "room": bursts of noise (words) with silences, the way speech looks to the envelope
function room(sr, secs, seed = 7) {
  let s = seed; const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  const x = new Float32Array(sr * secs);
  let t = 0;
  while (t < x.length) {
    const on = Math.floor(sr * (0.15 + Math.abs(rnd()) * 0.5)), off = Math.floor(sr * (0.05 + Math.abs(rnd()) * 0.4));
    const amp = 0.2 + Math.abs(rnd()) * 0.6;
    for (let i = t; i < Math.min(x.length, t + on); i++) x[i] = amp * rnd();
    t += on + off;
  }
  return x;
}

test('fft round trip', () => {
  const re = Float64Array.from([1, 2, 3, 4, 0, -1, 5, 2]), im = new Float64Array(8);
  const keep = Float64Array.from(re);
  fft(re, im); fft(re, im, true);
  for (let i = 0; i < 8; i++) assert.ok(Math.abs(re[i] - keep[i]) < 1e-9);
});

test('xcorr finds a plain shift', () => {
  const a = Float64Array.from([0, 0, 0, 1, 2, 1, 0, 0]), b = Float64Array.from([1, 2, 1]);
  const { c, zero } = xcorr(a, b);
  let best = -Infinity, at = 0;
  for (let k = -zero; k < a.length; k++) if (c[k + zero] > best) { best = c[k + zero]; at = k; }
  assert.equal(at, 3);
});

test('envelope is per block and only rises', () => {
  const e = envelope(Float32Array.from([0, 0, 1, 1, 0, 0, 1, 1]), 8, 4);
  assert.deepEqual([...e], [0, 1, 0, 1]);
});

test('second camera that started 3.25 s late, different level, own noise', () => {
  const sr = 4000, a = room(sr, 60);
  const lag = 3.25, b = new Float32Array(sr * 50);
  let s = 3; const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (let i = 0; i < b.length; i++) b[i] = 0.5 * a[i + Math.round(lag * sr)] + 0.05 * rnd();
  const r = findOffset(a, b, sr, { maxLag: 30 });
  assert.ok(Math.abs(r.offset - lag) < 0.002, `offset ${r.offset}`);
  assert.equal(r.synced, true);
});

test('camera that started first gives a negative offset', () => {
  const sr = 4000, a = room(sr, 40, 11), lag = 1.5;
  const b = new Float32Array(sr * 45);
  for (let i = 0; i < a.length; i++) b[i + Math.round(lag * sr)] = 0.8 * a[i];
  const r = findOffset(a, b, sr, { maxLag: 10 });
  assert.ok(Math.abs(r.offset + lag) < 0.002, `offset ${r.offset}`);
});

test('two unrelated takes are not synced', () => {
  const sr = 4000;
  const r = findOffset(room(sr, 40, 1), room(sr, 40, 99), sr, { maxLag: 10 });
  assert.equal(r.synced, false, `confidence ${r.confidence}`);
});

test('pcm16 decodes little endian', () => {
  const b = Buffer.alloc(4); b.writeInt16LE(16384, 0); b.writeInt16LE(-32768, 2);
  assert.deepEqual([...pcm16(b)], [0.5, -1]);
});

// real footage (skipped unless LONG_FORM_SYNC_SAMPLE names a talking video of 30 s or more): the file against a copy
// that starts 4.2 s in, the way a second camera started late would sound
const REAL = process.env.LONG_FORM_SYNC_SAMPLE || '';
test('real footage: a late started copy lines up', { skip: !REAL || !fs.existsSync(REAL) }, () => {
  const pcm = (ss, t) => pcm16(execFileSync('ffmpeg', ['-v', 'error', '-ss', String(ss), '-t', String(t), '-i', REAL, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 1 << 26 }));
  const a = pcm(0, 31), b = pcm(4.2, 25);
  const r = findOffset(a, b, 8000, { maxLag: 20 });
  assert.ok(Math.abs(r.offset - 4.2) < 0.01, `offset ${r.offset}`);
  assert.equal(r.synced, true);
});
