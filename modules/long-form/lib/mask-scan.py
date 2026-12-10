#!/usr/bin/env python3
"""mask-scan.py <alpha.raw> <w> <h>: how much of the speaker's cutout mask is a half-transparent motion trail or a stray
piece of the room, at its worst frame. Gray 8 bit frames, w x h each.

Why: a fast
hand leaves a half-transparent trail in the mask, and the mask sometimes grabs a thin thing in the room behind the hand
(a stick or a lamp pole). Centered over the room plate neither shows. When a side card slides them sideways the room
behind no longer lines up, and the trail reads as a ghost hand, the stray as a floating stick.
Prints {trail, stray, worst_frame}; render.mjs keeps them centered where they pass the limits (lib/mask-check.mjs).
"""
import json, sys
import numpy as np
from scipy import ndimage

path, w, h = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
a = np.fromfile(path, dtype=np.uint8)
n = len(a) // (w * h)
a = a[: n * w * h].reshape(n, h, w)
best = {'trail': 0, 'stray': 0, 'worst_frame': 0}
for i in range(n):
    f = a[i].astype(np.float32) / 255
    solid = f >= 0.5
    lab, k = ndimage.label(solid)
    sizes = ndimage.sum(solid, lab, range(1, k + 1)) if k else []
    body = max(sizes) if k else 0
    stray = int(sum(s for s in sizes if s < body)) if k > 1 else 0
    # a soft band away from the body's own edge is a trail (an edge is soft for a few pixels anyway)
    edge = ndimage.binary_dilation(solid, iterations=3) & ~ndimage.binary_erosion(solid, iterations=3)
    trail = int((((f > 0.12) & (f < 0.8)) & ~edge).sum())
    if trail + 3 * stray > best['trail'] + 3 * best['stray']:
        best = {'trail': trail, 'stray': stray, 'worst_frame': i}
print(json.dumps(best))
