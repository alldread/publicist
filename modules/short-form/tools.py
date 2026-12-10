#!/usr/bin/env python3
import argparse, json, math, os, subprocess, sys, wave
try:
    import numpy as np
except ImportError:
    np = None
try:
    import cv2
except ImportError:
    cv2 = None

HERE = os.path.dirname(os.path.abspath(__file__))
COMMANDS = ('pointing', 'camera-track', 'card-mock', 'diarize', 'sync-offset')
HOME = os.path.expanduser('~')
MODELS = os.path.join(os.path.expanduser(os.environ.get('PUBLICIST_CACHE_DIR') or os.path.join(HOME, '.cache', 'publicist')), 'models')
FFMPEG = os.environ.get('FFMPEG_PATH') or 'ffmpeg'
FFPROBE = os.environ.get('FFPROBE_PATH') or 'ffprobe'
MODEL_URLS = {
    'hand_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    'blaze_face_short_range.tflite': 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
    'pose_landmarker_lite.task': 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    'selfie_segmenter.tflite': 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
}


def pointing(argv):
    ap = argparse.ArgumentParser(prog='tools.py pointing')
    ap.add_argument('--video', required=True)
    ap.add_argument('--out', default=None, help='the track json (required unless --matte)')
    ap.add_argument('--fps', type=float, default=15)
    ap.add_argument('--width', type=int, default=540, help='analysis width (the clip is scaled down for speed)')
    ap.add_argument('--debug', default=None, help='write a tracking video with the boxes drawn on')
    ap.add_argument('--hold', type=float, default=0.5, help='seconds a point must hold to count')
    ap.add_argument('--matte', default=None, help='write ONLY a grayscale person matte video here (MediaPipe selfie segmenter)')
    a = ap.parse_args(argv)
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
    CW = 1080
    CH = int(round(SH * CW / SW))
    aw = a.width
    ah = int(round(SH * aw / SW / 2) * 2)
    sx, sy = CW / aw, CH / ah

    if a.matte:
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
            conf = res.confidence_masks[-1].numpy_view()
            enc.stdin.write((np.clip(conf, 0, 1) * 255).astype(np.uint8).tobytes())
            k += 1
        dec.stdout.close(); dec.wait(); enc.stdin.close(); enc.wait()
        print(f'[pointing] matte: {k} frames at {mfps:.2f} fps -> {a.matte} (MediaPipe selfie segmenter)', file=sys.stderr)
        print(a.matte)
        return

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
        pts = [lms[i] for i in range(0, 11) if lms[i].visibility is None or lms[i].visibility > 0.5]
        if len(pts) < 3:
            return None
        xs = [p.x * aw for p in pts]; ys = [p.y * ah for p in pts]
        w = max(xs) - min(xs); h = max(ys) - min(ys)
        size = max(w, h * 1.6, 24)
        cx = (max(xs) + min(xs)) / 2; cy = (max(ys) + min(ys)) / 2 + size * 0.1
        return [(cx - size * 0.75) * sx, (cy - size * 0.85) * sy, size * 1.5 * sx, size * 1.9 * sy]

    ff = subprocess.Popen([FFMPEG, '-v', 'error', '-i', a.video, '-vf', f'fps={a.fps},scale={aw}:{ah}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], stdout=subprocess.PIPE)
    dbg = None
    if a.debug:
        dbg = subprocess.Popen([FFMPEG, '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{aw}x{ah}', '-r', str(a.fps), '-i', '-',
                                '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '22', '-preset', 'fast', a.debug], stdin=subprocess.PIPE)
    import cv2

    ema_board = None
    missing_board = 0

    def board_box(img):
        hsv = cv2.cvtColor(img, cv2.COLOR_RGB2HSV)
        mask = ((hsv[:, :, 2] > 190) & (hsv[:, :, 1] < 45)).astype(np.uint8) * 255
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((9, 9), np.uint8))
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))
        cnts, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        best = None
        for c in cnts:
            x, y, w, h = cv2.boundingRect(c)
            if w * h < 0.06 * aw * ah or w < aw * 0.2 or h < ah * 0.15:
                continue
            if best is None or w * h > best[2] * best[3]:
                best = (x, y, w, h)
        return best

    def dist(p, q):
        return float(np.hypot(p.x - q.x, p.y - q.y))

    def is_pointing(lm):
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
                    pointing = False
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


def log(m):
    sys.stderr.write(f'[camera] {m}\n')

def probe_fps(path):
    out = subprocess.check_output([FFPROBE, '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate',
                                   '-of', 'json', path], text=True)
    s = json.loads(out)['streams'][0]
    num, den = s['r_frame_rate'].split('/')
    return int(s['width']), int(s['height']), float(num) / float(den or 1)

def pipe(path, fps, w, h):
    cmd = [FFMPEG, '-v', 'error', '-i', path, '-vf', f'fps={fps},scale={w}:{h}:flags=area', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']
    return subprocess.Popen(cmd, stdout=subprocess.PIPE, bufsize=10 ** 7)

def read_frame(p, w, h):
    b = p.stdout.read(w * h)
    if b is None or len(b) < w * h:
        return None
    return np.frombuffer(b, np.uint8).reshape(h, w)

def face_mask(track, t, w, h, sx):
    m = np.full((h, w), 255, np.uint8)
    if not track or not track.get('frames'):
        return m
    fr = track['frames']
    i = min(len(fr) - 1, max(0, int(round(t * track.get('fps', 15)))))
    f = fr[i].get('face') if fr[i] else None
    if not f:
        for d in range(1, 8):
            for j in (i - d, i + d):
                if 0 <= j < len(fr) and fr[j].get('face'):
                    f = fr[j]['face']
                    break
            if f:
                break
    if not f:
        return m
    x, y, bw, bh = f
    x0, x1 = int((x - bw * 0.3) / sx), int((x + bw * 1.3) / sx)
    y0, y1 = int((y - bh * 0.35) / sx), int((y + bh * 2.2) / sx)
    m[max(0, y0):min(h, y1), max(0, x0):min(w, x1)] = 0
    return m

def fit_no_rotation(p0, p1):
    c0, c1 = p0.mean(axis=0), p1.mean(axis=0)
    d0, d1 = p0 - c0, p1 - c1
    denom = float((d0 * d0).sum())
    s = float((d0 * d1).sum() / denom) if denom > 1e-6 else 1.0
    t = c1 - s * c0
    res = np.linalg.norm((s * p0 + t) - p1, axis=1)
    return s, float(t[0]), float(t[1]), float(np.median(res)) if len(res) else 0.0

def camera_track(argv):
    ap = argparse.ArgumentParser(prog='tools.py camera-track')
    ap.add_argument('--video', required=True)
    ap.add_argument('--track', required=True)
    ap.add_argument('--alpha')
    ap.add_argument('--fps', type=float, default=30)
    ap.add_argument('--width', type=int, default=540)
    ap.add_argument('--debug')
    a = ap.parse_args(argv)
    import cv2, numpy

    W, H, src_fps = probe_fps(a.video)
    fps = a.fps or src_fps
    w = a.width
    h = int(round(H * w / W / 2) * 2)
    sx = W / w
    track = json.load(open(a.track)) if os.path.exists(a.track) else {'fps': 15, 'frames': [], 'spans': []}
    use_alpha = bool(a.alpha and os.path.exists(a.alpha))

    vid = pipe(a.video, fps, w, h)
    alp = pipe(a.alpha, fps, w, h) if use_alpha else None
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25))
    writer = None
    if a.debug:
        writer = cv2.VideoWriter(a.debug, cv2.VideoWriter_fourcc(*'mp4v'), fps, (w, h))

    prev = prev_mask = None
    cum_s, cum_dx, cum_dy = 1.0, 0.0, 0.0
    rows = []
    inliers_log = []
    last_step = None
    held = 0
    i = 0
    while True:
        cur = read_frame(vid, w, h)
        if cur is None:
            break
        t = i / fps
        if use_alpha:
            am = read_frame(alp, w, h)
            if am is None:
                mask = face_mask(track, t, w, h, sx)
            else:
                person = cv2.dilate((am >= 64).astype(np.uint8) * 255, kernel)
                mask = cv2.bitwise_not(person)
        else:
            mask = face_mask(track, t, w, h, sx)
        ok = False
        step = None
        n_inl = 0
        pts_draw = None
        if prev is not None:
            p0 = cv2.goodFeaturesToTrack(prev, maxCorners=400, qualityLevel=0.01, minDistance=12, mask=prev_mask)
            if p0 is not None and len(p0) >= 25:
                p1, st, _ = cv2.calcOpticalFlowPyrLK(prev, cur, p0, None, winSize=(21, 21), maxLevel=3,
                                                     criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 30, 0.01))
                p0b, stb, _ = cv2.calcOpticalFlowPyrLK(cur, prev, p1, None, winSize=(21, 21), maxLevel=3,
                                                       criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 30, 0.01))
                fb = np.linalg.norm(p0.reshape(-1, 2) - p0b.reshape(-1, 2), axis=1)
                good = (st.ravel() == 1) & (stb.ravel() == 1) & (fb < 1.0)
                q = p1.reshape(-1, 2)
                xi = np.clip(q[:, 0].astype(int), 0, w - 1)
                yi = np.clip(q[:, 1].astype(int), 0, h - 1)
                good &= mask[yi, xi] > 0
                if good.sum() >= 25:
                    g0 = p0.reshape(-1, 2)[good]
                    g1 = q[good]
                    M, inl = cv2.estimateAffinePartial2D(g0, g1, method=cv2.RANSAC, ransacReprojThreshold=3.0)
                    if M is not None and inl is not None:
                        keep = inl.ravel() == 1
                        n_inl = int(keep.sum())
                        ratio = n_inl / max(1, len(keep))
                        if n_inl >= 25 and ratio >= 0.5:
                            s, dx, dy, res = fit_no_rotation(g0[keep], g1[keep])
                            if res <= 2.0 and abs(s - 1) <= 0.02 and math.hypot(dx, dy) <= 60:
                                ok = True
                                step = (s, dx, dy)
                                pts_draw = g1[keep]
            if not ok:
                if last_step is not None and held < 3:
                    step = last_step
                    held += 1
                else:
                    step = (1.0, 0.0, 0.0)
            else:
                held = 0
                last_step = step
            s, dx, dy = step
            cum_s *= s
            cum_dx = s * cum_dx + dx
            cum_dy = s * cum_dy + dy
            inliers_log.append(n_inl)
        rows.append([cum_dx * sx, cum_dy * sx, cum_s, 1 if (ok or prev is None) else 0])
        if writer is not None:
            vis = cv2.cvtColor(cur, cv2.COLOR_GRAY2BGR)
            vis[mask == 0] = (vis[mask == 0] * 0.4).astype(np.uint8)
            if pts_draw is not None:
                for (x, y) in pts_draw.astype(int):
                    cv2.circle(vis, (int(x), int(y)), 2, (80, 255, 80), -1)
            col = (80, 255, 80) if (ok or prev is None) else (40, 40, 255)
            cv2.putText(vis, f'{t:6.2f}s dx {cum_dx * sx:7.1f} dy {cum_dy * sx:7.1f} s {cum_s:.3f} inl {n_inl}', (10, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.55, col, 1, cv2.LINE_AA)
            cv2.line(vis, (w // 2, h // 2), (int(w // 2 + cum_dx), int(h // 2 + cum_dy)), col, 2)
            writer.write(vis)
        prev, prev_mask = cur, mask
        i += 1
    vid.stdout.close()
    if alp is not None:
        alp.stdout.close()
    if writer is not None:
        writer.release()

    n = len(rows)
    if n == 0:
        log('no frames read')
        sys.exit(1)
    arr = np.array(rows, dtype=float)
    for k in range(3):
        v = arr[:, k].copy()
        if n >= 3:
            arr[1:-1, k] = 0.25 * v[:-2] + 0.5 * v[1:-1] + 0.25 * v[2:]
    oks = arr[:, 3] > 0
    ok_frac = float(oks.mean())
    bad_spans = []
    start = None
    for j in range(n + 1):
        bad = j < n and not oks[j]
        if bad and start is None:
            start = j
        if not bad and start is not None:
            if (j - start) / fps > 0.3:
                bad_spans.append([round(start / fps, 3), round(j / fps, 3)])
            start = None
    reliable = ok_frac >= 0.8
    if not reliable:
        arr[:, 0] = 0.0
        arr[:, 1] = 0.0
        arr[:, 2] = 1.0
    cam = {
        'fps': fps,
        'frames': [[round(float(r[0]), 2), round(float(r[1]), 2), round(float(r[2]), 5), int(r[3])] for r in arr],
        'reliable': bool(reliable),
        'okFrac': round(ok_frac, 4),
        'medianInliers': int(np.median(inliers_log)) if inliers_log else 0,
        'badSpans': bad_spans,
        'method': 'lk-ransac-similarity' + (' matte' if use_alpha else ' facebox'),
        'maxMove': round(float(np.abs(arr[:, :2]).max()), 1),
    }
    track['camera'] = cam
    with open(a.track, 'w') as f:
        json.dump(track, f, separators=(',', ':'))
    log(f'{n} frames at {fps:g} fps, {ok_frac * 100:.0f}% good, median inliers {cam["medianInliers"]}, '
        f'max move {cam["maxMove"]} px, bad spans {bad_spans or "none"}, {"reliable" if reliable else "NOT reliable (zeroed)"}')
    print(a.track)


CORE = os.path.join(HERE, '..', 'studio', 'src', 'plan-core.js')
CARD_KINDS = ('proof', 'web', 'image')

NODE = r"""
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const [core, planFile] = process.argv.slice(1);
const { normalizePlan, renderableCues, runTiming, layoutFor, insetFor } = await import(pathToFileURL(core).href);
const raw = JSON.parse(fs.readFileSync(planFile, 'utf8'));
if (typeof raw.track === 'string') raw.track = null;
const p = normalizePlan(raw);
const cues = renderableCues(p).map((c) => ({ ...c, ...runTiming(c) }));
console.log(JSON.stringify({ layout: layoutFor(p), inset: insetFor(p), cues }));
"""

def plan_info(plan_path):
    out = subprocess.run(['node', '--input-type=module', '-e', NODE, CORE, plan_path], capture_output=True, text=True)
    if out.returncode:
        sys.exit(f'[card-mock] plan-core failed: {out.stderr.strip()}')
    return json.loads(out.stdout)

def grab_png(path, t):
    r = subprocess.run([FFMPEG, '-v', 'error', '-ss', f'{max(0, t):.3f}', '-i', path, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'], capture_output=True)
    if r.returncode or not r.stdout:
        return None
    return cv2.imdecode(np.frombuffer(r.stdout, np.uint8), cv2.IMREAD_COLOR)

def rounded_mask(h, w, r):
    m = np.zeros((h, w), np.uint8)
    cv2.rectangle(m, (r, 0), (w - r, h), 255, -1); cv2.rectangle(m, (0, r), (w, h - r), 255, -1)
    for cx, cy in ((r, r), (w - r, r), (r, h - r), (w - r, h - r)): cv2.circle(m, (cx, cy), r, 255, -1)
    return m.astype(np.float32) / 255

def composite(plan, info, cue, t, plan_dir):
    W, H = (plan.get('size') or [1080, 1920])
    lay, inset = info['layout'], info['inset']
    base = plan['base'] if os.path.isabs(plan['base']) else os.path.join(plan_dir, plan['base'])
    f = grab_png(base, t)
    if f is None:
        sys.exit(f'[card-mock] no frame at {t:.2f}s in {base}')
    alpha_path = base[:-4] + '.alpha.mp4' if base.endswith('.mp4') else None
    a = grab_png(alpha_path, t) if alpha_path and os.path.exists(alpha_path) else None
    if inset:
        x, y, w, h = int(inset['x']), int(inset['y']), int(inset['w']), int(inset['h'])
    else:
        x, y, w, h = 0, int(lay['videoTop']), W, int(lay['videoH'])
    def fit(img):
        s = max(w / img.shape[1], h / img.shape[0]); r = cv2.resize(img, (round(img.shape[1] * s), round(img.shape[0] * s)), interpolation=cv2.INTER_AREA)
        oy, ox = (r.shape[0] - h) // 2, (r.shape[1] - w) // 2
        return r[oy:oy + h, ox:ox + w]
    canvas = np.zeros((H, W, 3), np.float32)
    canvas[y:y + h, x:x + w] = fit(f)
    person = np.zeros((H, W), np.float32)
    if a is not None:
        person[y:y + h, x:x + w] = cv2.cvtColor(fit(a), cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
    room = canvas.copy()
    pl = cue.get('place') or {}
    src = cue['src'] if os.path.isabs(cue['src']) else os.path.join(plan_dir, cue['src'])
    c = cv2.imread(src)
    if c is not None and pl.get('w'):
        cx, cy, cw = int(pl['x']), int(pl['y']), int(pl['w'])
        ch = int(pl.get('h') or round(c.shape[0] * cw / c.shape[1]))
        c = cv2.resize(c, (cw, ch), interpolation=cv2.INTER_AREA).astype(np.float32)
        x0, y0, x1, y1 = max(0, cx), max(0, cy), min(W, cx + cw), min(H, cy + ch)
        sh = np.zeros((H, W), np.float32); sh[min(H, y0 + 8):min(H, y1 + 8), min(W, x0 + 6):min(W, x1 + 6)] = 0.35
        canvas = canvas * (1 - cv2.GaussianBlur(sh, (31, 31), 0)[..., None])
        m = np.zeros((H, W), np.float32); m[y0:y1, x0:x1] = rounded_mask(ch, cw, 18)[y0 - cy:y1 - cy, x0 - cx:x1 - cx]
        full = canvas.copy(); full[y0:y1, x0:x1] = c[y0 - cy:y1 - cy, x0 - cx:x1 - cx]
        canvas = canvas * (1 - m[..., None]) + full * m[..., None]
        if cue.get('placement') == 'behind':
            canvas = canvas * (1 - person[..., None]) + room * person[..., None]
    return canvas.astype(np.uint8)

def card_mock(argv):
    ap = argparse.ArgumentParser(prog='tools.py card-mock', description='Review gate stills of every proof card, from the final render.')
    ap.add_argument('plan'); ap.add_argument('--out-dir', required=True); ap.add_argument('--video')
    ap.add_argument('--width', type=int, default=540); ap.add_argument('--composite', action='store_true')
    args = ap.parse_args(argv)
    import cv2, numpy
    plan_path = os.path.abspath(args.plan); plan_dir = os.path.dirname(plan_path)
    plan = json.load(open(plan_path))
    slug = plan.get('slug') or os.path.basename(plan_path).replace('.edit.json', '')
    os.makedirs(args.out_dir, exist_ok=True)
    info = plan_info(plan_path)
    lay = info['layout']
    video = args.video or os.path.join(plan_dir, f'{slug}.mp4')
    use_render = not args.composite and os.path.exists(video)
    if use_render and os.path.getmtime(video) + 1 < os.path.getmtime(plan_path):
        print(f'[card-mock] warning: {os.path.basename(video)} is older than the plan; re render first or the stills may not match', file=sys.stderr)
    if not use_render:
        print(f'[card-mock] {"--composite" if args.composite else "no render at " + video}: rebuilding each frame from the base and the matte (no hook text)', file=sys.stderr)
    H = (plan.get('size') or [1080, 1920])[1]
    y0 = max(0, min(int(lay['videoTop']), int(lay['hookTop'])))
    y1 = min(H, max(int(lay['videoTop']) + int(lay['videoH']), int(lay['hookTop']) + int(lay['hookH'])))
    cards = []
    for cue in info['cues']:
        if cue.get('kind') not in CARD_KINDS or not cue.get('src'):
            continue
        t0, t1 = float(cue['enter']), float(cue['exit'])
        tm = (t0 + t1) / 2
        frame = grab_png(video, tm) if use_render else None
        if frame is None:
            frame = composite(plan, info, cue, tm, plan_dir)
        crop = frame[y0:y1]
        h = round(crop.shape[0] * args.width / crop.shape[1])
        still = cv2.resize(crop, (args.width, h), interpolation=cv2.INTER_AREA)
        name = f'{slug}.card-{cue["id"]}.jpg'
        cv2.imwrite(os.path.join(args.out_dir, name), still, [cv2.IMWRITE_JPEG_QUALITY, 88])
        cards.append({'id': cue['id'], 'proof': cue.get('proof') or cue.get('kind'), 'title': cue.get('text') or '', 'sub': cue.get('sub') or '',
                      'url': cue.get('url') or '', 't0': round(t0, 2), 't1': round(t1, 2), 'mock': name})
    out = os.path.join(args.out_dir, f'{slug}.cards.json')
    with open(out, 'w') as fh:
        json.dump(cards, fh, indent=1)
    print(f'[card-mock] {slug}: {len(cards)} card(s), from the {"render" if use_render else "base + matte"} -> {out}', file=sys.stderr)
    print(out)


def diarize(argv):
    if len(argv) < 2 or argv[0] in ('-h', '--help'):
        print('usage: tools.py diarize heroMic.wav otherMic.wav'); sys.exit(0 if argv and argv[0] in ('-h', '--help') else 1)
    import numpy as np
    def load(p):
        w = wave.open(p, 'rb'); sr = w.getframerate()
        a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32); w.close()
        return a, sr

    hero, sr = load(argv[0])
    other, sr2 = load(argv[1])
    n = min(len(hero), len(other))
    hero, other = hero[:n], other[:n]
    dur = n / sr

    FR = int(sr * 0.05)
    def energy(a):
        m = len(a) // FR
        e = np.sqrt((a[:m * FR].reshape(m, FR) ** 2).mean(axis=1) + 1e-6)
        k = 6; e = np.convolve(e, np.ones(k) / k, mode='same')
        return e
    eh, eo = energy(hero), energy(other)
    m = min(len(eh), len(eo)); eh, eo = eh[:m], eo[:m]

    def norm(e):
        hi = np.percentile(e, 90) + 1e-6
        return e / hi
    nh, no = norm(eh), norm(eo)

    BIAS = 1.25
    SIL = 0.12
    labels = []
    cur = 'hero'
    for i in range(m):
        h, o = nh[i], no[i]
        if h < SIL and o < SIL:
            labels.append(cur)
        elif o > h * BIAS and o >= SIL:
            cur = 'other'; labels.append('other')
        elif h >= o / BIAS and h >= SIL:
            cur = 'hero'; labels.append('hero')
        else:
            labels.append(cur)

    segs = []
    fdur = FR / sr
    for i, l in enumerate(labels):
        t = i * fdur
        if segs and segs[-1]['who'] == l:
            segs[-1]['e'] = t + fdur
        else:
            segs.append({'who': l, 's': t, 'e': t + fdur})

    MIN = 0.8
    merged = []
    for s in segs:
        if merged and (s['e'] - s['s']) < MIN:
            merged[-1]['e'] = s['e']
        elif merged and merged[-1]['who'] == s['who']:
            merged[-1]['e'] = s['e']
        else:
            merged.append(dict(s))
    final = []
    for s in merged:
        if final and final[-1]['who'] == s['who']:
            final[-1]['e'] = s['e']
        else:
            final.append(dict(s))
    if final:
        final[-1]['e'] = dur

    print(json.dumps({'dur': dur, 'segments': final}))


def sync_offset(argv):
    if len(argv) < 2 or argv[0] in ('-h', '--help'):
        print('usage: tools.py sync-offset A.wav B.wav [sr]'); sys.exit(0 if argv and argv[0] in ('-h', '--help') else 1)
    import numpy as np
    def load(p):
        w = wave.open(p, 'rb'); a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32); w.close()
        return a - a.mean()
    a = load(argv[0]); b = load(argv[1]); sr = int(argv[2]) if len(argv) > 2 else 16000
    n = 1 << int(np.ceil(np.log2(len(a) + len(b))))
    cc = np.fft.irfft(np.fft.rfft(a, n) * np.conj(np.fft.rfft(b, n)), n)
    cc = np.concatenate((cc[-(len(b) - 1):], cc[:len(a)]))
    i = int(np.argmax(cc)); lag = (i - (len(b) - 1)) / sr
    conf = abs(cc[i]) / (np.median(np.abs(cc)) + 1e-9)
    print(f"{lag:.3f} {conf:.0f}")


if __name__ == '__main__':
    if len(sys.argv) < 2 or sys.argv[1] not in COMMANDS:
        print(f"usage: tools.py {'|'.join(COMMANDS)} ...")
        sys.exit(0 if len(sys.argv) > 1 and sys.argv[1] in ('-h', '--help') else 1)
    globals()[sys.argv[1].replace('-', '_')](sys.argv[2:])
