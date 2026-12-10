#!/usr/bin/env python3
"""
layer-check.py: proves the speaker is drawn ON TOP of every proof card in a finished the studio render.

 and "Prove to me that you're cutting the speaker's entire
body out." Where their matte overlaps a card's spot, the final frame must show THE SPEAKER: those pixels are compared with the
same pixels of the base video; a small difference means they are in front. Every frame of every card's window is checked.

Usage: layer-check.py <final.mp4> <edit.json> [--alpha <alpha.mp4>]
  The alpha defaults to <base>.alpha.mp4 next to the plan's base. Prints one line per card and exits 1 if any frame
  shows a card over them (the weekly run then ships that clip's plain version). Exits 2 when the matte itself is empty
  over a card's window, because a check that reads an empty matte proves nothing (a matte that lost the speaker once passed this way).
"""
import sys, json, os, cv2, numpy as np

args = sys.argv[1:]
alpha_arg = None
if '--alpha' in args:
    i = args.index('--alpha'); alpha_arg = args[i + 1]; del args[i:i + 2]
final, plan_path = args[0], args[1]
p = json.load(open(plan_path))
base = p['base'] if os.path.isabs(p['base']) else os.path.join(os.path.dirname(plan_path), p['base'])
alpha = alpha_arg or base[:-4] + '.alpha.mp4'
look = p.get('look', 'fullframe')

def probe(path):
    c = cv2.VideoCapture(path); return int(c.get(3)), int(c.get(4))
bw, bh = probe(base)
# where the base sits on the 1080x1920 canvas (plan-core insetFor): canvas = I + s * base pixel
if look == 'bars':
    vw, vh = (p.get('video') or {}).get('w', bw), (p.get('video') or {}).get('h', bh)
    s, ix, iy = vw / bw, 0, (1920 - vh) // 2
elif look == 'bl':
    s, ix, iy = max(992 / 1080, 1764 / 1920), 44, 78
else:
    s, ix, iy = 1080 / bw, 0, 0

def frames(path):
    c = cv2.VideoCapture(path)
    while True:
        ok, f = c.read()
        if not ok: return
        yield f
F = list(frames(final)); B = list(frames(base))
if not F: sys.exit(f'no frames in {final}: render it first (nothing can be proven without the finished clip)')
A = [cv2.cvtColor(cv2.resize(a, (bw, bh)), cv2.COLOR_BGR2GRAY) for a in frames(alpha)]
fps = 30
bad = empty = False
for c in p.get('cues', []):
    if c.get('render') is False or not c.get('place') or c.get('kind') != 'proof': continue
    pl = c['place']
    # the card's spot in base pixels
    x0, y0 = int((pl['x'] - ix) / s), int((pl['y'] - iy) / s)
    x1, y1 = int((pl['x'] + pl['w'] - ix) / s), int((pl['y'] + pl['h'] - iy) / s)
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(bw, x1), min(bh, y1)
    n, worst, fails, matte_frames = 0, 0.0, [], 0
    for i in range(int(c['t0'] * fps) + 3, min(int(c['t1'] * fps) - 3, len(F), len(B), len(A))):
        if (A[i] > 128).mean() > 0.01: matte_frames += 1
        m = A[i][y0:y1, x0:x1] > 200
        m = cv2.erode(m.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0   # stay off their soft edge
        if m.sum() < 400: continue
        # the final frame's canvas pixels for that base region
        fin = cv2.resize(F[i][iy + int(y0 * s):iy + int(y1 * s), ix + int(x0 * s):ix + int(x1 * s)], (x1 - x0, y1 - y0)).astype(int)
        d = np.abs(fin - B[i][y0:y1, x0:x1].astype(int)).mean(axis=2)[m].mean()
        n += 1; worst = max(worst, d)
        if d > 25: fails.append(round(i / fps, 2))
    if matte_frames == 0:
        empty = True; print(f"{c['id']}: the matte is EMPTY over {c['t0']}-{c['t1']}s, nothing proven"); continue
    bad |= bool(fails)
    print(f"{c['id']}: {n} frames where they overlap the card, worst difference {worst:.1f} -> {'FAIL' if fails else 'ok'}{(' at ' + str(fails[:5])) if fails else ''}")
sys.exit(2 if empty else (1 if bad else 0))
