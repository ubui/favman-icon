#!/usr/bin/env python3
"""Third batch: system-palette, flat, grid-based macOS icon concepts."""
import math
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'icon-options')
os.makedirs(OUT, exist_ok=True)
S = 2048


def v(x):
    return int(round(x * 2))


def box(x0, y0, x1, y1):
    return (v(x0), v(y0), v(x1), v(y1))


BLACK = '#000000'
DARK = '#1C1C1E'
DARK2 = '#3A3A3C'
GRAPHITE = '#2C2C2E'
SILVER = '#F2F2F7'
WHITE = '#FFFFFF'
BLUE = '#007AFF'
SKY = '#0A84FF'
INDIGO = '#5856D6'
NAVY = '#1C3D5A'
SLATE = '#64748B'
MIST = '#4A6FA5'
PALE_BLUE = '#DCEBFF'


def squircle(d, r, fill, n=4.6):
    cx = cy = S / 2
    r = v(r)
    pts = []
    for i in range(720):
        a = i * math.pi * 2 / 720
        ca, sa = math.cos(a), math.sin(a)
        pts.append((cx + r * math.copysign(abs(ca) ** (2 / n), ca),
                    cy + r * math.copysign(abs(sa) ** (2 / n), sa)))
    d.polygon(pts, fill=fill)


def rr(d, b, radius, fill=None, outline=None, width=1):
    d.rounded_rectangle(b, radius=v(radius), fill=fill, outline=outline, width=v(width))


def base(bg):
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    squircle(ImageDraw.Draw(im), 512, bg)
    return im, ImageDraw.Draw(im)


def letter_f(d, x, y, w, h, color, t=None):
    t = t or w * 0.23
    rr(d, (v(x), v(y), v(x + t), v(y + h)), t * 0.28, color)
    rr(d, (v(x), v(y), v(x + w), v(y + t)), t * 0.28, color)
    rr(d, (v(x), v(y + h * 0.42), v(x + w * 0.78), v(y + h * 0.42 + t)), t * 0.28, color)


def opt01():
    """Apple system blue, white geometric F."""
    im, d = base(BLUE)
    letter_f(d, 352, 268, 320, 488, WHITE)
    return im


def opt02():
    """Silver base, blue browser window (Apple / Notion cleanliness)."""
    im, d = base(SILVER)
    rr(d, box(170, 230, 854, 794), 56, BLUE)
    rr(d, box(170, 230, 854, 336), 56, '#0062CC')
    d.rectangle(box(170, 296, 854, 336), fill='#0062CC')
    for i in range(3):
        x = 224 + i * 44
        d.ellipse(box(x, 262, x + 20, 282), fill=WHITE)
    rr(d, box(240, 400, 430, 590), 36, WHITE)
    rr(d, box(480, 418, 780, 468), 22, PALE_BLUE)
    rr(d, box(480, 508, 660, 558), 22, PALE_BLUE)
    return im


def opt03():
    """Graphite base, white hairline grid with one blue filled tile (Linear feel)."""
    im, d = base(DARK)
    s, gap = 248, 36
    x0, y0 = (1024 - 2 * s - gap) // 2, (1024 - 2 * s - gap) // 2
    stroke = 26
    for i in range(4):
        r, c = divmod(i, 2)
        b = box(x0 + c * (s + gap), y0 + r * (s + gap),
                x0 + c * (s + gap) + s, y0 + r * (s + gap) + s)
        if i == 1:
            rr(d, b, 52, SKY)
        else:
            rr(d, b, 52, None, WHITE, stroke)
    return im


def opt04():
    """Silver base, clean blue bookmark."""
    im, d = base(SILVER)
    d.polygon([(v(312), v(220)), (v(712), v(220)), (v(712), v(804)),
               (v(512), v(650)), (v(312), v(804))], fill=BLUE)
    return im


def opt05():
    """Deep navy, white compass ring + blue needle (Safari lineage, no gimmicks)."""
    im, d = base(NAVY)
    c, r = S / 2, v(252)
    d.ellipse((c - r, c - r, c + r, c + r), outline=WHITE, width=v(44))
    d.polygon([(c, c - v(186)), (c + v(72), c + v(36)), (c - v(72), c + v(36))], fill=SKY)
    d.polygon([(c, c + v(186)), (c + v(72), c - v(36)), (c - v(72), c - v(36))], fill=WHITE)
    d.ellipse((c - v(30), c - v(30), c + v(30), c + v(30)), fill=NAVY)
    return im


def opt06():
    """Pure black + pure white F (Vercel-level monochrome)."""
    im, d = base(BLACK)
    letter_f(d, 340, 260, 344, 504, WHITE)
    return im


def opt07():
    """White base, navy outline frame + blue tile (Figma/Notion geometry)."""
    im, d = base(WHITE)
    rr(d, box(200, 200, 824, 824), 96, None, NAVY, 44)
    rr(d, box(320, 320, 704, 704), 72, BLUE)
    return im


def opt08():
    """Muted slate-blue base, stacked white cards."""
    im, d = base(MIST)
    rr(d, box(280, 190, 820, 730), 92, '#D9E4F0')
    rr(d, box(204, 294, 744, 834), 92, WHITE)
    rr(d, box(290, 380, 480, 570), 44, MIST)
    rr(d, box(530, 408, 660, 456), 22, SLATE)
    rr(d, box(530, 492, 620, 540), 22, '#A8B7C9')
    return im


def opt09():
    """Silver base, indigo flat F (Stripe-like single-hue flat)."""
    im, d = base(SILVER)
    letter_f(d, 352, 268, 320, 488, INDIGO)
    return im


def opt10():
    """Graphite base, white hairline window outline + blue icon tile."""
    im, d = base(DARK)
    rr(d, box(180, 230, 844, 794), 56, None, WHITE, 28)
    d.line((v(180), v(338), v(844), v(338)), fill=WHITE, width=v(28))
    for i in range(3):
        x = 234 + i * 44
        d.ellipse(box(x, 268, x + 20, 288), fill=WHITE)
    rr(d, box(252, 404, 452, 604), 42, SKY)
    rr(d, box(500, 428, 760, 476), 22, WHITE)
    rr(d, box(500, 524, 660, 572), 22, DARK2)
    return im


options = [opt01, opt02, opt03, opt04, opt05, opt06, opt07, opt08, opt09, opt10]
LABELS = [
    '01 系统蓝 F', '02 蓝窗口', '03 线框四格', '04 蓝书签', '05 深蓝罗盘',
    '06 纯黑单色', '07 描边方框', '08 雾蓝叠卡', '09 靛蓝 F', '10 线框窗口'
]

if __name__ == '__main__':
    thumbs = []
    for i, fn in enumerate(options, 1):
        im = fn().resize((1024, 1024), Image.LANCZOS)
        im.save(os.path.join(OUT, f'b3-{i:02d}.png'))
        thumbs.append(im.resize((240, 240), Image.LANCZOS))
    sheet = Image.new('RGB', (5 * 280 + 40, 2 * 300 + 40), (235, 235, 238))
    d = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype('/System/Library/Fonts/Hiragino Sans GB.ttc', 18)
    except Exception:
        font = ImageFont.load_default()
    for i, th in enumerate(thumbs):
        r, c = divmod(i, 5)
        x, y = 40 + c * 280, 40 + r * 300
        sheet.paste(th, (x, y), th)
        d.text((x + 4, y + 248), LABELS[i], fill=(60, 60, 64), font=font)
    sheet.save(os.path.join(OUT, 'preview3.png'))
    print('Generated batch 3 in', OUT)
