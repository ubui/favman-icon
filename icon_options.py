#!/usr/bin/env python3
"""Render 10 restrained, hand-crafted icon options for Favman Web."""
import math
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'icon-options')
os.makedirs(OUT, exist_ok=True)
N = 1024

DARK = '#1C1C1E'
DARK2 = '#3A3A3C'
GRAY = '#8E8E93'
LIGHT = '#F2F2F7'
WHITE = '#FFFFFF'
ORANGE = '#FF5E3A'
CREAM = '#F5F3EE'


def squircle(d, r, fill, n=4.6):
    cx = cy = N / 2
    pts = []
    for i in range(720):
        a = i * math.pi * 2 / 720
        ca, sa = math.cos(a), math.sin(a)
        pts.append((cx + r * math.copysign(abs(ca) ** (2 / n), ca),
                    cy + r * math.copysign(abs(sa) ** (2 / n), sa)))
    d.polygon(pts, fill=fill)


def rr(d, box, radius, fill, outline=None, width=1):
    d.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def base(bg):
    im = Image.new('RGBA', (N, N), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    squircle(d, N / 2, bg)
    return im, d


def letter_f(d, x, y, w, h, color, bar=None):
    """Geometric bold F (no font dependency)."""
    t = w * 0.24
    rr(d, (x, y, x + t, y + h), t * 0.3, color)
    rr(d, (x, y, x + w, y + t), t * 0.3, color)
    rr(d, (x, y + h * 0.42, x + w * 0.78, y + h * 0.42 + t), t * 0.3, color)


def opt01():
    """2x2 icon grid, one tile swapped to orange."""
    im, d = base(DARK)
    s, gap = 250, 40
    x0 = (N - 2 * s - gap) // 2
    y0 = (N - 2 * s - gap) // 2
    colors = [DARK2, ORANGE, DARK2, DARK2]
    for i in range(4):
        r, c = divmod(i, 2)
        rr(d, (x0 + c * (s + gap), y0 + r * (s + gap),
               x0 + c * (s + gap) + s, y0 + r * (s + gap) + s), 56, colors[i])
    return im


def opt02():
    """Orange square, white geometric F."""
    im, d = base(ORANGE)
    letter_f(d, 350, 270, 324, 484, WHITE)
    return im


def opt03():
    """Light card, charcoal tile, orange corner dot."""
    im, d = base(LIGHT)
    rr(d, (220, 220, 804, 804), 120, DARK)
    rr(d, (300, 300, 540, 540), 60, WHITE)
    rr(d, (610, 330, 724, 444), 32, ORANGE)
    rr(d, (300, 600, 724, 660), 30, DARK2)
    rr(d, (300, 700, 600, 760), 30, DARK2)
    return im


def opt04():
    """Charcoal base, orange bookmark silhouette."""
    im, d = base(DARK)
    d.polygon([(312, 220), (712, 220), (712, 804), (512, 650), (312, 804)], fill=ORANGE)
    return im


def opt05():
    """Offset stacked tiles, orange icon inside front tile."""
    im, d = base(DARK)
    rr(d, (300, 190, 830, 720), 110, DARK2)
    rr(d, (190, 300, 720, 830), 110, WHITE)
    rr(d, (270, 380, 455, 565), 48, ORANGE)
    rr(d, (505, 415, 645, 465), 25, DARK)
    rr(d, (505, 500, 600, 550), 25, GRAY)
    return im


def opt06():
    """Charcoal base, bold white F with orange square footer."""
    im, d = base(DARK)
    letter_f(d, 330, 260, 364, 504, WHITE)
    rr(d, (330, 770, 470, 860), 30, ORANGE)
    return im


def opt07():
    """Cream base, 2x2 favourites grid."""
    im, d = base(CREAM)
    s, gap = 270, 44
    x0 = (N - 2 * s - gap) // 2
    y0 = (N - 2 * s - gap) // 2
    colors = [DARK, ORANGE, GRAY, DARK]
    for i in range(4):
        r, c = divmod(i, 2)
        rr(d, (x0 + c * (s + gap), y0 + r * (s + gap),
               x0 + c * (s + gap) + s, y0 + r * (s + gap) + s), 62, colors[i])
    return im


def opt08():
    """White rounded tile outline with orange diagonal edit bar."""
    im, d = base(DARK)
    rr(d, (225, 225, 760, 760), 110, WHITE)
    rr(d, (320, 320, 560, 560), 56, DARK)
    # orange pencil-like bar at bottom-right
    d.line((560, 720, 790, 490), fill=ORANGE, width=78)
    d.ellipse((520, 680, 600, 760), fill=ORANGE)
    return im


def opt09():
    """Charcoal base, white tile with a single orange dot."""
    im, d = base(DARK)
    rr(d, (210, 210, 814, 814), 130, WHITE)
    d.ellipse((382, 382, 642, 642), fill=ORANGE)
    return im


def opt10():
    """Diagonal split charcoal / orange, white tile in middle."""
    im, d = base(DARK)
    d.polygon([(0, 0), (N, 0), (N, 420), (0, 780)], fill=ORANGE)
    # clip to squircle
    mask = Image.new('L', (N, N), 0)
    squircle(ImageDraw.Draw(mask), N / 2, 255)
    im.putalpha(mask)
    d = ImageDraw.Draw(im)
    rr(d, (330, 330, 694, 694), 84, WHITE)
    return im


options = [opt01, opt02, opt03, opt04, opt05, opt06, opt07, opt08, opt09, opt10]

if __name__ == '__main__':
    thumbs = []
    for i, fn in enumerate(options, 1):
        im = fn()
        im.save(os.path.join(OUT, f'{i:02d}.png'))
        thumbs.append(im.resize((240, 240), Image.LANCZOS))
    # 5 x 2 contact sheet with numbers
    sheet = Image.new('RGB', (5 * 280 + 40, 2 * 300 + 40), (235, 235, 238))
    d = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 22)
    except Exception:
        font = ImageFont.load_default()
    for i, th in enumerate(thumbs):
        r, c = divmod(i, 5)
        x = 40 + c * 280
        y = 40 + r * 300
        sheet.paste(th, (x, y), th)
        d.text((x + 6, y + 248), f'{i + 1:02d}', fill=(60, 60, 64), font=font)
    sheet.save(os.path.join(OUT, 'preview.png'))
    print('Generated 10 options + preview.png in', OUT)
