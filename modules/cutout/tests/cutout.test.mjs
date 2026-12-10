// The no GPU paths of the cutout module, offline:
//   the matte coverage check (pure), the brand gradient and picture fit (local ffmpeg), the rembg still cutout and the
//   MediaPipe video matte (the social-machine python; each skipped when its package or model file is not there yet).
// node --test modules/cutout/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pythonBin, tool } from '../../../lib/env.mjs';
import { gapsOf } from '../lib/matte.mjs';
import { gradient, fit } from '../lib/plate.mjs';
import { modelDir } from '../lib/models.mjs';

const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PY = pythonBin();
const pyHas = (mods) => fs.existsSync(PY) && spawnSync(PY, ['-c', `import ${mods}`], { encoding: 'utf8' }).status === 0;
const hasFF = spawnSync(tool('ffmpeg'), ['-version'], { encoding: 'utf8' }).status === 0;
const size = (file) => execFileSync(tool('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim();
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sm-cutout-test-'));

test('coverage: a stretch over half a second with no person is reported, a short blink is not', () => {
  const frame = (on) => Buffer.alloc(3072, on ? 255 : 0);
  const frames = [...Array(30).fill(1), ...Array(10).fill(0), ...Array(30).fill(1), ...Array(20).fill(0), ...Array(5).fill(1)].map(frame);
  const r = gapsOf(Buffer.concat(frames), 30);
  assert.equal(r.frames, 95);
  assert.equal(r.empty, 30);
  assert.deepEqual(r.spans, [[2.33, 3]]);   // 20 empty frames (0.67 s) is a gap; 10 (0.33 s) is not
});

test('backgrounds without a GPU: the brand gradient and a picture fitted to size', { skip: hasFF ? false : 'no ffmpeg' }, () => {
  const dir = tmp();
  try {
    const g = gradient(path.join(dir, 'g.png'), { w: 640, h: 360, from: '#14201A', to: '#E0A526' });
    assert.equal(size(g), '640,360');
    const f = fit(g, path.join(dir, 'f.png'), { w: 300, h: 300 });
    assert.equal(size(f), '300,300');
    // top is the first colour, bottom the second
    const px = execFileSync(tool('ffmpeg'), ['-v', 'error', '-i', g, '-vf', 'scale=1:2', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 20 });
    assert.ok(px[0] < 80 && px[3] > 120, `top ${px[0]} bottom ${px[3]}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const u2net = path.join(process.env.U2NET_HOME || path.join(os.homedir(), '.u2net'), 'u2net.onnx');
test('a still cut out on this computer with rembg is a transparent PNG of the same size', { skip: pyHas('rembg, PIL') && fs.existsSync(u2net) ? false : 'needs rembg in the social-machine python and its u2net model already downloaded' }, async () => {
  const { cutoutStill } = await import('../lib/still.mjs');
  const dir = tmp();
  try {
    const draw = `from PIL import Image, ImageDraw
im = Image.new('RGB', (640, 480), (210, 214, 220)); d = ImageDraw.Draw(im)
d.ellipse((260, 80, 380, 230), fill=(190, 140, 110)); d.rounded_rectangle((200, 220, 440, 480), 60, fill=(40, 60, 120))
im.save('${dir}/in.png')`;
    assert.equal(spawnSync(PY, ['-c', draw]).status, 0);
    const r = await cutoutStill(path.join(dir, 'in.png'), path.join(dir, 'out.png'), { engine: 'rembg' });
    assert.equal(r.engine, 'rembg');
    const info = execFileSync(PY, ['-c', `from PIL import Image; im = Image.open('${dir}/out.png'); a = im.getchannel('A'); print(im.mode, *im.size, a.getextrema()[1] > 0)`], { encoding: 'utf8' }).trim();
    assert.equal(info, 'RGBA 640 480 True');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const selfie = path.join(modelDir(), 'selfie_segmenter.tflite');
test('a video matte on this computer with MediaPipe writes a gray matte the size of the clip', { skip: hasFF && pyHas('mediapipe, cv2') && fs.existsSync(selfie) ? false : 'needs mediapipe in the social-machine python and the selfie segmenter in MEDIAPIPE_MODEL_DIR' }, () => {
  const dir = tmp();
  try {
    execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:d=1:r=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(dir, 'in.mp4')]);
    const out = execFileSync(PY, [path.join(HERE, 'local_matte.py'), path.join(dir, 'in.mp4'), path.join(dir, 'a.mp4'), selfie, '--ffmpeg', tool('ffmpeg')], { encoding: 'utf8' });
    const r = JSON.parse(out.trim().split('\n').pop());
    assert.equal(r.frames, 10);
    assert.equal(size(path.join(dir, 'a.mp4')), '320,240');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
