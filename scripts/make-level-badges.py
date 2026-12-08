#!/usr/bin/env python3
"""Redraws the number on every level badge (5 to 100), so all twenty have the same number style. Levels 80 to 100
are made from the level 75 shield, recoloured. Run from the bot folder:
python3 scripts/make-level-badges.py  (needs Pillow). The numbers are set in Montserrat ExtraBold (800),
which ships in assets/fonts."""
import colorsys, glob, os, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(HERE, 'assets', 'levels', 'lvl75.png')
OUT = [os.path.join(HERE, 'assets', 'levels'), os.path.join(HERE, 'emoji-pack', 'levels')]
# level: (colours top-left to bottom-right, sparkles)
TIERS = {
    80: (['#FF5900'], 3),
    85: (['#FF003C'], 4),
    90: (['#00FF9D', '#00C2FF'], 4),
    95: (['#FF00A0', '#8A2BFF'], 5),
    100: (['#00F0FF', '#7A5CFF', '#FF3DD4'], 6),
}
SPARKLE_BOX = (11, 9, 24, 22)  # one sparkle in the level 75 badge
EXTRA_SPARKLES = [(108, 14), (112, 96), (6, 62)]  # top-left corners for the 4th, 5th and 6th sparkle
NUMBER_BOX = (33, 42, 93, 84)

def font(size):
    return ImageFont.truetype(os.path.join(HERE, 'assets', 'fonts', 'Montserrat-ExtraBold.ttf'), size)

def rgb(hexa): return tuple(int(hexa[i:i + 2], 16) for i in (1, 3, 5))
def mix(stops, t):
    if len(stops) == 1: return stops[0]
    t = max(0.0, min(1.0, t)) * (len(stops) - 1)
    i = min(int(t), len(stops) - 2)
    f = t - i
    return tuple(stops[i][k] + (stops[i + 1][k] - stops[i][k]) * f for k in range(3))

def blank(base):
    """The level 75 badge with its number painted out."""
    im = base.copy(); px = im.load()
    x0, y0, x1, y1 = NUMBER_BOX
    # The shading runs top to bottom, so each row is filled with the shade between the rows just above and below.
    top = [px[x, y0 - 1] for x in range(x0, x1)]
    bottom = [px[x, y1] for x in range(x0, x1)]
    for y in range(y0, y1):
        f = (y - y0 + 1) / (y1 - y0 + 1)
        for k, x in enumerate(range(x0, x1)):
            px[x, y] = tuple(round(top[k][c] + (bottom[k][c] - top[k][c]) * f) for c in range(3)) + (255,)
    return im

def recolour(im, stops):
    out = im.copy(); px = out.load()
    for y in range(128):
        for x in range(128):
            r, g, b, a = px[x, y]
            if not a: continue
            h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
            if s < 0.12: continue  # outline, white sparkles
            tr, tg, tb = mix(stops, (x + y - 40) / 150)
            th, ts, tv = colorsys.rgb_to_hsv(tr / 255, tg / 255, tb / 255)
            nr, ng, nb = colorsys.hsv_to_rgb(th, min(1, s * ts / 0.62), min(1, v * tv / 0.98))
            px[x, y] = (round(nr * 255), round(ng * 255), round(nb * 255), a)
    return out

def number(im, text):
    scale = 8
    big = Image.new('RGBA', (128 * scale, 128 * scale), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    # The biggest size at which the number, with its outline, still fits inside the shield.
    size = 46
    while size > 20:
        f = font(size * scale)
        box = d.textbbox((0, 0), text, font=f, stroke_width=round(2.2 * scale))
        if box[2] - box[0] <= 66 * scale and box[3] - box[1] <= 44 * scale: break
        size -= 1
    box = d.textbbox((0, 0), text, font=f, stroke_width=round(2.2 * scale))
    x = (128 * scale - (box[2] - box[0])) / 2 - box[0]
    y = 63 * scale - (box[3] - box[1]) / 2 - box[1]
    d.text((x, y), text, font=f, fill=(255, 255, 255, 255), stroke_width=round(2.2 * scale), stroke_fill=(11, 13, 18, 255))
    im.alpha_composite(big.resize((128, 128), Image.LANCZOS))
    return im

def clean(base):
    """A badge with its number painted out."""
    im = base.copy(); px = im.load()
    mask = Image.new('L', (128, 128), 0); mp = mask.load()
    for y in range(30, 94):
        for x in range(28, 100):
            r, g, b, a = px[x, y]
            if a and (max(r, g, b) < 70 or min(r, g, b) > 242): mp[x, y] = 255  # number fill or its outline
    # Only the blobs that reach the middle of the shield are the number; the shield's own outline is left alone.
    cur = Image.new('L', (128, 128), 0); cp = cur.load()
    for y in range(44, 82):
        for x in range(36, 92):
            if mp[x, y]: cp[x, y] = 255
    empty = Image.new('L', (128, 128), 0)
    for _ in range(60):
        grown = Image.composite(mask, empty, cur.filter(ImageFilter.MaxFilter(3)))
        if grown.tobytes() == cur.tobytes(): break
        cur = grown
    cp = cur.filter(ImageFilter.MaxFilter(5)).load()
    for y in range(128):  # the shading runs top to bottom, so each gap is filled from the clean pixels beside it
        x = 0
        while x < 128:
            if not cp[x, y]: x += 1; continue
            s = x
            while x < 128 and cp[x, y]: x += 1
            e = x - 1
            left, right = px[s - 1, y], px[e + 1, y]
            for k in range(s, e + 1):
                f = (k - s + 1) / (e - s + 2)
                px[k, y] = tuple(round(left[c] + (right[c] - left[c]) * f) for c in range(3)) + (255,)
    return im

def renumber(base, text):
    """A badge with its old number painted out and the new-style number drawn in."""
    return number(clean(base), text)

def main():
    def save(im, level):
        for folder in OUT:
            os.makedirs(folder, exist_ok=True)
            im.save(os.path.join(folder, f'lvl{level:02d}.png'), optimize=True)
        print('level', level, 'ok')
    # 5 to 75: each badge keeps its own shield and gets the number redrawn.
    for level in range(5, 80, 5):
        save(renumber(Image.open(os.path.join(HERE, 'assets', 'levels', f'lvl{level:02d}.png')).convert('RGBA'), str(level)), level)
    # 80 to 100: the level 75 shield without its number, recoloured, with extra sparkles.
    base = Image.open(SRC).convert('RGBA')
    sparkle = base.crop(SPARKLE_BOX)
    plain = clean(base)
    for level, (colours, sparkles) in TIERS.items():
        im = recolour(plain, [rgb(c) for c in colours])
        for spot in EXTRA_SPARKLES[:max(0, sparkles - 3)]: im.alpha_composite(sparkle, spot)
        save(number(im, str(level)), level)

if __name__ == '__main__': sys.exit(main())
