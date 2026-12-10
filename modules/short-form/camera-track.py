#!/usr/bin/env python3
"""
camera-track.py: how the camera moved, every frame, so a proof card can be pinned to the ROOM behind the speaker
(a card behind the speaker sticks to the wall and moves with the phone; the speaker walks in front of it).

Background features (the speaker masked out by the matte, or by the face box grown to head and shoulders) are tracked frame
to frame with Lucas Kanade optical flow, a similarity is fitted with RANSAC, rotation is dropped (a phone held upright),
and the per frame steps are composed into the cumulative move since frame 0. Sampled at the FOOTAGE's own rate (30 fps),
never the 15 fps face tracker: that coarseness is what reads as a slideshow.

Usage:
  camera-track.py --video <base.mp4> --track <track.json> [--alpha <alpha.mp4>] [--fps 30] [--width 540] [--debug <cam.mp4>]

Writes into the track json:
  camera: { fps, frames: [[dx, dy, scale, ok], ...], reliable, okFrac, medianInliers, badSpans: [[t0, t1], ...], method }
  a point P on frame 0 is at scale*P + [dx, dy] on frame i (canvas px, 1080x1920). `ok` 0 marks a frame whose step
  was held or frozen. `reliable` false (under 80% good frames) zeroes every entry so nothing is pinned to a bad track.
"""
import argparse
import json
import math
import os
import subprocess
import sys

try:
    import cv2
    import numpy as np
except ImportError:   # --help still works before the Python packages are installed (pip install -r requirements.txt)
    if not ({'-h', '--help'} & set(sys.argv)):
        raise
    cv2 = np = None

FFMPEG = os.environ.get('FFMPEG_PATH') or 'ffmpeg'
FFPROBE = os.environ.get('FFPROBE_PATH') or 'ffprobe'


def log(m):
    sys.stderr.write(f'[camera] {m}\n')


def probe(path):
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
    """No matte: the face box grown to head and shoulders (the growth context-cues.mjs uses) is kept out of the tracking."""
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
    """Scale and translation only (least squares): s from the spread ratio, t from the means. Returns (s, dx, dy, median residual)."""
    c0, c1 = p0.mean(axis=0), p1.mean(axis=0)
    d0, d1 = p0 - c0, p1 - c1
    denom = float((d0 * d0).sum())
    s = float((d0 * d1).sum() / denom) if denom > 1e-6 else 1.0
    t = c1 - s * c0
    res = np.linalg.norm((s * p0 + t) - p1, axis=1)
    return s, float(t[0]), float(t[1]), float(np.median(res)) if len(res) else 0.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--video', required=True)
    ap.add_argument('--track', required=True)
    ap.add_argument('--alpha')
    ap.add_argument('--fps', type=float, default=30)
    ap.add_argument('--width', type=int, default=540)
    ap.add_argument('--debug')
    a = ap.parse_args()

    W, H, src_fps = probe(a.video)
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
    rows = []          # [dx, dy, s, ok] in canvas px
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
                # a point that lands on the speaker in the new frame is not background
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
            # compose: P_i = s * (cum_s * P0 + cum_t) + d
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
    # a centered [1,2,1]/4 on the cumulative values kills single frame jitter without the lag of an EMA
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


if __name__ == '__main__':
    main()
