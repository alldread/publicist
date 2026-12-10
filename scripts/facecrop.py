#!/usr/bin/env python3
"""
facecrop.py — compute a face-centered crop box of a target aspect ratio.

Detector: YuNet DNN (cv2.FaceDetectorYN) — handles hats, glasses, and off-axis
heads that defeat the Haar cascade (which famously locked onto a wall painting
instead of the speaker). Model downloads once to ~/.cache/social-machine/models/ (or FACECROP_MODEL).
Falls back to the bundled Haar cascade if the model is unavailable.

Selection: all detections across all sample frames are collected, small faces
(<12% of frame height — gallery thumbnails, background art) are dropped, the
rest are clustered by horizontal center, and the dominant cluster (seen in the
most frames; tie-break = largest faces) anchors the crop at its median center.
Falls back to center crop if no face is found.

Usage:
  facecrop.py --aspect 9:16 frame1.jpg [frame2.jpg ...]
  facecrop.py --aspect 1080:1190 --debug frame1.jpg frame2.jpg ...
Output (stdout, JSON): {"x":int,"y":int,"w":int,"h":int,"W":int,"H":int,"face":bool}
Run with the social-machine python (~/.config/social-machine/venv/bin/python, made by doctor.mjs --install).
Needs opencv-python-headless and numpy.
"""
import sys, os, json, argparse
import cv2
import numpy as np

MODEL_URL = "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx"
MODEL_PATH = os.environ.get("FACECROP_MODEL") or os.path.expanduser("~/.cache/social-machine/models/face_detection_yunet_2023mar.onnx")

ap = argparse.ArgumentParser()
ap.add_argument("frames", nargs="+")
ap.add_argument("--aspect", default="9:16", help="target W:H, e.g. 9:16 or 1080:1190")
ap.add_argument("--debug", action="store_true", help="print per-frame detections + clustering to stderr")
ap.add_argument("--zoom", type=float, default=None,
                help="if a face is found, size the crop to face_h*ZOOM instead of the full frame height "
                     "(tighter framing for wide-shot sources; e.g. 4.0). Default: largest fitting crop.")
ap.add_argument("--hint", default=None,
                help="'x,y' in source pixels: when more than one face cluster is found, take the one nearest "
                     "this point (the caller picks the speaker once from a frame; someone seated beside the speaker "
                     "can be the bigger face). Default: the dominant cluster.")
ap.add_argument("--track", action="store_true",
                help="also output the speaker's position in EVERY input frame (frames in time order): "
                     "'track': [{i, cx, cy, h} | null], following the detection nearest the previous one, "
                     "so a crop can pan with the speaker between cuts")
args = ap.parse_args()

aw, ah = (float(x) for x in args.aspect.split(":"))
target = aw / ah


def get_yunet():
    if not os.path.exists(MODEL_PATH):
        try:
            import urllib.request
            os.makedirs(os.path.dirname(MODEL_PATH), exist_ok=True)
            urllib.request.urlretrieve(MODEL_URL, MODEL_PATH)
        except Exception as e:
            print(f"facecrop: YuNet model download failed ({e}), falling back to Haar", file=sys.stderr)
            return None
    try:
        return cv2.FaceDetectorYN.create(MODEL_PATH, "", (320, 320), score_threshold=0.6)
    except Exception as e:
        print(f"facecrop: YuNet init failed ({e}), falling back to Haar", file=sys.stderr)
        return None


yunet = get_yunet()
haar = None if yunet else cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")

W = H = None
dets = []  # (frame_idx, cx, cy, area)
for i, fp in enumerate(args.frames):
    img = cv2.imread(fp)
    if img is None:
        continue
    H, W = img.shape[:2]
    # relative min size: a real speaker face is big; thumbnails/background art are not.
    # A wide stage shot (--zoom / --track) is the exception: at 4K his face is about 5% of the height.
    min_side = max(60, int(H * (0.04 if (args.zoom or args.track) else 0.12)))
    if yunet is not None:
        yunet.setInputSize((W, H))
        _, faces = yunet.detect(img)
        boxes = [(f[0], f[1], f[2], f[3]) for f in (faces if faces is not None else [])]
    else:
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        boxes = haar.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=6,
                                      minSize=(min_side, min_side))
    for (x, y, w, h) in boxes:
        keep = min(w, h) >= min_side
        if args.debug:
            print(f"facecrop: frame {i} face cx={x + w/2:.0f} cy={y + h/2:.0f} "
                  f"w={w:.0f} h={h:.0f}{'' if keep else '  (dropped: too small)'}", file=sys.stderr)
        if keep:
            dets.append((i, x + w / 2, y + h / 2, w * h, h))

if W is None:
    print(json.dumps({"error": "no readable frames"}))
    sys.exit(1)

found = len(dets) > 0
if found:
    # cluster detections by horizontal center (within 15% of frame width; 8% on a wide stage shot, where
    # two people a few feet apart would otherwise merge into one cluster centered between them)
    clusters = []
    tol = 0.08 if (args.zoom or args.track) else 0.15
    for d in sorted(dets, key=lambda d: d[1]):
        if clusters and abs(d[1] - np.median([m[1] for m in clusters[-1]])) <= tol * W:
            clusters[-1].append(d)
        else:
            clusters.append([d])
    # dominant cluster: most distinct frames agree; tie-break = largest total face area.
    # With --hint and several clusters: the cluster whose center is nearest the hint wins (that is the speaker).
    best = max(clusters, key=lambda c: (len({m[0] for m in c}), sum(m[3] for m in c)))
    if (args.zoom or args.track) and len(clusters) > 1 and not args.hint:
        # a wide stage shot: the speaker is the face nearest the camera, so the largest median face wins
        # (an audience member three rows back is a third of the speaker's size); someone seated beside the speaker needs --hint
        best = max(clusters, key=lambda c: np.median([m[4] for m in c]))
    if args.hint and len(clusters) > 1:
        hx, hy = (float(v) for v in args.hint.split(","))
        best = min(clusters, key=lambda c: (np.median([m[1] for m in c]) - hx) ** 2 + (np.median([m[2] for m in c]) - hy) ** 2)
    cx = float(np.median([m[1] for m in best]))
    cy = float(np.median([m[2] for m in best]))
    face_h = float(np.median([m[4] for m in best]))
    if args.debug:
        print(f"facecrop: {len(clusters)} cluster(s); picked {len(best)} det(s) "
              f"across {len({m[0] for m in best})} frame(s) at cx={cx:.0f} cy={cy:.0f}",
              file=sys.stderr)
else:
    cx, cy = W / 2, H / 2

# biggest crop of target aspect that fits the frame
if W / H > target:
    crop_h = H
    crop_w = crop_h * target
else:
    crop_w = W
    crop_h = crop_w / target
crop_w = min(crop_w, W)
crop_h = min(crop_h, H)

# optional zoom: tighten the crop around the face instead of taking the full frame height
if args.zoom and found:
    zh = min(H, face_h * args.zoom)
    zw = zh * target
    if zw > W:
        zw = W
        zh = zw / target
    crop_w, crop_h = zw, zh

# center on face, bias slightly so eyes sit in upper third for solo verticals
x0 = cx - crop_w / 2
if args.zoom and found:
    # tight mode: anchor the head near the top (~10% headroom) so there's no dead space above it
    y0 = (cy - face_h / 2) - 0.10 * crop_h
else:
    y0 = cy - crop_h / 2 - (crop_h * 0.06 if target < 1 else 0)
x = max(0, min(x0, W - crop_w))
y = max(0, min(y0, H - crop_h))
if abs(x - x0) > 1:
    print(f"facecrop: clamp shifted crop x by {x - x0:+.0f}px (face near frame edge)",
          file=sys.stderr)

out = {
    "x": int(round(x)), "y": int(round(y)),
    "w": int(round(crop_w)), "h": int(round(crop_h)),
    "W": W, "H": H, "face": found
}
if args.track:
    # per frame: the detection nearest to where the speaker was in the previous frame (start at the cluster
    # center), so a second face in the room (a seated member) never steals the crop; a jump of more
    # than a quarter of the frame is treated as a miss and the previous position holds
    by_frame = {}
    for d in dets:
        by_frame.setdefault(d[0], []).append(d)
    track = []
    prev = (cx, cy) if found else (W / 2, H / 2)
    for i in range(len(args.frames)):
        cands = by_frame.get(i, [])
        best_d = min(cands, key=lambda d: (d[1] - prev[0]) ** 2 + (d[2] - prev[1]) ** 2) if cands else None
        if best_d is not None and abs(best_d[1] - prev[0]) > 0.25 * W:
            best_d = None
        if best_d is not None:
            prev = (best_d[1], best_d[2])
            track.append({"i": i, "cx": float(best_d[1]), "cy": float(best_d[2]), "h": float(best_d[4])})
        else:
            track.append(None)
    out["track"] = track
    out["face_h"] = float(face_h) if found else None
print(json.dumps(out))
