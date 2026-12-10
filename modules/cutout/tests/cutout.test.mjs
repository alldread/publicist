import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pythonBin, tool } from '../../../lib/env.mjs';
import { gapsOf, gradient, fit, modelDir } from '../lib.mjs';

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
  assert.deepEqual(r.spans, [[2.33, 3]]);
});

test('backgrounds without a GPU: the brand gradient and a picture fitted to size', { skip: hasFF ? false : 'no ffmpeg' }, () => {
  const dir = tmp();
  try {
    const g = gradient(path.join(dir, 'g.png'), { w: 640, h: 360, from: '#14201A', to: '#E0A526' });
    assert.equal(size(g), '640,360');
    const f = fit(g, path.join(dir, 'f.png'), { w: 300, h: 300 });
    assert.equal(size(f), '300,300');
    const px = execFileSync(tool('ffmpeg'), ['-v', 'error', '-i', g, '-vf', 'scale=1:2', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 20 });
    assert.ok(px[0] < 80 && px[3] > 120, `top ${px[0]} bottom ${px[3]}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const u2net = path.join(process.env.U2NET_HOME || path.join(os.homedir(), '.u2net'), 'u2net.onnx');
test('a still cut out on this computer with rembg is a transparent PNG of the same size', { skip: pyHas('rembg, PIL') && fs.existsSync(u2net) ? false : 'needs rembg in the publicist python and its u2net model already downloaded' }, async () => {
  const { cutoutStill } = await import('../lib.mjs');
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
test('a video matte on this computer with MediaPipe writes a gray matte the size of the clip', { skip: hasFF && pyHas('mediapipe, cv2') && fs.existsSync(selfie) ? false : 'needs mediapipe in the publicist python and the selfie segmenter in MEDIAPIPE_MODEL_DIR' }, () => {
  const dir = tmp();
  try {
    execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:d=1:r=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(dir, 'in.mp4')]);
    const out = execFileSync(PY, [path.join(HERE, 'cutout.py'), 'matte', path.join(dir, 'in.mp4'), path.join(dir, 'a.mp4'), selfie, '--ffmpeg', tool('ffmpeg')], { encoding: 'utf8' });
    const r = JSON.parse(out.trim().split('\n').pop());
    assert.equal(r.frames, 10);
    assert.equal(size(path.join(dir, 'a.mp4')), '320,240');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const VENV_PY = PY;
const ok = fs.existsSync(VENV_PY) && spawnSync(VENV_PY, ['-c', 'import numpy, cv2'], { encoding: 'utf8' }).status === 0;
test('floating figures and crumbs go, the microphone window and small enclosed gaps are filled', { skip: !ok }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-mask-'));
  fs.mkdirSync(path.join(dir, 'in'));
  const make = `
import numpy as np, cv2, sys
d = sys.argv[1]; H, W = 960, 810
m = np.zeros((H, W), np.uint8)
cv2.rectangle(m, (200, 400), (620, 960), 255, -1)
cv2.rectangle(m, (380, 650), (470, 760), 0, -1)
cv2.rectangle(m, (410, 760), (424, 960), 0, -1)
cv2.rectangle(m, (40, 120), (110, 260), 255, -1)
cv2.rectangle(m, (20, 800), (32, 812), 255, -1)
cv2.rectangle(m, (230, 450), (330, 640), 0, -1)
cv2.rectangle(m, (640, 300), (800, 960), 255, -1)
cv2.imwrite(d + '/in/0001.png', m)
`;
  fs.writeFileSync(path.join(dir, 'make.py'), make);
  execFileSync(VENV_PY, [path.join(dir, 'make.py'), dir]);
  const out = execFileSync(VENV_PY, [path.join(HERE, 'cutout.py'), 'mask-clean', path.join(dir, 'in'), path.join(dir, 'out')], { encoding: 'utf8' });
  assert.match(out, /2 floating regions dropped/);
  const probe = `
import cv2, sys, json
m = cv2.imread(sys.argv[1], 0)
print(json.dumps({'painting': int(m[190, 75]), 'crumb': int(m[806, 26]), 'window': int(m[700, 425]), 'stem': int(m[850, 417]), 'body': int(m[500, 500]), 'arm': int(m[600, 700]), 'gap': int(m[545, 280]), 'room': int(m[100, 400])}))
`;
  fs.writeFileSync(path.join(dir, 'probe.py'), probe);
  const v = JSON.parse(execFileSync(VENV_PY, [path.join(dir, 'probe.py'), path.join(dir, 'out', '0001.png')], { encoding: 'utf8' }));
  assert.equal(v.painting, 0, 'the painted figure is gone');
  assert.equal(v.crumb, 0, 'the crumb is gone');
  assert.equal(v.window, 255, 'the microphone window is filled');
  assert.equal(v.stem, 255, 'the leak beside the stem is sealed');
  assert.equal(v.body, 255);
  assert.equal(v.arm, 255, 'a second bottom region stays');
  assert.equal(v.gap, 255, 'an enclosed gap under 4 percent of the frame is filled (the desk shows there)');
  assert.equal(v.room, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
