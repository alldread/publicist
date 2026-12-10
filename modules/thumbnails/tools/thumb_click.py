import json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance, ImageOps
from scipy import ndimage

W, H = 1280, 720
FONTSPEC = json.loads(os.environ.get('THUMB_FONTS') or '{}')
COLSPEC = json.loads(os.environ.get('THUMB_COLORS') or '{}')
hexrgb = lambda h, d: tuple(int(str(h).lstrip('#')[i:i + 2], 16) for i in (0, 2, 4)) if h and len(str(h).lstrip('#')) == 6 else d
FONT = FONTSPEC.get('display') or ''
if not os.path.exists(FONT): sys.exit(f'no display font file ({FONT or "THUMB_FONTS.display not set"}): thumbs.mjs fetches it from Google Fonts')
COL = {'white': (255, 255, 255), 'gold': hexrgb(COLSPEC.get('accent'), (255, 200, 40)), 'red': (236, 44, 44), 'green': (52, 208, 98)}
GLOW = {'gold': (255, 200, 60), 'orange': (255, 120, 20), 'green': (60, 220, 110), 'red': (240, 50, 50), 'blue': (70, 150, 255)}
COLUMN = (36, 668)
STROKE = 9

HEAD_W = 0.66

def dewall(rgb, a, face, k):
    fx, fy, fw, fh = [v * k for v in face]; im = np.array(rgb).astype(np.int16); al = np.array(a)
    luma = im.mean(axis=2); skin = float(np.median(luma[int(fy + fh * .45):int(fy + fh * .75), int(fx + fw * .3):int(fx + fw * .7)]))
    zone = np.zeros(al.shape, bool); zone[:int(fy + fh * .95), int(max(0, fx - fw * 1.2)):int(fx + fw * 2.2)] = True
    yy, xx = np.ogrid[:al.shape[0], :al.shape[1]]
    zone &= ((xx - (fx + fw / 2)) / (fw * HEAD_W)) ** 2 + ((yy - (fy + fh * .42)) / (fh * .95)) ** 2 > 1
    wall = zone & (al > 60) & (luma > skin + 14)
    wall = ndimage.binary_opening(wall, iterations=2 * k)
    return round(float(wall.sum() / (fw * fh)), 3)

def cutout(rgb_path, alpha_path, keep=0.68, face=None):
    rgb = Image.open(rgb_path).convert('RGB'); a = Image.open(alpha_path).convert('L').resize(rgb.size, Image.LANCZOS)
    k = max(1, round(rgb.size[1] / 1080))
    wallv = dewall(rgb, a, face, k) if face else None
    m = np.array(a) > 60; lab, n = ndimage.label(m)
    if n > 1:
        keepm = lab == (1 + int(np.argmax(ndimage.sum(m, lab, range(1, n + 1)))))
        a = Image.fromarray((np.array(a) * keepm).astype('uint8'))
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
    rgb = rgb.crop((x0, y0, x1, y1)); a = a.crop((x0, y0, x1, y1))
    rgb = ImageEnhance.Brightness(rgb).enhance(1.25); rgb = ImageEnhance.Contrast(rgb).enhance(1.15); rgb = ImageEnhance.Color(rgb).enhance(1.15)
    a = a.filter(ImageFilter.MinFilter(4 * k + 1)).filter(ImageFilter.GaussianBlur(1.0 * k))
    rgb.putalpha(a)
    return rgb, {'hair_top': int(y0 / k), 'area': int((np.array(a) > 60).sum() / (k * k)), **pose, **({'wall': wallv} if wallv is not None else {})}

def place(canvas, cut, height, cx, glow):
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

def main():
    spec = json.load(open(sys.argv[1])); out = sys.argv[2]
    bg = ImageOps.fit(Image.open(spec['bg']).convert('RGB'), (W, H), Image.LANCZOS)
    bg = ImageEnhance.Color(bg).enhance(1.28).convert('RGBA')
    shade = Image.new('L', (W, H), 0); ImageDraw.Draw(shade).rectangle((-80, -80, COLUMN[1] + 40, H + 80), fill=140)
    shade = shade.filter(ImageFilter.GaussianBlur(90)); bg.alpha_composite(Image.merge('RGBA', [Image.new('L', (W, H), 0)] * 3 + [shade]))
    cut, info = cutout(spec['rgb'], spec['alpha'], face=spec.get('face'))
    place(bg, cut, 700, 1000, GLOW.get(spec.get('glow'), GLOW['gold']))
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

main()
