#!/usr/bin/env python3
import glob, os, sys
import cv2
import numpy as np

mdir, bdir, plate_p, first = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
x0, y0, x1, y1 = map(int, sys.argv[5].split(','))
plate = cv2.imread(plate_p, cv2.IMREAD_COLOR).astype(np.float32) / 255
core_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25))
changed = 0
for bpath in sorted(glob.glob(os.path.join(bdir, '*.png'))):
    i = int(os.path.basename(bpath)[:-4]) - 1
    mpath = os.path.join(mdir, f'{first + i + 1:05d}.png')
    m = cv2.imread(mpath, cv2.IMREAD_UNCHANGED)
    if m is None or m.shape[2] != 4:
        continue
    B = cv2.imread(bpath, cv2.IMREAD_COLOR).astype(np.float32) / 255
    F = m[:, :, :3].astype(np.float32) / 255
    A = m[:, :, 3].astype(np.float32) / 255
    sl = (slice(y0, y1), slice(x0, x1))
    b, p, a, f = B[sl], plate[sl], A[sl], F[sl]
    d = cv2.GaussianBlur(np.abs(b - p).max(axis=2), (5, 5), 0)
    k = np.clip((d - 0.035) / 0.10, 0, 1)
    core = cv2.morphologyEx((a > 0.98).astype(np.uint8), cv2.MORPH_OPEN, core_k).astype(bool)
    na = np.where(core, a, np.minimum(a, k))
    soft = (na > 0.06) & ~core
    keep = cv2.morphologyEx(soft.astype(np.uint8), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))).astype(bool)
    na = np.where(soft & ~keep, 0, na)
    lab = cv2.connectedComponents(((na > 0.06) | core).astype(np.uint8), connectivity=8)[1]
    if lab.max() > 0:
        body = np.bincount(lab[core].ravel()).argmax() if core.any() else np.bincount(lab[lab > 0].ravel()).argmax()
        na = np.where((lab != body) & (lab > 0), 0, na)
        core &= lab == body
    na = cv2.GaussianBlur(na, (3, 3), 0)
    na[core] = a[core]
    part = (na > 0.04) & (na < 0.98)
    fg = (b - (1 - na[..., None]) * p) / np.maximum(na[..., None], 0.04)
    fg = np.clip(fg, np.minimum(f, b) - 0.08, np.maximum(f, b) + 0.08)
    nf = np.where(part[..., None], np.clip(fg, 0, 1), f)
    A[sl], F[sl] = na, nf
    out = np.dstack([(F * 255 + 0.5).astype(np.uint8), (A * 255 + 0.5).astype(np.uint8)])
    cv2.imwrite(mpath, out)
    changed += 1
print(f'repaired {changed} frames')
