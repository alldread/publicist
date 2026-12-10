// node --test yt-animatic.test.mjs: room boundaries and breath cuts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneSketch } from '../animatic/yt-animatic.mjs';

test('scene poses cycle in order at breaths, stop at room cuts, and restart on return', () => {
  const heard = Array.from({ length: 30 }, (_, i) => ({ word: 'w', start: i, end: i + 0.6 }));
  const scenes = { 1: { bg: 'room.png', poses: ['a.png', 'b.png'], pose: { x: 0.3, height: 0.92 } }, 2: { bg: 'ipad.png', poses: [] }, 3: { same: '1' }, 4: { same: '3' } };
  const base = sceneSketch([{ n: 1, t0: 0 }, { n: 2, t0: 13 }, { n: 4, t0: 17 }], scenes, heard, 31.5, '/video');
  assert.deepEqual(base.bgs, [{ src: '/video/room.png', t0: 0, t1: 13 }, { src: '/video/ipad.png', t0: 13, t1: 17 }, { src: '/video/room.png', t0: 17, t1: 31.5 }]);
  assert.deepEqual(base.poses.slice(0, 4).map((p) => [p.src, p.t0, p.t1]), [['/video/a.png', 0, 4], ['/video/b.png', 4, 8], ['/video/a.png', 8, 12], ['/video/b.png', 12, 13]]);
  assert.equal(base.poses[4].src, '/video/a.png');
  assert.equal(base.poses[4].t0, 17);
  assert.equal(base.poses.at(-1).t1, 31.5);
  assert.ok(base.poses.every((p) => p.t1 <= 13 || p.t0 >= 17));
  assert.ok(base.poses.every((p) => p.x === 0.3 && p.height === 0.92 && p.flip === false));
  assert.equal('bg' in base, false);
});

test('continuous speech still changes drawing after seven seconds, and silent scenes get a drawing', () => {
  const scenes = { 1: { bg: 'r.png', poses: ['a.png', 'b.png'] } };
  const heard = Array.from({ length: 30 }, (_, i) => ({ word: 'w', start: i * 0.5, end: (i + 1) * 0.5 }));
  const base = sceneSketch([{ n: 1, t0: 0 }], scenes, heard, 16.5, '/video');
  assert.deepEqual(base.poses.map((p) => [p.t0, p.t1]), [[0, 7], [7, 14], [14, 16.5]]);
  assert.equal(sceneSketch([{ n: 1, t0: 1 }], scenes, [], 4, '/video').poses[0].t0, 0);
});

test('bad scene references fail with useful errors', () => {
  const build = (scenes) => sceneSketch([{ n: 1, t0: 0 }], scenes, [], 1, '/video');
  assert.throws(() => build({ 1: { same: '2' }, 2: { same: '1' } }), /same cycle/);
  assert.throws(() => build({ 1: { same: '2' } }), /missing scene 2/);
  assert.throws(() => build({ 1: { bg: 'r.png' } }), /needs bg and poses/);
});
