import json, os, sys

CMD = sys.argv.pop(1) if len(sys.argv) > 1 else ''
if CMD in ('board', 'click'):
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance, ImageOps
    from scipy import ndimage
elif CMD == 'faces':
    import cv2, numpy as np
    import mediapipe as mp
    from mediapipe.tasks import python as mp_python
    from mediapipe.tasks.python import vision
elif CMD == 'match':
    import cv2
    import numpy as np
else:
    sys.exit('usage: thumbs.py board|click|faces|match ...')

W, H = 1280, 720
FONTSPEC = json.loads(os.environ.get('THUMB_FONTS') or '{}')
COLSPEC = json.loads(os.environ.get('THUMB_COLORS') or '{}')
hexrgb = lambda h, d: tuple(int(str(h).lstrip('#')[i:i + 2], 16) for i in (0, 2, 4)) if h and len(str(h).lstrip('#')) == 6 else d
MARK = FONTSPEC.get('marker') or ''
FONT = FONTSPEC.get('display') or ''
INK = (28, 30, 36); YEL = (255, 214, 64); RED = (214, 60, 50); GRN = (36, 148, 86); RUST = hexrgb(COLSPEC.get('bar'), (200, 104, 60)); BLUE = (40, 92, 200)
TONE = {'red': RED, 'green': GRN, 'ink': INK, 'blue': BLUE}
COL = {'white': (255, 255, 255), 'gold': hexrgb(COLSPEC.get('accent'), (255, 200, 40)), 'red': (236, 44, 44), 'green': (52, 208, 98)}
GLOW = {'gold': (255, 200, 60), 'orange': (255, 120, 20), 'green': (60, 220, 110), 'red': (240, 50, 50), 'blue': (70, 150, 255)}
COLUMN = (36, 668)
STROKE = 9
HEAD_W = 0.66
MODEL = os.environ.get('FACE_LANDMARKER_MODEL', '')
EMOTIONS = ('shock', 'grin', 'doubt', 'serious')
GAP_OPEN = 0.03
mk = lambda s, bold=True: ImageFont.truetype(MARK, s)

def dewall(rgb, a, face, k):
    fx, fy, fw, fh = [v * k for v in face]; im = np.array(rgb).astype(np.int16); al = np.array(a)
    luma = im.mean(axis=2); skin = float(np.median(luma[int(fy + fh * .45):int(fy + fh * .75), int(fx + fw * .3):int(fx + fw * .7)]))
    zone = np.zeros(al.shape, bool); zone[:int(fy + fh * .95), int(max(0, fx - fw * 1.2)):int(fx + fw * 2.2)] = True
    yy, xx = np.ogrid[:al.shape[0], :al.shape[1]]
    zone &= ((xx - (fx + fw / 2)) / (fw * HEAD_W)) ** 2 + ((yy - (fy + fh * .42)) / (fh * .95)) ** 2 > 1
    wall = zone & (al > 60) & (luma > skin + 14)
    wall = ndimage.binary_opening(wall, iterations=2 * k)
    return round(float(wall.sum() / (fw * fh)), 3)

def cutout(rgb_path, alpha_path, keep, face, enhance):
    rgb = Image.open(rgb_path).convert('RGB'); a = Image.open(alpha_path).convert('L').resize(rgb.size, Image.LANCZOS)
    k = max(1, round(rgb.size[1] / 1080))
    wallv = dewall(rgb, a, face, k) if face else None
    m = np.array(a) > 60; lab, n = ndimage.label(m)
    if n > 1: a = Image.fromarray((np.array(a) * (lab == (1 + int(np.argmax(ndimage.sum(m, lab, range(1, n + 1))))))).astype('uint8'))
    x0, y0, x1, y1 = a.point(lambda v: 255 if v > 60 else 0).getbbox()
    pose = {}
    if face:
        fx, fy, fw, fh = [v * k for v in face]; cxf = fx + fw / 2
        pose = {'reach': round(max(cxf - x0, x1 - cxf) / fw, 2)}
        im = np.array(rgb).astype(np.int16); mm = np.array(a) > 60
        skin = np.median(im[int(fy + fh * .45):int(fy + fh * .75), int(fx + fw * .3):int(fx + fw * .7)].reshape(-1, 3), axis=0)
        like = (np.abs(im - skin).max(axis=2) < 38) & mm; like[:int(fy)] = False; like[int(fy + fh * 1.6):] = False; like[:, int(fx - fw * .35):int(fx + fw * 1.35)] = False
        pose['hand'] = round(float(like.sum() / (fw * fh)), 3)
    y1 = y0 + int((y1 - y0) * keep)
    rgb = rgb.crop((x0, y0, x1, y1)); a = a.crop((x0, y0, x1, y1)).filter(ImageFilter.MinFilter(4 * k + 1)).filter(ImageFilter.GaussianBlur(1.0 * k))
    rgb = ImageEnhance.Brightness(rgb).enhance(enhance[0]); rgb = ImageEnhance.Contrast(rgb).enhance(enhance[1]); rgb = ImageEnhance.Color(rgb).enhance(enhance[2])
    rgb.putalpha(a)
    return rgb, {'hair_top': int(y0 / k), 'area': int((np.array(a) > 60).sum() / (k * k)), **pose, **({'wall': wallv} if wallv is not None else {})}

def sans(size, weight=700):
    return ImageFont.truetype(FONTSPEC['sans_bold'] if weight >= 800 else FONTSPEC['sans'], size)

def place(im, cut, height, cx):
    s = height / cut.size[1]; c = cut.resize((int(cut.size[0] * s), height), Image.LANCZOS).filter(ImageFilter.UnsharpMask(1.5, 60, 2))
    x = int(cx - c.size[0] / 2); y = H - height
    sh = Image.new('RGBA', im.size, (0, 0, 0, 0)); sh.paste((0, 0, 0, 120), (x + 10, y + 12), c.split()[3].filter(ImageFilter.GaussianBlur(14))); im.alpha_composite(sh)
    im.alpha_composite(c, (x, y))

def bar(im, words, cx=640, top=26, size=108, fill=RUST):
    d = ImageDraw.Draw(im); f = sans(size)
    while d.textlength(words, font=f) > W - 200 and size > 60: size -= 4; f = sans(size)
    w = d.textlength(words, font=f); h = int(size * 1.32); x0 = int(cx - w / 2 - 38)
    d.rectangle((x0, top, x0 + w + 76, top + h), fill=fill); d.text((x0 + 38, top + int(size * 0.02)), words, font=f, fill=(255, 255, 255))
    return top + h

def wall(colour=(226, 228, 232), line=(216, 218, 223)):
    im = Image.new('RGB', (W, H), colour); d = ImageDraw.Draw(im)
    for x in range(0, W, 32): d.line((x, 0, x, H), fill=line)
    for y in range(0, H, 32): d.line((0, y, W, y), fill=line)
    return im

def highlight(d, xy, text, f):
    x, y = xy; w = d.textlength(text, font=f); b = d.textbbox((x, y), text, font=f)
    d.rounded_rectangle((x - 6, b[3] - f.size * 0.40, x + w + 6, b[3] + 3), 6, fill=YEL)

def fit_mark(d, text, size, width):
    f = mk(size)
    while d.textlength(text, font=f) > width and size > 20: size -= 2; f = mk(size)
    return f

def board(spec):
    im = wall(); d = ImageDraw.Draw(im)
    sh = Image.new('L', (W, H), 0); ImageDraw.Draw(sh).rounded_rectangle((46, 116, 1250, 780), 26, fill=130); im.paste((118, 122, 130), mask=sh.filter(ImageFilter.GaussianBlur(14)))
    d.rounded_rectangle((36, 104, 1244, 780), 26, fill=(168, 172, 180)); d.rounded_rectangle((50, 118, 1230, 780), 16, fill=(252, 252, 250))
    colw = 380
    x, y = 72, 172; f = fit_mark(d, spec['left_title'], 60, colw); highlight(d, (x, y), spec['left_title'], f); d.text((x, y), spec['left_title'], font=f, fill=INK); y += 86
    for i, q in enumerate(spec.get('left', [])[:3]):
        f2 = fit_mark(d, q, 48, colw - 60); d.ellipse((x, y + 4, x + 48, y + 52), outline=INK, width=5); d.text((x + 14, y + 6), str(i + 1), font=mk(34), fill=INK); d.text((x + 62, y + 2), q, font=f2, fill=INK); y += 66
    x, y = 850, 172; f = fit_mark(d, spec['right_title'], 60, colw); highlight(d, (x, y), spec['right_title'], f); d.text((x, y), spec['right_title'], font=f, fill=INK); y += 86
    for l, col in spec.get('right', [])[:3]: d.text((x, y), l, font=fit_mark(d, l, 48, colw), fill=TONE.get(col, INK)); y += 66
    return im.convert('RGBA'), 640

def proof(spec):
    im = Image.new('RGB', (W, H), (14, 15, 18)); d = ImageDraw.Draw(im)
    glow = Image.new('L', (W, H), 0); ImageDraw.Draw(glow).ellipse((-200, -100, 700, 800), fill=70); im.paste((60, 66, 80), mask=glow.filter(ImageFilter.GaussianBlur(160)))
    x0, y0, x1, y1 = 548, 150, 1250, 690
    d.rectangle((x0 + 10, y0 + 12, x1 + 10, y1 + 12), fill=(0, 0, 0)); d.rectangle((x0, y0, x1, y1), fill=(250, 250, 248))
    t = spec['card_title'].upper(); f = fit_mark(d, t, 84, x1 - x0 - 80); d.text((x0 + 40, y0 + 34), t, font=f, fill=INK); yy = y0 + 34 + f.size + 14
    d.line((x0 + 40, yy, x1 - 40, yy), fill=INK, width=5)
    steps = spec['steps'][:3]; left = x0 + 96; inner = x1 - left - 40; rowh = (y1 - yy - 40) / 3
    bs = min(fit_mark(d, str(b), 112, inner * 0.52).size for b, _ in steps); ss = min(fit_mark(d, str(sm).upper(), 64, inner * 0.42).size for _, sm in steps)
    numw = max(d.textlength(str(b), font=mk(bs)) for b, _ in steps)
    for i, (big, small) in enumerate(steps):
        col = GRN if i == len(steps) - 1 else INK; y = yy + 24 + rowh * i
        if i == len(steps) - 1: d.line((x0 + 40, y + 2, x1 - 40, y + 2), fill=INK, width=4)
        d.text((left + numw - d.textlength(str(big), font=mk(bs)), y + (rowh - bs) / 2 - 6), str(big), font=mk(bs), fill=col)
        d.text((left + numw + 34, y + (rowh - ss) / 2 + 2), str(small).upper(), font=mk(ss), fill=col)
    return im.convert('RGBA'), 244

def listing(spec):
    im = wall((244, 244, 242), (236, 236, 234)); d = ImageDraw.Draw(im)
    count = max(3, min(6, int(spec.get('count', 4)))); slots = [(70, 250), (70, 400), (880, 250), (880, 400), (70, 550), (880, 550)][:count]
    for i, (x, y) in enumerate(slots):
        d.text((x, y - 8), f'{i + 1}.', font=mk(70), fill=INK)
        if i == 0:
            parts = spec['first'].split(' '); half = (len(parts) + 1) // 2; lines = [' '.join(parts[:half]), ' '.join(parts[half:])] if len(spec['first']) > 14 else [spec['first']]
            for k, l in enumerate(lines): d.text((x + 84, y - 10 + k * 66), l, font=fit_mark(d, l, 64, 330), fill=INK)
        else:
            for k in range(2): d.rounded_rectangle((x + 84, y + 8 + k * 54, x + 84 + (290 if k == 0 else 230), y + 44 + k * 54), 9, fill=INK)
    return im.convert('RGBA'), 640

def caption(im, lines):
    d = ImageDraw.Draw(im); size = 92; f = sans(size, 800); a, b = lines[0].upper(), lines[1].upper()
    while d.textlength(a + ' ' + b, font=f) > W - 110 and size > 48: size -= 4; f = sans(size, 800)
    wa, wb = d.textlength(a + ' ', font=f), d.textlength(b, font=f); x = int((W - wa - wb - 36) / 2); y = H - int(size * 1.45)
    sh = Image.new('RGBA', im.size, (0, 0, 0, 0)); ImageDraw.Draw(sh).text((x + 4, y + 6), a, font=f, fill=(0, 0, 0, 200)); im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(8)))
    d = ImageDraw.Draw(im); d.text((x, y), a, font=f, fill=(255, 255, 255), stroke_width=3, stroke_fill=(20, 20, 20))
    d.rectangle((x + wa - 4, y + 6, x + wa + wb + 32, y + int(size * 1.22)), fill=(226, 40, 40)); d.text((x + wa + 14, y), b, font=f, fill=(255, 255, 255))

def board_main():
    for _k in ('marker', 'sans', 'sans_bold'):
        if not os.path.exists(FONTSPEC.get(_k) or ''): sys.exit(f'no {_k} font file: thumbs.mjs fetches it from Google Fonts')
    spec = json.load(open(sys.argv[1])); style = spec['style']
    im, cx = {'board': board, 'proof': proof, 'list': listing}[style](spec)
    cut, info = cutout(spec['rgb'], spec['alpha'], 0.62 if style == 'board' else 0.70, spec.get('face'), (1.22, 1.1, 1.08))
    if style == 'board': bar(im, spec['words'].lower(), cx=640); place(im, cut, 568, cx)
    elif style == 'proof': bar(im, spec['words'].lower(), cx=270, top=24, size=74, fill=(226, 40, 40)); place(im, cut, 610, cx)
    else: place(im, cut, 660, cx); caption(im, spec['caption'])
    im.convert('RGB').save(sys.argv[2], quality=93)
    print(json.dumps(info))

def place_glow(canvas, cut, height, cx, glow):
    s = height / cut.size[1]; c = cut.resize((int(cut.size[0] * s), height), Image.LANCZOS).filter(ImageFilter.UnsharpMask(2, 90, 2))
    pad = 44; big = Image.new('L', (c.size[0] + 2 * pad, c.size[1] + pad), 0); big.paste(c.split()[3], (pad, pad))
    ring = big.filter(ImageFilter.MaxFilter(STROKE * 2 + 1)).filter(ImageFilter.GaussianBlur(1.2))
    x = int(cx - c.size[0] / 2) - pad; y = H - c.size[1] - pad
    lay = Image.new('RGBA', canvas.size, (0, 0, 0, 0)); lay.paste((0, 0, 0, 190), (x + 14, y + 16), ring.filter(ImageFilter.GaussianBlur(18))); canvas.alpha_composite(lay)
    lay = Image.new('RGBA', canvas.size, (0, 0, 0, 0)); lay.paste(glow + (210,), (x, y), big.filter(ImageFilter.MaxFilter(41)).filter(ImageFilter.GaussianBlur(26))); canvas.alpha_composite(lay)
    lay = Image.new('RGBA', canvas.size, (0, 0, 0, 0)); lay.paste((255, 255, 255, 255), (x, y), ring); canvas.alpha_composite(lay)
    canvas.alpha_composite(c, (x + pad, y + pad))

def line_width(words, size):
    f = ImageFont.truetype(FONT, size); d = ImageDraw.Draw(Image.new('L', (8, 8)))
    return d.textlength(' '.join(w for w, _ in words), font=f)

def fit(lines, logo_h):
    width = COLUMN[1] - COLUMN[0]; room = H - 44 - (logo_h + 30 if logo_h else 0)
    sizes = []
    for words in lines:
        cap = 236 if any(c == 'gold' for _, c in words) else 190
        s = cap
        while s > 60 and line_width(words, s) > width: s -= 2
        sizes.append(s)
    plain = [s for s, words in zip(sizes, lines) if not any(c == 'gold' for _, c in words)]
    if plain:
        top = int(min(plain) * 1.25); sizes = [s if any(c == 'gold' for _, c in words) else min(s, top) for s, words in zip(sizes, lines)]
    while sum(int(s * 1.08) for s in sizes) > room: sizes = [int(s * 0.96) for s in sizes]
    return sizes

def draw_line(canvas, x, y, words, size):
    f = ImageFont.truetype(FONT, size); stroke = max(8, size // 13)
    lay = Image.new('RGBA', canvas.size, (0, 0, 0, 0)); d = ImageDraw.Draw(lay)
    text = ' '.join(w for w, _ in words); top = d.textbbox((0, 0), text, font=f)[1]
    d.text((x, y - top), text, font=f, fill=(0, 0, 0, 255), stroke_width=stroke, stroke_fill=(0, 0, 0, 255))
    sh = lay.filter(ImageFilter.GaussianBlur(11)); canvas.alpha_composite(ImageChopsOffset(sh, 8, 10))
    lay = Image.new('RGBA', canvas.size, (0, 0, 0, 0)); d = ImageDraw.Draw(lay); cx = x
    for i, (w, c) in enumerate(words):
        piece = w + (' ' if i < len(words) - 1 else '')
        d.text((cx, y - top), piece, font=f, fill=COL.get(c, COL['white']), stroke_width=stroke, stroke_fill=(8, 8, 8))
        cx += d.textlength(piece, font=f)
    canvas.alpha_composite(lay)

def ImageChopsOffset(im, dx, dy):
    out = Image.new('RGBA', im.size, (0, 0, 0, 0)); out.paste(im, (dx, dy)); return out

def click_main():
    if not os.path.exists(FONT): sys.exit(f'no display font file ({FONT or "THUMB_FONTS.display not set"}): thumbs.mjs fetches it from Google Fonts')
    spec = json.load(open(sys.argv[1])); out = sys.argv[2]
    bg = ImageOps.fit(Image.open(spec['bg']).convert('RGB'), (W, H), Image.LANCZOS)
    bg = ImageEnhance.Color(bg).enhance(1.28).convert('RGBA')
    shade = Image.new('L', (W, H), 0); ImageDraw.Draw(shade).rectangle((-80, -80, COLUMN[1] + 40, H + 80), fill=140)
    shade = shade.filter(ImageFilter.GaussianBlur(90)); bg.alpha_composite(Image.merge('RGBA', [Image.new('L', (W, H), 0)] * 3 + [shade]))
    cut, info = cutout(spec['rgb'], spec['alpha'], 0.68, spec.get('face'), (1.25, 1.15, 1.15))
    place_glow(bg, cut, 700, 1000, GLOW.get(spec.get('glow'), GLOW['gold']))
    logo = None
    if spec.get('logo') and os.path.exists(spec['logo']):
        im = Image.open(spec['logo']).convert('RGBA'); h = 62; im = im.resize((max(1, int(im.size[0] * h / im.size[1])), h), Image.LANCZOS)
        if im.size[0] > 300: im = im.resize((300, int(h * 300 / im.size[0])), Image.LANCZOS)
        logo = Image.new('RGBA', (im.size[0] + 36, im.size[1] + 36), (0, 0, 0, 0)); ImageDraw.Draw(logo).rounded_rectangle((0, 0, logo.size[0] - 1, logo.size[1] - 1), 14, fill=(255, 255, 255, 255)); logo.alpha_composite(im, (18, 18))
    lines = spec['lines']; sizes = fit(lines, logo.size[1] if logo else 0)
    total = sum(int(s * 1.08) for s in sizes) + (logo.size[1] + 30 if logo else 0); y = max(22, (H - total) // 2)
    for words, s in zip(lines, sizes): draw_line(bg, COLUMN[0], y, words, s); y += int(s * 1.08)
    if logo: bg.alpha_composite(logo, (COLUMN[0] + 6, y + 22))
    bg.convert('RGB').save(out, quality=93)
    print(json.dumps(info))

def emotions(b):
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

def faces_main():
    if not os.path.exists(MODEL): sys.exit('no face landmarker model: set FACE_LANDMARKER_MODEL (thumbs.mjs downloads it)')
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
        gap = float(np.hypot(*(pts[13] - pts[14])) / max(1.0, y1 - y0))
        rows.append({'t': round(t, 4), 'gap': gap, 'sharp': float(cv2.Laplacian(face, cv2.CV_64F).var()), 'blink': max(b.get('eyeBlinkLeft', 0), b.get('eyeBlinkRight', 0)),
                     'away': max(b.get('eyeLookOutLeft', 0), b.get('eyeLookOutRight', 0), b.get('eyeLookUpLeft', 0), b.get('eyeLookDownLeft', 0)),
                     'jaw': b.get('jawOpen', 0.0), 'smile': (b.get('mouthSmileLeft', 0) + b.get('mouthSmileRight', 0)) / 2,
                     'yaw': yaw, 'roll': roll, 'pitch': pitch, 'box': [float(x0), float(y0), float(x1 - x0), float(y1 - y0)], 'emo': emotions(b)})
    if not rows: raise SystemExit('no face found in the scan')
    if '--refine' in sys.argv:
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

def match_main():
    x, y, w, h = [float(v) / 2 for v in sys.argv[3:7]]
    x0, y0, x1, y1 = int(max(0, x - w * 0.17)), int(max(0, y - h * 0.17)), int(min(960, x + w * 1.17)), int(min(540, y + h * 1.17))
    def face(g):
        g = cv2.resize(g, (960, 540), interpolation=cv2.INTER_AREA).astype(np.float32)[y0:y1, x0:x1]
        return (g - g.mean()) / (g.std() + 1e-6)
    base = face(cv2.imread(sys.argv[1], cv2.IMREAD_GRAYSCALE))
    cap = cv2.VideoCapture(sys.argv[2]); errs = []
    while True:
        ok, f = cap.read()
        if not ok: break
        errs.append(float(np.abs(face(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)) - base).mean()))
    b = int(np.argmin(errs))
    print(json.dumps({'best': b, 'err': round(errs[b], 3), 'edge': b in (0, len(errs) - 1), 'n': len(errs)}))

{'board': board_main, 'click': click_main, 'faces': faces_main, 'match': match_main}[CMD]()
