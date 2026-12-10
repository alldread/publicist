#!/usr/bin/env python3
"""
matte-proof.py: a picture that proves the speaker's cutout, for a person to check by eye.

Row 1: the frame with the speaker tinted red wherever the matte says they are (any part of them that is not red is missed).
Row 2: the cutout alone on a checkerboard (exactly what the studio draws in front of the cards).
A SAM 3 matte can silently lose the speaker at a jump cut; run it on any clip that carries proof cards.

Usage: matte-proof.py <base.mp4> <alpha.mp4> <out.png> <t> [<t> ...]
"""
import sys, cv2, numpy as np

base, alpha, out = sys.argv[1:4]
ts = [float(t) for t in sys.argv[4:]] or [1.0]

def grab(path, t):
    c = cv2.VideoCapture(path); c.set(cv2.CAP_PROP_POS_MSEC, t * 1000); return c.read()[1]

top, bot = [], []
for t in ts:
    f = grab(base, t); a = cv2.resize(grab(alpha, t), (f.shape[1], f.shape[0]))
    m = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY).astype(np.float32)[..., None] / 255
    red = f.astype(np.float32) * (1 - 0.55 * m) + np.array([40, 40, 255], np.float32) * 0.55 * m
    yy, xx = np.mgrid[0:f.shape[0], 0:f.shape[1]]
    checker = (((yy // 24) + (xx // 24)) % 2 * 60 + 90).astype(np.float32)[..., None].repeat(3, 2)
    cut = checker * (1 - m) + f.astype(np.float32) * m
    tw = 360; th = int(round(f.shape[0] * tw / f.shape[1]))
    for img, row in ((red, top), (cut, bot)):
        tile = cv2.resize(img.astype(np.uint8), (tw, th))
        cv2.putText(tile, f'{t}s', (8, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2, cv2.LINE_AA)
        row.append(tile)
cv2.imwrite(out, np.vstack([np.hstack(top), np.hstack(bot)]))
print(out)
