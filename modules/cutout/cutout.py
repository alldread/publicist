#!/usr/bin/env python3
import argparse, glob, json, os, shutil, subprocess, sys
os.environ.setdefault('OPENCV_IO_ENABLE_OPENEXR', '1')

COMMANDS = ('matte', 'plate', 'proof', 'layers', 'mask-clean', 'mask-fix')


def matte(argv):
    import numpy as np
    import cv2
    import mediapipe as mp
    from mediapipe.tasks import python as mp_python
    from mediapipe.tasks.python import vision
    ap = argparse.ArgumentParser(prog='cutout.py matte')
    ap.add_argument('src'); ap.add_argument('out'); ap.add_argument('model')
    ap.add_argument('--ffmpeg', default='ffmpeg'); ap.add_argument('--threshold', type=float, default=0.5)
    a = ap.parse_args(argv)
    cap = cv2.VideoCapture(a.src)
    if not cap.isOpened():
        sys.exit(f'could not open {a.src}')
    W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    seg = vision.ImageSegmenter.create_from_options(vision.ImageSegmenterOptions(
        base_options=mp_python.BaseOptions(model_asset_path=a.model),
        running_mode=vision.RunningMode.VIDEO, output_confidence_masks=True))
    enc = subprocess.Popen([a.ffmpeg, '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', f'{W}x{H}', '-r', f'{fps:.3f}', '-i', '-',
                            '-vf', "tmix=frames=3:weights='1 2 1',format=yuv420p", '-c:v', 'libx264', '-crf', '8', a.out], stdin=subprocess.PIPE)
    n = empty = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        res = seg.segment_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), int(n * 1000 / fps))
        conf = res.confidence_masks[-1].numpy_view() if res.confidence_masks else np.zeros((H, W), np.float32)
        conf = np.squeeze(conf)
        if conf.shape != (H, W):
            conf = cv2.resize(conf, (W, H), interpolation=cv2.INTER_LINEAR)
        alpha = np.clip((conf - a.threshold * 0.6) / max(1e-3, a.threshold * 0.8), 0, 1)
        alpha = cv2.GaussianBlur(alpha, (0, 0), 1.5)
        m = (alpha * 255 + 0.5).astype(np.uint8)
        if (m > 128).mean() < 0.01:
            empty += 1
        enc.stdin.write(m.tobytes())
        n += 1
    enc.stdin.close()
    enc.wait()
    if enc.returncode != 0:
        sys.exit('ffmpeg could not write the matte')
    print(json.dumps({'frames': n, 'empty': empty}), flush=True)


def plate(argv):
    import numpy as np
    import cv2
    ap = argparse.ArgumentParser(prog='cutout.py plate')
    ap.add_argument('frame'); ap.add_argument('mask'); ap.add_argument('out')
    ap.add_argument('--grow', type=float, default=0.04); ap.add_argument('--blur', type=float, default=6.0)
    a = ap.parse_args(argv)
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


def proof(argv):
    import numpy as np
    import cv2
    base, alpha, out = argv[0:3]
    ts = [float(t) for t in argv[3:]] or [1.0]

    def grab(path, t):
        c = cv2.VideoCapture(path); c.set(cv2.CAP_PROP_POS_MSEC, t * 1000); return c.read()[1]

    top, bot = [], []
    for t in ts:
        f = grab(base, t); a = cv2.resize(grab(alpha, t), (f.shape[1], f.shape[0]))
        m = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY).astype(np.float32)[..., None] / 255
        red = f.astype(np.float32) * (1 - 0.55 * m) + np.array([40, 40, 255], np.float32) * 0.55 * m
        yy, xx = np.mgrid[0:f.shape[0], 0:f.shape[1]]
        checker = (((yy // 24) + (xx // 24)) % 2 * 60 + 90).astype(np.float32)[..., None].repeat(3, 2)
        cut = checker * (1 - m) + f.astype(np.float32) * m
        tw = 360; th = int(round(f.shape[0] * tw / f.shape[1]))
        for img, row in ((red, top), (cut, bot)):
            tile = cv2.resize(img.astype(np.uint8), (tw, th))
            cv2.putText(tile, f'{t}s', (8, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2, cv2.LINE_AA)
            row.append(tile)
    cv2.imwrite(out, np.vstack([np.hstack(top), np.hstack(bot)]))
    print(out)


def layers(argv):
    import numpy as np
    import cv2
    args = list(argv)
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
        x0, y0 = int((pl['x'] - ix) / s), int((pl['y'] - iy) / s)
        x1, y1 = int((pl['x'] + pl['w'] - ix) / s), int((pl['y'] + pl['h'] - iy) / s)
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(bw, x1), min(bh, y1)
        n, worst, fails, matte_frames = 0, 0.0, [], 0
        for i in range(int(c['t0'] * fps) + 3, min(int(c['t1'] * fps) - 3, len(F), len(B), len(A))):
            if (A[i] > 128).mean() > 0.01: matte_frames += 1
            m = A[i][y0:y1, x0:x1] > 200
            m = cv2.erode(m.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
            if m.sum() < 400: continue
            fin = cv2.resize(F[i][iy + int(y0 * s):iy + int(y1 * s), ix + int(x0 * s):ix + int(x1 * s)], (x1 - x0, y1 - y0)).astype(int)
            d = np.abs(fin - B[i][y0:y1, x0:x1].astype(int)).mean(axis=2)[m].mean()
            n += 1; worst = max(worst, d)
            if d > 25: fails.append(round(i / fps, 2))
        if matte_frames == 0:
            empty = True; print(f"{c['id']}: the matte is EMPTY over {c['t0']}-{c['t1']}s, nothing proven"); continue
        bad |= bool(fails)
        print(f"{c['id']}: {n} frames where they overlap the card, worst difference {worst:.1f} -> {'FAIL' if fails else 'ok'}{(' at ' + str(fails[:5])) if fails else ''}")
    sys.exit(2 if empty else (1 if bad else 0))


def mask_clean(argv):
    import numpy as np
    import cv2
    ap = argparse.ArgumentParser(prog='cutout.py mask-clean')
    ap.add_argument('src'); ap.add_argument('dst'); ap.add_argument('--bottom', type=float, default=0.72)
    a = ap.parse_args(argv)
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
            keep[k] = (y + h) >= a.bottom * H and area >= 0.03 * big
        dropped += int(count - 1 - keep[1:].sum())
        kept = keep[labels].astype(np.uint8)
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
        full = ((kept > 0) | holes).astype(np.uint8)
        out[cv2.erode(full, np.ones((5, 5), np.uint8)) > 0] = 255
        cv2.imwrite(os.path.join(a.dst, n), out)
    print(len(names), 'frames', dropped, 'floating regions dropped', flush=True)


def mask_fix(argv):
    import numpy as np
    import cv2
    mdir, bdir, plate_p, first = argv[0], argv[1], argv[2], int(argv[3])
    x0, y0, x1, y1 = map(int, argv[4].split(','))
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


if __name__ == '__main__':
    if len(sys.argv) < 2 or sys.argv[1] not in COMMANDS:
        print(f"usage: cutout.py {'|'.join(COMMANDS)} ...")
        sys.exit(0 if len(sys.argv) > 1 and sys.argv[1] in ('-h', '--help') else 1)
    globals()[sys.argv[1].replace('-', '_')](sys.argv[2:])
