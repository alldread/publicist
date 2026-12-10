#!/usr/bin/env python3
"""
card-mock.py — one still per proof card, taken from the clip as it plays, for the review gate (the owner sees each card before it ships).

"Show me the screenshots you intend to use before you do it." At the review gate every clip with proof cards
(an article headline, a YouTube card, a web page) shows each card on the real frame at play size with the speaker in front,
and a Remove button per card. This makes those stills and the list the gate reads.

The still is the FINAL render's own frame at the middle of the card's time on screen (crop: the hook bar plus the
video, about 540 px wide), so what gets approved is exactly what plays. Only when the render is missing (or
--composite) is it rebuilt: the base frame, the card at its measured spot with a soft shadow, the speaker's matte on top
That rebuild has no hook text and no card animation, so the render wins.

Usage: python card-mock.py <slug>.edit.json --out-dir <dir> [--video <final.mp4>] [--width 540] [--composite]
  --video      the render to read (default <plan dir>/<slug>.mp4)
  writes       <dir>/<slug>.card-<id>.jpg per card and <dir>/<slug>.cards.json:
               [{id, proof, title, sub, url, t0, t1, mock}] (t0/t1 = seconds the card is on screen, mock = the jpg's file name)
               a plan with no proof cards writes [] and exits 0

Which cards: the ones the studio renderer really draws (plan-core.js renderableCues: render !== false, confidence over the
floor, never three things at once) that are proof or picture cards (kind proof, web or image) with a src. The layout
(where the video and the hook sit per look) and each card's window (runTiming, for a run of cards) come from
plan-core.js itself through node, so this never drifts from the renderer.
"""
import argparse, json, os, subprocess, sys
try:
    import cv2
    import numpy as np
except ImportError:   # --help still works before the Python packages are installed (pip install -r requirements.txt)
    if not ({'-h', '--help'} & set(sys.argv)):
        raise
    cv2 = np = None

HERE = os.path.dirname(os.path.abspath(__file__))
CORE = os.path.join(HERE, '..', 'studio', 'src', 'plan-core.js')
FFMPEG = os.environ.get('FFMPEG_PATH') or 'ffmpeg'
CARD_KINDS = ('proof', 'web', 'image')

# plan-core.js does the layout and the timing; node prints {layout, inset, cues:[{..., enter, exit}]}
NODE = r"""
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const [core, planFile] = process.argv.slice(1);
const { normalizePlan, renderableCues, runTiming, layoutFor, insetFor } = await import(pathToFileURL(core).href);
const raw = JSON.parse(fs.readFileSync(planFile, 'utf8'));
if (typeof raw.track === 'string') raw.track = null;   // the layout never reads it
const p = normalizePlan(raw);
const cues = renderableCues(p).map((c) => ({ ...c, ...runTiming(c) }));
console.log(JSON.stringify({ layout: layoutFor(p), inset: insetFor(p), cues }));
"""


def plan_info(plan_path):
    out = subprocess.run(['node', '--input-type=module', '-e', NODE, CORE, plan_path], capture_output=True, text=True)
    if out.returncode:
        sys.exit(f'[card-mock] plan-core failed: {out.stderr.strip()}')
    return json.loads(out.stdout)


def grab(path, t):
    """One frame at t seconds, exact (ffmpeg decodes up to it), as a BGR array; None when there is none."""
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
    """The fallback: a 1080x1920 canvas rebuilt from the base, the card and the speaker's matte (no hook, no animation)."""
    W, H = (plan.get('size') or [1080, 1920])
    lay, inset = info['layout'], info['inset']
    base = plan['base'] if os.path.isabs(plan['base']) else os.path.join(plan_dir, plan['base'])
    f = grab(base, t)
    if f is None:
        sys.exit(f'[card-mock] no frame at {t:.2f}s in {base}')
    alpha_path = base[:-4] + '.alpha.mp4' if base.endswith('.mp4') else None
    a = grab(alpha_path, t) if alpha_path and os.path.exists(alpha_path) else None
    # where the base sits on the canvas: the inset (bars, BL) or the video band of the look, cover fit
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
            canvas = canvas * (1 - person[..., None]) + room * person[..., None]   # the speaker on top, then the card, then the room
    return canvas.astype(np.uint8)


def main():
    ap = argparse.ArgumentParser(description='Review gate stills of every proof card, from the final render.')
    ap.add_argument('plan'); ap.add_argument('--out-dir', required=True); ap.add_argument('--video')
    ap.add_argument('--width', type=int, default=540); ap.add_argument('--composite', action='store_true')
    args = ap.parse_args()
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
    # the crop: the hook bar plus the video (bars: hook above, coaching: hook below, full frame: the whole canvas)
    H = (plan.get('size') or [1080, 1920])[1]
    y0 = max(0, min(int(lay['videoTop']), int(lay['hookTop'])))
    y1 = min(H, max(int(lay['videoTop']) + int(lay['videoH']), int(lay['hookTop']) + int(lay['hookH'])))
    cards = []
    for cue in info['cues']:
        if cue.get('kind') not in CARD_KINDS or not cue.get('src'):
            continue
        t0, t1 = float(cue['enter']), float(cue['exit'])
        tm = (t0 + t1) / 2
        frame = grab(video, tm) if use_render else None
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


if __name__ == '__main__':
    main()
