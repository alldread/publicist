# ck_cutout_any.py: the CorridorKey 2 + SAM cutout merge for any frame size.
# Above the shoulders CorridorKey 2's matte and its own unmixed edge colour (hair carries no wall colour); below,
# SAM's matte and the footage colour (clean body and microphone). The seam sits at the same place in the picture as
# the original (row 900 of 1920, crossfaded over 160 rows), given as fractions of the height so a 1920x1080 base
# cut from the same camera gets the same seam. Run with CorridorKey's own Python (it has cv2 with OpenEXR).
#   python ck_cutout_any.py <frames> <exr> <sam_pngs> <out> [--seam 0.469] [--blend 0.083]
import os, sys, glob, argparse
os.environ.setdefault("OPENCV_IO_ENABLE_OPENEXR", "1")
import numpy as np, cv2

ap = argparse.ArgumentParser()
ap.add_argument('frames'); ap.add_argument('exr'); ap.add_argument('sam'); ap.add_argument('out')
ap.add_argument('--seam', type=float, default=900 / 1920); ap.add_argument('--blend', type=float, default=160 / 1920)
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)

def to_srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(x, 1 / 2.4) - 0.055)

names = sorted(os.path.basename(p) for p in glob.glob(os.path.join(a.frames, '*.png')))


def one(job):
    i, n = job
    dst = os.path.join(a.out, n)
    if os.path.exists(dst):
        return
    base = cv2.imread(os.path.join(a.frames, n), cv2.IMREAD_COLOR).astype(np.float32) / 255.0
    H = base.shape[0]
    rows = np.clip((np.arange(H) - a.seam * H) / max(1.0, a.blend * H), 0, 1)[:, None]
    e = cv2.imread(os.path.join(a.exr, n[:-4] + '.exr'), cv2.IMREAD_UNCHANGED)
    s = cv2.imread(os.path.join(a.sam, f'{i + 1:04d}.png'), cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255.0
    if e is None:
        # CorridorKey skipped this frame: SAM alone
        rgba = np.dstack([base, s]) * 255 + 0.5
    else:
        a_ck = np.clip(e[..., 3], 0, 1)
        fg = to_srgb(e[..., :3] / np.maximum(a_ck[..., None], 1e-4))
        a_top = np.clip((a_ck - 0.22) / 0.70, 0, 1)
        al = a_top * (1 - rows) + s * rows
        edge = np.clip((0.97 - a_ck) / 0.35, 0, 1) * (1 - rows[:, 0])[:, None]
        col = base * (1 - edge[..., None]) + fg * edge[..., None]
        rgba = np.dstack([col, al]) * 255 + 0.5
    tmp = dst[:-4] + '.tmp.png'
    cv2.imwrite(tmp, rgba.astype(np.uint8))
    os.replace(tmp, dst)


if __name__ == '__main__':
    # one frame per worker process (the GPU box has the cores; a 30 s chunk went from 5 minutes to under one)
    from multiprocessing import Pool
    with Pool(max(2, min(16, (os.cpu_count() or 4) - 2))) as pool:
        for _ in pool.imap_unordered(one, list(enumerate(names)), chunksize=4):
            pass
    print(len(names), 'frames', flush=True)
