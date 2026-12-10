"""local_plate.py: an empty room plate on a plain computer (no graphics card).

The GPU path paints the room behind the person with an image edit model. Without a card, this fills the person's
area from the pixels around it (OpenCV inpainting, Telea), then softens the whole plate so the patch does not read as
a patch. The stage looks blur and darken the room behind the person anyway; check the plate by eye before using it.

Usage: python local_plate.py <frame.png> <mask.png|-> <out.png> [--grow 0.04] [--blur 6]
  mask: white where the person is (any size; scaled to the frame). '-' = no mask (only the softening).
"""
import argparse
import numpy as np
import cv2

ap = argparse.ArgumentParser()
ap.add_argument('frame'); ap.add_argument('mask'); ap.add_argument('out')
ap.add_argument('--grow', type=float, default=0.04); ap.add_argument('--blur', type=float, default=6.0)
a = ap.parse_args()

img = cv2.imread(a.frame, cv2.IMREAD_COLOR)
if img is None:
    raise SystemExit(f'could not read {a.frame}')
H, W = img.shape[:2]
if a.mask != '-':
    m = cv2.imread(a.mask, cv2.IMREAD_GRAYSCALE)
    m = cv2.resize(m, (W, H), interpolation=cv2.INTER_LINEAR)
    m = (m > 40).astype(np.uint8) * 255
    k = max(3, int(a.grow * max(W, H))) | 1
    m = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    # inpaint at half size (a large hole fills faster and smoother), then back to full size inside the hole only
    small = cv2.resize(img, (W // 2, H // 2), interpolation=cv2.INTER_AREA)
    sm = cv2.resize(m, (W // 2, H // 2), interpolation=cv2.INTER_NEAREST)
    filled = cv2.inpaint(small, sm, 9, cv2.INPAINT_TELEA)
    filled = cv2.resize(filled, (W, H), interpolation=cv2.INTER_CUBIC)
    soft = cv2.GaussianBlur(m, (0, 0), k / 6).astype(np.float32)[..., None] / 255
    img = (img * (1 - soft) + filled * soft).astype(np.uint8)
if a.blur > 0:
    img = cv2.GaussianBlur(img, (0, 0), a.blur)
cv2.imwrite(a.out, img)
print(a.out)
