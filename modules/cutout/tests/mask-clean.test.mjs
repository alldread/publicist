// The SAM mask clean up (gpu/mask_clean.py), on synthetic masks, with the social-machine python's numpy and OpenCV:
// node --test modules/cutout/tests/*.test.mjs   (skipped when that python has no OpenCV)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pythonBin } from '../../../lib/env.mjs';

const VENV_PY = pythonBin();
const GPU = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'gpu');
const ok = fs.existsSync(VENV_PY) && spawnSync(VENV_PY, ['-c', 'import numpy, cv2'], { encoding: 'utf8' }).status === 0;
test('floating figures and crumbs go, the microphone window and small enclosed gaps are filled', { skip: !ok }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-mask-'));
  fs.mkdirSync(path.join(dir, 'in'));
  const make = `
import numpy as np, cv2, sys
d = sys.argv[1]; H, W = 960, 810
m = np.zeros((H, W), np.uint8)
cv2.rectangle(m, (200, 400), (620, 960), 255, -1)        # the speaker, down to the bottom of the frame
cv2.rectangle(m, (380, 650), (470, 760), 0, -1)          # the window where SAM lost the microphone capsule
cv2.rectangle(m, (410, 760), (424, 960), 0, -1)          # ...leaking out beside the stem (14 px)
cv2.rectangle(m, (40, 120), (110, 260), 255, -1)         # a person in a painting, high on the wall
cv2.rectangle(m, (20, 800), (32, 812), 255, -1)          # a crumb on the desk (a bottle cap)
cv2.rectangle(m, (230, 450), (330, 640), 0, -1)          # a big enclosed gap (6 percent of the frame would be 46656 px; this is 19000)
cv2.rectangle(m, (640, 300), (800, 960), 255, -1)        # a second big region at the bottom (the microphone arm), kept
cv2.imwrite(d + '/in/0001.png', m)
`;
  fs.writeFileSync(path.join(dir, 'make.py'), make);
  execFileSync(VENV_PY, [path.join(dir, 'make.py'), dir]);
  const out = execFileSync(VENV_PY, [path.join(GPU, 'mask_clean.py'), path.join(dir, 'in'), path.join(dir, 'out')], { encoding: 'utf8' });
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
