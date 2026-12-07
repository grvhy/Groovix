#!/usr/bin/env python3
"""Draws the level 80-100 badges from the level 75 badge, so the shield, outline, shading and number style are the
same as levels 5-75. Run from the bot folder: python3 scripts/make-level-badges.py  (needs Pillow and Noto Sans)."""
import colorsys, glob, os, sys
from PIL import Image, ImageDraw, ImageFont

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
    for pattern in ['/usr/share/fonts/**/NotoSans-Medium.ttf', '/usr/share/fonts/**/NotoSans-SemiBold.ttf', '/usr/share/fonts/**/NotoSans-Regular.ttf', '/nix/store/*/share/fonts/**/NotoSans-Regular.ttf']:
        found = glob.glob(pattern, recursive=True)
        if found: return ImageFont.truetype(found[0], size)
    return ImageFont.truetype(os.path.join(HERE, 'assets', 'fonts', 'DejaVuSans.ttf'), size)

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
    f = font((46 if len(text) < 3 else 37) * scale)
    box = d.textbbox((0, 0), text, font=f, stroke_width=round(2.2 * scale))
    x = (128 * scale - (box[2] - box[0])) / 2 - box[0]
    y = 63 * scale - (box[3] - box[1]) / 2 - box[1]
    d.text((x, y), text, font=f, fill=(255, 255, 255, 255), stroke_width=round(2.2 * scale), stroke_fill=(11, 13, 18, 255))
    im.alpha_composite(big.resize((128, 128), Image.LANCZOS))
    return im

def main():
    base = Image.open(SRC).convert('RGBA')
    sparkle = base.crop(SPARKLE_BOX)
    plain = blank(base)
    for level, (colours, sparkles) in TIERS.items():
        im = recolour(plain, [rgb(c) for c in colours])
        for spot in EXTRA_SPARKLES[:max(0, sparkles - 3)]: im.alpha_composite(sparkle, spot)
        number(im, str(level))
        for folder in OUT:
            os.makedirs(folder, exist_ok=True)
            im.save(os.path.join(folder, f'lvl{level}.png'), optimize=True)
        print('level', level, 'ok')

if __name__ == '__main__': sys.exit(main())
