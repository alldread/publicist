# mask_clean.py: keep only the person at the desk in a SAM mask sequence. Run it with any python that has numpy and OpenCV.
# SAM 3 asked for "person, microphone, microphone stand" also finds people in paintings and photos on the wall. Every
# region of a frame that reaches the bottom part of the picture (the speaker, their arms on the desk, the microphone on
# its arm) stays; a region floating higher up (a painted
# figure, a face in a frame on the shelf) goes. The soft edge of what stays is kept as SAM drew it.
# Runs on the GPU box with CorridorKey's own Python, or anywhere with numpy and OpenCV.   python mask_clean.py <in_pngs> <out_pngs> [--bottom 0.72]
import os, sys, glob, argparse
import numpy as np, cv2

ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('dst'); ap.add_argument('--bottom', type=float, default=0.72)
a = ap.parse_args()
os.makedirs(a.dst, exist_ok=True)
names = sorted(os.path.basename(p) for p in glob.glob(os.path.join(a.src, '*.png')))
dropped = 0
for n in names:
    m = cv2.imread(os.path.join(a.src, n), cv2.IMREAD_GRAYSCALE)
    H = m.shape[0]
    count, labels, stats, _ = cv2.connectedComponentsWithStats((m > 60).astype(np.uint8), connectivity=8)
    keep = np.zeros(count, bool)
    big = stats[1:, cv2.CC_STAT_AREA].max() if count > 1 else 0
    for k in range(1, count):
        y, h, area = stats[k, cv2.CC_STAT_TOP], stats[k, cv2.CC_STAT_HEIGHT], stats[k, cv2.CC_STAT_AREA]
        # reaches the bottom part of the picture, and is not a crumb (a bottle or a pen on the desk)
        keep[k] = (y + h) >= a.bottom * H and area >= 0.03 * big
    dropped += int(count - 1 - keep[1:].sum())
    kept = keep[labels].astype(np.uint8)
    # holes inside what stays are filled: SAM sometimes drops the microphone's capsule in front of their shirt and leaves
    # a window in them. A narrow leak (the gap beside the microphone's stem) is sealed first (a close 2.6 percent of the height);
    # a hole is anything enclosed up to 4 percent of the frame. A bigger enclosed area is real room and stays open; a
    # filled arm loop shows the real desk, which is what the set look puts under their arms anyway.
    ks = int(0.026 * H) | 1
    kept = cv2.morphologyEx(kept, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ks, ks)))
    inv = (1 - kept).astype(np.uint8)
    hc, hl, hs, _ = cv2.connectedComponentsWithStats(inv, connectivity=4)
    small = np.zeros(hc, bool)
    for k in range(1, hc):
        x0, y0, w0, h0, ar = hs[k]
        touches = x0 == 0 or y0 == 0 or x0 + w0 >= m.shape[1] or y0 + h0 >= H
        small[k] = (not touches) and ar < 0.04 * m.size
    holes = small[hl]
    region = cv2.dilate(kept, np.ones((7, 7), np.uint8)) > 0
    out = np.where(region, m, 0).astype(np.uint8)
    # the inside is solid (filled holes, sealed leaks, and where two SAM objects meet, e.g. the microphone over their
    # hands, their masks leave faint seams); only the outer edge keeps SAM's soft values
    full = ((kept > 0) | holes).astype(np.uint8)
    out[cv2.erode(full, np.ones((5, 5), np.uint8)) > 0] = 255
    cv2.imwrite(os.path.join(a.dst, n), out)
print(len(names), 'frames', dropped, 'floating regions dropped', flush=True)
