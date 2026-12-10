"""thumb_faces.py: find the speaker's best thumbnail faces in a scan of the video.
Usage: python thumb_faces.py <scan.mp4> <fps of the scan> <out.json> [--sheet sheet.jpg]
The scan is a small copy of the edit's base (no graphics), a few frames a second. Every frame is scored with MediaPipe's
face landmarker (blendshapes): eyes open, looking at the camera, how sharp the face is, and what the face is doing.
Out: {"picks": {"shock": [...], "grin": [...], "doubt": [...], "serious": [...]}, each [{t, score, ...}] best first,
at least 4 s apart}. A thumbnail face is never mid blink, and the mouth is either closed, smiling or wide open on purpose.
Model: Google's face_landmarker.task (3.6 MB), at FACE_LANDMARKER_MODEL; thumbs.mjs downloads it once (cutout/lib/models.mjs).
"""
import json, os, sys
import cv2, numpy as np
import mediapipe as mp
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision

MODEL = os.environ.get('FACE_LANDMARKER_MODEL', '')
if not os.path.exists(MODEL): sys.exit('no face landmarker model: set FACE_LANDMARKER_MODEL (thumbs.mjs downloads it)')
EMOTIONS = ('shock', 'grin', 'doubt', 'serious')


def emotions(b):
    """Blendshapes -> a score per emotion, 0 to 1."""
    g = lambda *k: float(np.mean([b.get(x, 0.0) for x in k]))
    smile = g('mouthSmileLeft', 'mouthSmileRight'); jaw = b.get('jawOpen', 0.0)
    brow_up = max(b.get('browInnerUp', 0.0), g('browOuterUpLeft', 'browOuterUpRight')); brow_down = g('browDownLeft', 'browDownRight')
    wide = g('eyeWideLeft', 'eyeWideRight'); squint = g('eyeSquintLeft', 'eyeSquintRight')
    press = g('mouthPressLeft', 'mouthPressRight'); frown = g('mouthFrownLeft', 'mouthFrownRight')
    one_brow = abs(b.get('browOuterUpLeft', 0.0) - b.get('browOuterUpRight', 0.0)) + abs(b.get('browDownLeft', 0.0) - b.get('browDownRight', 0.0))
    smirk = abs(b.get('mouthSmileLeft', 0.0) - b.get('mouthSmileRight', 0.0))
    return {
        'shock': min(1.0, 0.55 * brow_up + 0.30 * min(1.0, jaw * 1.6) + 0.35 * wide - 0.4 * smile),
        'grin': min(1.0, smile * 1.1 + 0.15 * squint - 0.25 * max(0.0, jaw - 0.45)),
        'doubt': min(1.0, 0.9 * one_brow + 0.5 * smirk + 0.35 * brow_down + 0.25 * press + 0.2 * frown - 0.5 * jaw),
        'serious': min(1.0, 0.6 * (1 - min(1.0, jaw * 3)) + 0.25 * brow_down + 0.15 * press - 0.6 * smile),
    }


GAP_OPEN = 0.03   # lips this far apart (in face heights) is an open mouth


def main():
    scan, fps, out = sys.argv[1], float(sys.argv[2]), sys.argv[3]
    sheet = sys.argv[sys.argv.index('--sheet') + 1] if '--sheet' in sys.argv else None
    lm = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=MODEL), output_face_blendshapes=True,
        output_facial_transformation_matrixes=True, num_faces=1))
    cap = cv2.VideoCapture(scan); rows = []; i = 0
    while True:
        ok, bgr = cap.read()
        if not ok: break
        t = i / fps; i += 1
        res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)))
        if not res.face_landmarks: continue
        pts = np.array([(p.x * bgr.shape[1], p.y * bgr.shape[0]) for p in res.face_landmarks[0]])
        x0, y0 = pts.min(0); x1, y1 = pts.max(0)
        face = cv2.cvtColor(bgr[int(max(0, y0)):int(y1), int(max(0, x0)):int(x1)], cv2.COLOR_BGR2GRAY)
        if face.size < 2500: continue
        b = {c.category_name: c.score for c in res.face_blendshapes[0]}
        m = np.array(res.facial_transformation_matrixes[0])[:3, :3]
        yaw = float(np.degrees(np.arctan2(-m[2, 0], np.hypot(m[0, 0], m[1, 0])))); roll = float(np.degrees(np.arctan2(m[1, 0], m[0, 0])))
        pitch = float(np.degrees(np.arctan2(m[2, 1], m[2, 2])))
        gap = float(np.hypot(*(pts[13] - pts[14])) / max(1.0, y1 - y0))   # inner lips apart, in face heights: the blendshape misses a smiling open mouth
        rows.append({'t': round(t, 4), 'gap': gap, 'sharp': float(cv2.Laplacian(face, cv2.CV_64F).var()), 'blink': max(b.get('eyeBlinkLeft', 0), b.get('eyeBlinkRight', 0)),
                     'away': max(b.get('eyeLookOutLeft', 0), b.get('eyeLookOutRight', 0), b.get('eyeLookUpLeft', 0), b.get('eyeLookDownLeft', 0)),
                     'jaw': b.get('jawOpen', 0.0), 'smile': (b.get('mouthSmileLeft', 0) + b.get('mouthSmileRight', 0)) / 2,
                     'yaw': yaw, 'roll': roll, 'pitch': pitch, 'box': [float(x0), float(y0), float(x1 - x0), float(y1 - y0)], 'emo': emotions(b)})
    if not rows: raise SystemExit('no face found in the scan')
    if '--refine' in sys.argv:
        # a short full size clip around a pick: the single best frame for that emotion (sharp, eyes open, not mid word)
        e = sys.argv[sys.argv.index('--refine') + 1]; smax = max(r['sharp'] for r in rows) or 1.0
        def q(r):
            midword = (0.12 < r['jaw'] < 0.45 and r['smile'] < 0.35) or (e in ('doubt', 'serious') and r['gap'] > GAP_OPEN)
            return r['emo'][e] * 0.6 + 0.3 * r['sharp'] / smax - 0.4 * r['blink'] - 0.35 * r['away'] - 0.03 * max(0.0, abs(r['yaw']) - 8) - (0.5 if midword and e != 'shock' else 0)
        best = max(rows, key=q)
        print(json.dumps({'t': best['t'], 'box': best['box'], 'score': round(q(best), 3), 'jaw': round(best['jaw'], 2), 'blink': round(best['blink'], 2), 'yaw': round(best['yaw'], 1), 'away': round(best['away'], 2), 'gap': round(best['gap'], 3)}))
        return
    sharp = np.array([r['sharp'] for r in rows]); lo, hi = np.percentile(sharp, 35), np.percentile(sharp, 95)
    picks = {}
    for e in EMOTIONS:
        cand = []
        for r in rows:
            if r['blink'] > 0.45 or r['sharp'] < lo or abs(r['yaw']) > 22 or abs(r['pitch']) > 22: continue
            # mid word: the jaw half open with no smile. Shock is the one face that may be wide open.
            midword = (0.12 < r['jaw'] < 0.45 and r['smile'] < 0.35) or (e in ('doubt', 'serious') and r['gap'] > GAP_OPEN)
            if midword and e != 'shock': continue
            if e == 'shock' and r['jaw'] < 0.25 and r['emo']['shock'] < 0.5: continue
            q = min(1.0, (r['sharp'] - lo) / max(1e-6, hi - lo))
            cand.append({**r, 'score': round(r['emo'][e] * 0.75 + q * 0.2 - r['away'] * 0.15 - r['blink'] * 0.2, 4), 'emotion': e})
        cand.sort(key=lambda r: -r['score']); kept = []
        for r in cand:
            if all(abs(r['t'] - k['t']) >= 4 for k in kept): kept.append(r)
            if len(kept) == 6: break
        picks[e] = kept
    json.dump({'frames': len(rows), 'picks': picks}, open(out, 'w'), indent=1)
    if sheet:
        cap = cv2.VideoCapture(scan); tiles = []
        for e in EMOTIONS:
            for r in picks[e][:6]:
                cap.set(cv2.CAP_PROP_POS_FRAMES, round(r['t'] * fps)); ok, bgr = cap.read()
                x, y, w, h = r['box']; cx, cy = x + w / 2, y + h / 2; s = max(w, h) * 0.95
                crop = bgr[int(max(0, cy - s)):int(cy + s), int(max(0, cx - s)):int(cx + s)]
                tile = cv2.resize(crop, (260, 260)); cv2.putText(tile, f"{e} {r['t']:.1f}s {r['score']:.2f}", (6, 22), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 255, 255), 2)
                tiles.append(tile)
            while len(tiles) % 6: tiles.append(np.zeros((260, 260, 3), np.uint8))
        cv2.imwrite(sheet, np.vstack([np.hstack(tiles[i:i + 6]) for i in range(0, len(tiles), 6)]))
    print(json.dumps({e: [r['t'] for r in picks[e][:3]] for e in EMOTIONS}))


main()
