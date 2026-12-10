// Framing math: node --test modules/long-form/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { baseSize, cropFor, faceInFrame } from '../lib/frame.mjs';

test('base sizes per look', () => {
  assert.deepEqual(baseSize('studio', 'long'), { w: 1920, h: 1080 });
  assert.deepEqual(baseSize('studio', 'short'), { w: 1620, h: 1920, srcW: 1620 });
  assert.deepEqual(baseSize('letterbox', 'short'), { w: 1080, h: 810 });
  assert.deepEqual(baseSize('fullframe', 'short'), { w: 1080, h: 1920 });
});

test('the stage short from a 16:9 camera matches the hand made trial crop (911 wide, face centred)', () => {
  const c = cropFor({ w: 1920, h: 1080 }, { w: 1620, h: 1920 }, { x: 1072, y: 400 });
  assert.equal(c.ch, 1080);
  assert.ok(Math.abs(c.cw - 911) <= 1, `cw ${c.cw}`);
  assert.equal(c.cx, Math.round(1072 - c.cw / 2));
  assert.match(c.vf, /^crop=\d+:1080:\d+:0,scale=1620:1920/);
});

test('a crop never leaves the picture', () => {
  const c = cropFor({ w: 1920, h: 1080 }, { w: 1080, h: 1920 }, { x: 1900, y: 400 });
  assert.equal(c.cx + c.cw, 1920);
  const d = cropFor({ w: 1920, h: 1080 }, { w: 1080, h: 1920 }, { x: 10, y: 400 });
  assert.equal(d.cx, 0);
});

test('same shape: just a scale', () => {
  const c = cropFor({ w: 3840, h: 2160 }, { w: 1920, h: 1080 }, null);
  assert.equal(c.vf, 'scale=1920:1080:flags=lanczos');
});

test('a vertical phone video in the 16:9 YouTube video is fitted over its own blur', () => {
  const c = cropFor({ w: 1080, h: 1920 }, { w: 1920, h: 1080 }, { x: 540, y: 700 });
  assert.equal(c.mode, 'fit');
  assert.match(c.vf, /gblur/);
});

test('a 4:3 letterbox crop from a tall source keeps the face 40 percent down', () => {
  const c = cropFor({ w: 1080, h: 1920 }, { w: 1080, h: 810 }, { x: 540, y: 600 });
  assert.equal(c.cw, 1080); assert.equal(c.ch, 810);
  assert.equal(c.cy, Math.round(600 - 810 * 0.4));
});

test('faceInFrame maps the face into the 1080 wide stage frame', () => {
  const out = { w: 1620, h: 1920 };
  const c = cropFor({ w: 1920, h: 1080 }, out, { x: 1072, y: 480 });
  const f = faceInFrame(c, out, { x: 1072, y: 480, w: 150, h: 190 }, 1080);
  assert.ok(Math.abs(f.x - 540) <= 2, `x ${f.x}`);
  assert.equal(f.box.length, 4);
  assert.ok(f.box[0] < f.x && f.box[0] + f.box[2] > f.x && f.box[1] < f.y, 'the head box holds the face');
  assert.ok(Math.abs(f.y - 853) <= 2, `y ${f.y}`);
});
