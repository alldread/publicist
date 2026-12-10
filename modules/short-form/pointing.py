#!/usr/bin/env python3
"""
pointing.py: where the speaker's face is and where a finger points, frame by frame (MediaPipe, local, free).

Writes <track.json> for the studio renderer: {fps, w, h, frames:[{t, face:[x,y,w,h]|null, tip:[x,y]|null, pointing, dir}],
spans:[{t0, t1, side, tip:[x,y]}]} in the clip's pixels at 1080 wide (1080x1920 for vertical footage, 1080x810 for a 4:3 base). A callout anchors to `tip` while the speaker points and
parks when the hand drops; a card never covers `face`.

Pointing = the index finger extended with at least two of the other three fingers curled, held for 0.5 s or
longer (the gesture rule that filters a hand sweeping across the frame). Positions are smoothed with a 0.6
moving average so nothing jitters.

Usage:
  python pointing.py --video <clip.mp4> --out <track.json> [--fps 15] [--debug <tracking.mp4>] [--width 540]
  --debug writes the tracker's view: green face box, fingertip, the keep count.
  python pointing.py --video <clip.mp4> --matte <alpha.mp4>   ONLY the person matte (MediaPipe selfie segmenter):
        runs on any computer, no GPU needed; softer edges than a GPU segmenter (drop a better matte in as <base>.alpha.mp4).
Models: downloaded from Google's MediaPipe model bucket on first use into <cache>/models/ (the cache is
SOCIAL_MACHINE_CACHE_DIR, default ~/.cache/social-machine): hand_landmarker.task, blaze_face_short_range.tflite,
pose_landmarker_lite.task, selfie_segmenter.tflite. They are never committed to the repo.
"""
import argparse, json, os, subprocess, sys

HOME = os.path.expanduser('~')
MODELS = os.path.join(os.path.expanduser(os.environ.get('SOCIAL_MACHINE_CACHE_DIR') or os.path.join(HOME, '.cache', 'social-machine')), 'models')
FFMPEG = os.environ.get('FFMPEG_PATH') or 'ffmpeg'
FFPROBE = os.environ.get('FFPROBE_PATH') or 'ffprobe'
MODEL_URLS = {
    'hand_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    'blaze_face_short_range.tflite': 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
    'pose_landmarker_lite.task': 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    'selfie_segmenter.tflite': 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
}

ap = argparse.ArgumentParser()
ap.add_argument('--video', required=True)
ap.add_argument('--out', default=None, help='the track json (required unless --matte)')
ap.add_argument('--fps', type=float, default=15)
ap.add_argument('--width', type=int, default=540, help='analysis width (the clip is scaled down for speed)')
ap.add_argument('--debug', default=None, help='write a tracking video with the boxes drawn on')
ap.add_argument('--hold', type=float, default=0.5, help='seconds a point must hold to count')
ap.add_argument('--matte', default=None, help='write ONLY a grayscale person matte video here (MediaPipe selfie segmenter)')
a = ap.parse_args()
if not a.out and not a.matte:
    ap.error('--out <track.json> is required (or --matte <alpha.mp4> for just the matte)')

for name, url in MODEL_URLS.items():
    p = os.path.join(MODELS, name)
    if not os.path.exists(p):
        os.makedirs(MODELS, exist_ok=True)
        sys.stderr.write(f'[pointing] first use: downloading {name} to {MODELS}\n')
        subprocess.run(['curl', '-fsL', '-o', p + '.part', url], check=True)
        os.replace(p + '.part', p)

import numpy as np
import mediapipe as mp
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision

def probe(path):
    out = subprocess.run([FFPROBE, '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path], capture_output=True, text=True, check=True).stdout.strip()
    w, h = [int(x) for x in out.split(',')[:2]]
    return w, h

SW, SH = probe(a.video)
# the track is in the CLIP's own pixels at 1080 wide: 1080x1920 for vertical footage (as always), 1080x810 for the bars
# look's 4:3 crop, 1080x608 for a 16:9 one. Until 2026-11-06 it was always 1080x1920, which stretched every face box of a
# 4:3 base 2.37x down the frame (his "face" landed on his chest, so bars callouts found no spot or covered him).
CW = 1080
CH = int(round(SH * CW / SW))
aw = a.width
ah = int(round(SH * aw / SW / 2) * 2)
sx, sy = CW / aw, CH / ah                # analysis pixels -> clip pixels at 1080 wide (a pure scale)

if a.matte:
    # ---- the person matte: every frame at the clip's own rate, the segmenter's confidence for "person" as gray ----
    fps_src = subprocess.run([FFPROBE, '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate', '-of', 'csv=p=0', a.video], capture_output=True, text=True).stdout.strip()
    num, den = [float(x) for x in fps_src.split('/')] if '/' in fps_src else (float(fps_src or 30), 1.0)
    mfps = num / den
    seg = vision.ImageSegmenter.create_from_options(vision.ImageSegmenterOptions(
        base_options=mp_python.BaseOptions(model_asset_path=os.path.join(MODELS, 'selfie_segmenter.tflite')),
        running_mode=vision.RunningMode.VIDEO, output_category_mask=False, output_confidence_masks=True))
    mw, mh = aw, ah
    dec = subprocess.Popen([FFMPEG, '-v', 'error', '-i', a.video, '-vf', f'scale={mw}:{mh}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], stdout=subprocess.PIPE)
    enc = subprocess.Popen([FFMPEG, '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', f'{mw}x{mh}', '-r', str(mfps), '-i', '-',
                            '-vf', f'scale={SW}:{SH}:flags=bicubic,gblur=sigma=1.5,tmix=frames=3:weights=1 2 1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '8', a.matte], stdin=subprocess.PIPE)
    k = 0
    fsz = mw * mh * 3
    while True:
        buf = dec.stdout.read(fsz)
        if len(buf) < fsz:
            break
        img = np.frombuffer(buf, dtype=np.uint8).reshape(mh, mw, 3)
        res = seg.segment_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(img)), int(k * 1000 / mfps))
        # selfie_segmenter gives ONE confidence mask ("selfie"): high = person (checked 2026-10-23)
        conf = res.confidence_masks[-1].numpy_view()
        enc.stdin.write((np.clip(conf, 0, 1) * 255).astype(np.uint8).tobytes())
        k += 1
    dec.stdout.close(); dec.wait(); enc.stdin.close(); enc.wait()
    print(f'[pointing] matte: {k} frames at {mfps:.2f} fps -> {a.matte} (MediaPipe selfie segmenter)', file=sys.stderr)
    print(a.matte)
    sys.exit(0)

hand = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
    base_options=mp_python.BaseOptions(model_asset_path=os.path.join(MODELS, 'hand_landmarker.task')),
    running_mode=vision.RunningMode.VIDEO, num_hands=2, min_hand_detection_confidence=0.5, min_tracking_confidence=0.5))
face = vision.FaceDetector.create_from_options(vision.FaceDetectorOptions(
    base_options=mp_python.BaseOptions(model_asset_path=os.path.join(MODELS, 'blaze_face_short_range.tflite')),
    running_mode=vision.RunningMode.VIDEO, min_detection_confidence=0.4))
pose = vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
    base_options=mp_python.BaseOptions(model_asset_path=os.path.join(MODELS, 'pose_landmarker_lite.task')),
    running_mode=vision.RunningMode.VIDEO, num_poses=1, min_pose_detection_confidence=0.5, min_tracking_confidence=0.5))

def pose_face_box(lms):
    """a head box from the pose's nose, eyes, ears and mouth (landmarks 0 to 10), padded to a face"""
    pts = [lms[i] for i in range(0, 11) if lms[i].visibility is None or lms[i].visibility > 0.5]
    if len(pts) < 3:
        return None
    xs = [p.x * aw for p in pts]; ys = [p.y * ah for p in pts]
    w = max(xs) - min(xs); h = max(ys) - min(ys)
    size = max(w, h * 1.6, 24)
    cx = (max(xs) + min(xs)) / 2; cy = (max(ys) + min(ys)) / 2 + size * 0.1
    return [(cx - size * 0.75) * sx, (cy - size * 0.85) * sy, size * 1.5 * sx, size * 1.9 * sy]

# frames come straight out of ffmpeg as raw RGB
ff = subprocess.Popen([FFMPEG, '-v', 'error', '-i', a.video, '-vf', f'fps={a.fps},scale={aw}:{ah}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], stdout=subprocess.PIPE)
dbg = None
if a.debug:
    dbg = subprocess.Popen([FFMPEG, '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{aw}x{ah}', '-r', str(a.fps), '-i', '-',
                            '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '22', '-preset', 'fast', a.debug], stdin=subprocess.PIPE)
    import cv2

import cv2 as _cv2

ema_board = None
missing_board = 0
def board_box(img):
    """the biggest bright, low saturation rectangle (a whiteboard, a screen); None when nothing big enough"""
    hsv = _cv2.cvtColor(img, _cv2.COLOR_RGB2HSV)
    mask = ((hsv[:, :, 2] > 190) & (hsv[:, :, 1] < 45)).astype(np.uint8) * 255
    mask = _cv2.morphologyEx(mask, _cv2.MORPH_OPEN, np.ones((9, 9), np.uint8))
    mask = _cv2.morphologyEx(mask, _cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))
    cnts, _ = _cv2.findContours(mask, _cv2.RETR_EXTERNAL, _cv2.CHAIN_APPROX_SIMPLE)
    best = None
    for c in cnts:
        x, y, w, h = _cv2.boundingRect(c)
        if w * h < 0.06 * aw * ah or w < aw * 0.2 or h < ah * 0.15:
            continue
        if best is None or w * h > best[2] * best[3]:
            best = (x, y, w, h)
    return best

def dist(p, q):
    return float(np.hypot(p.x - q.x, p.y - q.y))

def is_pointing(lm):
    """index extended (tip past the PIP, away from the wrist), two or more other fingers curled"""
    w = lm[0]
    index_ext = dist(lm[8], w) > dist(lm[6], w) * 1.12
    curled = sum(1 for tip, pip in ((12, 10), (16, 14), (20, 18)) if dist(lm[tip], w) < dist(lm[pip], w) * 1.05)
    return index_ext and curled >= 2

frames = []
ema_tip = None
ema_face = None
missing_tip = 0
n = 0
fsize = aw * ah * 3
while True:
    buf = ff.stdout.read(fsize)
    if len(buf) < fsize:
        break
    img = np.frombuffer(buf, dtype=np.uint8).reshape(ah, aw, 3)
    ts = int(n * 1000 / a.fps)
    mpimg = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(img))
    hr = hand.detect_for_video(mpimg, ts)
    fr = face.detect_for_video(mpimg, ts)
    pr = pose.detect_for_video(mpimg, ts)

    # face: the face detector when it fires, else the head from the pose (works at whiteboard distance), smoothed
    fbox = None
    raw = None
    if fr.detections:
        d = max(fr.detections, key=lambda d: d.bounding_box.width * d.bounding_box.height)
        bb = d.bounding_box
        raw = np.array([bb.origin_x * sx, bb.origin_y * sy, bb.width * sx, bb.height * sy], dtype=float)
        face_src = 'face'
    elif pr.pose_landmarks:
        pb = pose_face_box(pr.pose_landmarks[0])
        if pb:
            raw = np.array(pb, dtype=float); face_src = 'pose'
    if raw is not None:
        ema_face = raw if ema_face is None else ema_face * 0.6 + raw * 0.4
        fbox = [int(round(v)) for v in ema_face]
    # hand: prefer a pointing hand, else none (a resting hand is not an anchor)
    tip = None; pointing = False; direction = None
    best = None
    for lm in hr.hand_landmarks:
        p = is_pointing(lm)
        if p and (best is None or not best[1]):
            best = (lm, True)
        elif best is None:
            best = (lm, False)
    if best is not None:
        lm, pointing = best
        if pointing and fbox:
            fx, fy, fw, fh = fbox
            tx_c, ty_c = lm[8].x * aw * sx, lm[8].y * ah * sy
            if fx - fw * 0.5 <= tx_c <= fx + fw * 1.5 and fy - fh * 0.4 <= ty_c <= fy + fh * 1.9:
                pointing = False   # the finger is at his face (chin, glasses), not pointing at something
        raw = np.array([lm[8].x * aw * sx, lm[8].y * ah * sy], dtype=float)
        if ema_tip is None or missing_tip > 3:
            ema_tip = raw
        else:
            ema_tip = ema_tip * 0.6 + raw * 0.4
        missing_tip = 0
        tip = [int(round(ema_tip[0])), int(round(ema_tip[1]))]
        dx, dy = lm[8].x - lm[5].x, (lm[8].y - lm[5].y) * (ah / aw)
        direction = ('left' if dx < 0 else 'right') if abs(dx) > abs(dy) else ('up' if dy < 0 else 'down')
    else:
        missing_tip += 1
    bb = board_box(img)
    if bb is not None:
        rawb = np.array([bb[0] * sx, bb[1] * sy, bb[2] * sx, bb[3] * sy], dtype=float)
        ema_board = rawb if ema_board is None or missing_board > 5 else ema_board * 0.7 + rawb * 0.3
        missing_board = 0
    else:
        missing_board += 1
    board = [int(round(v)) for v in ema_board] if ema_board is not None and missing_board <= 5 else None
    frames.append({'t': round(n / a.fps, 3), 'face': fbox, 'tip': tip, 'pointing': bool(pointing), 'dir': direction, 'board': board})

    if dbg is not None:
        im = img.copy()
        if fbox:
            cv2.rectangle(im, (int(fbox[0] / sx), int(fbox[1] / sy)), (int((fbox[0] + fbox[2]) / sx), int((fbox[1] + fbox[3]) / sy)), (57, 255, 106), 2)
        for lm in hr.hand_landmarks:
            xs = [int(p.x * aw) for p in lm]; ys = [int(p.y * ah) for p in lm]
            cv2.rectangle(im, (min(xs), min(ys)), (max(xs), max(ys)), (57, 255, 106), 2)
        if tip:
            cv2.circle(im, (int(tip[0] / sx), int(tip[1] / sy)), 8, (57, 255, 106), -1 if pointing else 2)
        if board:
            cv2.rectangle(im, (int(board[0] / sx), int(board[1] / sy)), (int((board[0] + board[2]) / sx), int((board[1] + board[3]) / sy)), (255, 200, 60), 2)
        cv2.putText(im, f'{n:04d} t={n / a.fps:5.2f} face={"Y" if fbox else "n"} point={"Y" if pointing else "n"} {direction or ""}', (8, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (57, 255, 106), 1)
        dbg.stdin.write(im.tobytes())
    n += 1

ff.stdout.close(); ff.wait()
if dbg is not None:
    dbg.stdin.close(); dbg.wait()

# pointing spans: runs of pointing frames (gaps of up to 2 frames allowed) that hold at least `hold` seconds
spans = []
run = None
gap = 0
for f in frames:
    if f['pointing'] and f['tip']:
        if run is None:
            run = {'t0': f['t'], 'tips': [f['tip']], 'dirs': [f['dir']]}
        else:
            run['tips'].append(f['tip']); run['dirs'].append(f['dir'])
        run['t1'] = f['t']; gap = 0
    elif run is not None:
        gap += 1
        if gap > 2:
            if run['t1'] - run['t0'] >= a.hold:
                spans.append(run)
            run = None; gap = 0
if run is not None and run['t1'] - run['t0'] >= a.hold:
    spans.append(run)

def side_of(run):
    dirs = [d for d in run['dirs'] if d]
    if not dirs:
        return 'right'
    return max(set(dirs), key=dirs.count)

out = {
    'fps': a.fps, 'w': CW, 'h': CH, 'source': os.path.abspath(a.video),
    'frames': frames,
    'spans': [{'t0': r['t0'], 't1': round(r['t1'] + 1 / a.fps, 3), 'side': side_of(r),
               'tip': [int(np.mean([t[0] for t in r['tips']])), int(np.mean([t[1] for t in r['tips']]))]} for r in spans],
}
with open(a.out, 'w') as fh:
    json.dump(out, fh)
boards = sum(1 for f in frames if f.get('board'))
faces = sum(1 for f in frames if f['face'])
points = sum(1 for f in frames if f['pointing'])
print(f'[pointing] {n} frames at {a.fps} fps: face in {faces} ({100 * faces // max(1, n)}%), a board in {boards}, pointing in {points}, {len(out["spans"])} span(s) held {a.hold}s+: '
      + ', '.join(f"{s['t0']:.1f}-{s['t1']:.1f}s {s['side']}" for s in out['spans']), file=sys.stderr)
print(a.out)
