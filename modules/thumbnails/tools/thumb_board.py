"""thumb_board.py: the research thumbnail looks, each with the speaker's REAL cutout OVER the word bar.
Usage: python thumb_board.py <spec.json> <out.jpg>
spec: {"style": "board|proof|list", "rgb", "alpha", "words": "fire yourself", ...style fields}
  board  a whiteboard of the lesson behind the speaker, two or three lowercase words on a coloured bar.
         "left_title", "left": [3 short lines], "right_title", "right": [[line, "red|green|ink"], ...]
  proof  one white card with a single sum on it. "card_title", "steps": [["$100","COST"],["$500","PRICE"],["80%","MARGIN"]]
  list   a numbered list where only the first item can be read. "first": "Build the system", "count": 4, "caption": ["CEO ONLY HAS", "4 JOBS"]
Fonts and colours come from the environment that thumbs.mjs sets: THUMB_FONTS {"marker", "sans", "sans_bold"} (TTF files
from Google Fonts: Permanent Marker and Figtree by default) and THUMB_COLORS {"bar": "#hex"} (the word bar).
The method: modules/thumbnails/rules/thumbnails.md.
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance
from scipy import ndimage

W, H = 1280, 720
FONTSPEC = json.loads(os.environ.get('THUMB_FONTS') or '{}')
COLSPEC = json.loads(os.environ.get('THUMB_COLORS') or '{}')
hexrgb = lambda h, d: tuple(int(str(h).lstrip('#')[i:i + 2], 16) for i in (0, 2, 4)) if h and len(str(h).lstrip('#')) == 6 else d
MARK = FONTSPEC.get('marker') or ''
for _k in ('marker', 'sans', 'sans_bold'):
    if not os.path.exists(FONTSPEC.get(_k) or ''): sys.exit(f'no {_k} font file: thumbs.mjs fetches it from Google Fonts')
INK = (28, 30, 36); YEL = (255, 214, 64); RED = (214, 60, 50); GRN = (36, 148, 86); RUST = hexrgb(COLSPEC.get('bar'), (200, 104, 60)); BLUE = (40, 92, 200)
TONE = {'red': RED, 'green': GRN, 'ink': INK, 'blue': BLUE}
mk = lambda s, bold=True: ImageFont.truetype(MARK, s)


def sans(size, weight=700):
    return ImageFont.truetype(FONTSPEC['sans_bold'] if weight >= 800 else FONTSPEC['sans'], size)


HEAD_W = 0.66   # half the width of their head, ears included, in face widths


def dewall(rgb, a, face, k):
    """The matte sometimes keeps a patch of the pale room beside their head. Around their head (not on it) anything in the
    cutout that is clearly paler than their skin is wall, not them. Returns how much, in face areas: the caller refuses the
    frame (erasing the patch was tried and ate their neck when their head tilts)."""
    fx, fy, fw, fh = [v * k for v in face]; im = np.array(rgb).astype(np.int16); al = np.array(a)
    luma = im.mean(axis=2); skin = float(np.median(luma[int(fy + fh * .45):int(fy + fh * .75), int(fx + fw * .3):int(fx + fw * .7)]))
    zone = np.zeros(al.shape, bool); zone[:int(fy + fh * .95), int(max(0, fx - fw * 1.2)):int(fx + fw * 2.2)] = True
    yy, xx = np.ogrid[:al.shape[0], :al.shape[1]]                                        # their head, hairline to chin and ear to ear, is never touched
    zone &= ((xx - (fx + fw / 2)) / (fw * HEAD_W)) ** 2 + ((yy - (fy + fh * .42)) / (fh * .95)) ** 2 > 1
    wall = zone & (al > 60) & (luma > skin + 14)
    wall = ndimage.binary_opening(wall, iterations=2 * k)                                 # specks of light in their hair do not count
    return round(float(wall.sum() / (fw * fh)), 3)


def cutout(rgb_path, alpha_path, keep=0.70, face=None):   # head and shoulders, so their head is big in the frame
    rgb = Image.open(rgb_path).convert('RGB'); a = Image.open(alpha_path).convert('L').resize(rgb.size, Image.LANCZOS)
    k = max(1, round(rgb.size[1] / 1080))
    wallv = dewall(rgb, a, face, k) if face else None
    m = np.array(a) > 60; lab, n = ndimage.label(m)
    if n > 1: a = Image.fromarray((np.array(a) * (lab == (1 + int(np.argmax(ndimage.sum(m, lab, range(1, n + 1))))))).astype('uint8'))
    x0, y0, x1, y1 = a.point(lambda v: 255 if v > 60 else 0).getbbox()
    pose = {}
    if face:   # an arm held out: how far the cutout reaches to either side of their face, in face widths (about 2 at rest)
        fx, fy, fw, fh = [v * k for v in face]; cxf = fx + fw / 2
        pose = {'reach': round(max(cxf - x0, x1 - cxf) / fw, 2)}
        # a raised hand: skin inside the cutout beside their face and neck, down to their chest, in face areas (0 at rest)
        im = np.array(rgb).astype(np.int16); mm = np.array(a) > 60
        skin = np.median(im[int(fy + fh * .45):int(fy + fh * .75), int(fx + fw * .3):int(fx + fw * .7)].reshape(-1, 3), axis=0)
        like = (np.abs(im - skin).max(axis=2) < 38) & mm; like[:int(fy)] = False; like[int(fy + fh * 1.6):] = False; like[:, int(fx - fw * .35):int(fx + fw * 1.35)] = False
        pose['hand'] = round(float(like.sum() / (fw * fh)), 3)
    y1 = y0 + int((y1 - y0) * keep)
    rgb = rgb.crop((x0, y0, x1, y1)); a = a.crop((x0, y0, x1, y1)).filter(ImageFilter.MinFilter(4 * k + 1)).filter(ImageFilter.GaussianBlur(1.0 * k))
    rgb = ImageEnhance.Brightness(rgb).enhance(1.22); rgb = ImageEnhance.Contrast(rgb).enhance(1.1); rgb = ImageEnhance.Color(rgb).enhance(1.08)
    rgb.putalpha(a)
    return rgb, {'hair_top': int(y0 / k), 'area': int((np.array(a) > 60).sum() / (k * k)), **pose, **({'wall': wallv} if wallv is not None else {})}


def place(im, cut, height, cx):
    s = height / cut.size[1]; c = cut.resize((int(cut.size[0] * s), height), Image.LANCZOS).filter(ImageFilter.UnsharpMask(1.5, 60, 2))
    x = int(cx - c.size[0] / 2); y = H - height
    sh = Image.new('RGBA', im.size, (0, 0, 0, 0)); sh.paste((0, 0, 0, 120), (x + 10, y + 12), c.split()[3].filter(ImageFilter.GaussianBlur(14))); im.alpha_composite(sh)
    im.alpha_composite(c, (x, y))


def bar(im, words, cx=640, top=26, size=108, fill=RUST):
    """The word bar. Drawn BEFORE them, so their head sits over it."""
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
    # three rows like a sum on paper: the number big, its word beside it, a rule above the result (in green)
    steps = spec['steps'][:3]; left = x0 + 96; inner = x1 - left - 40; rowh = (y1 - yy - 40) / 3   # clear of their shoulder, which crosses the card's lower corner
    rowh = (y1 - yy - 40) / 3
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
    """list look: the claim across the bottom, the number in a red box (over them: it is the hook)."""
    d = ImageDraw.Draw(im); size = 92; f = sans(size, 800); a, b = lines[0].upper(), lines[1].upper()
    while d.textlength(a + ' ' + b, font=f) > W - 110 and size > 48: size -= 4; f = sans(size, 800)
    wa, wb = d.textlength(a + ' ', font=f), d.textlength(b, font=f); x = int((W - wa - wb - 36) / 2); y = H - int(size * 1.45)
    sh = Image.new('RGBA', im.size, (0, 0, 0, 0)); ImageDraw.Draw(sh).text((x + 4, y + 6), a, font=f, fill=(0, 0, 0, 200)); im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(8)))
    d = ImageDraw.Draw(im); d.text((x, y), a, font=f, fill=(255, 255, 255), stroke_width=3, stroke_fill=(20, 20, 20))
    d.rectangle((x + wa - 4, y + 6, x + wa + wb + 32, y + int(size * 1.22)), fill=(226, 40, 40)); d.text((x + wa + 14, y), b, font=f, fill=(255, 255, 255))


def main():
    spec = json.load(open(sys.argv[1])); style = spec['style']
    im, cx = {'board': board, 'proof': proof, 'list': listing}[style](spec)
    cut, info = cutout(spec['rgb'], spec['alpha'], keep=0.62 if style == 'board' else 0.70, face=spec.get('face'))   # the board crops tighter: their head stays big under the word bar
    if style == 'board': bar(im, spec['words'].lower(), cx=640); place(im, cut, 568, cx)
    elif style == 'proof': bar(im, spec['words'].lower(), cx=270, top=24, size=74, fill=(226, 40, 40)); place(im, cut, 610, cx)
    else: place(im, cut, 660, cx); caption(im, spec['caption'])
    im.convert('RGB').save(sys.argv[2], quality=93)
    print(json.dumps(info))


main()
