#!/usr/bin/env python3
"""Second batch of 10 restrained, hand-crafted icon concepts (no gradients/glow)."""
import math
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'icon-options')
os.makedirs(OUT, exist_ok=True)
S = 2048  # draw at 2x, downsample to 1024


def v(x):
    return int(round(x * 2))


def box(x0, y0, x1, y1):
    return (v(x0), v(y0), v(x1), v(y1))


DARK = '#1C1C1E'
DARK2 = '#3A3A3C'
GRAY = '#8E8E93'
LIGHT = '#F2F2F7'
WHITE = '#FFFFFF'
ORANGE = '#FF5E3A'
CREAM = '#F5F3EE'
NAVY = '#1B365D'
PALE = '#E8EEF5'
BLUEGRAY = '#9FB3C8'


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


def rr(d, b, radius, fill, outline=None, width=1):
    d.rounded_rectangle(b, radius=v(radius), fill=fill, outline=outline, width=v(width))


def base(bg):
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    squircle(ImageDraw.Draw(im), 512, bg)
    return im, ImageDraw.Draw(im)


def opt01():
    """Simplified Safari compass: ring + orange needle."""
    im, d = base(NAVY)
    c, r = S / 2, v(250)
    d.ellipse((c - r, c - r, c + r, c + r), outline=WHITE, width=v(48))
    # compass needle (two triangles)
    d.polygon([(c, c - v(190)), (c + v(78), c + v(40)), (c - v(78), c + v(40))], fill=ORANGE)
    d.polygon([(c, c + v(190)), (c + v(78), c - v(40)), (c - v(78), c - v(40))], fill=WHITE)
    d.ellipse((c - v(34), c - v(34), c + v(34), c + v(34)), fill=NAVY)
    return im


def opt02():
    """Minimal browser window with orange content tile."""
    im, d = base(LIGHT)
    rr(d, box(160, 230, 864, 794), 56, DARK)
    rr(d, box(160, 230, 864, 340), 56, DARK2)
    d.rectangle(box(160, 300, 864, 340), fill=DARK2)
    for i, col in enumerate([ORANGE, GRAY, GRAY]):
        x = 215 + i * 48
        d.ellipse(box(x, 265, x + 22, 287), fill=col)
    rr(d, box(230, 395, 420, 585), 36, ORANGE)
    rr(d, box(470, 410, 790, 460), 22, WHITE)
    rr(d, box(470, 500, 680, 550), 22, GRAY)
    return im


def opt03():
    """House / home page with orange door."""
    im, d = base(CREAM)
    d.polygon([(v(180), v(460)), (v(512), v(210)), (v(844), v(460))], fill=DARK)
    rr(d, box(230, 440, 794, 820), 30, DARK)
    rr(d, box(430, 580, 594, 820), 40, ORANGE)
    return im


def opt04():
    """Three offset colour tiles."""
    im, d = base(WHITE)
    rr(d, box(190, 270, 610, 690), 84, DARK)
    rr(d, box(414, 334, 834, 754), 84, ORANGE)
    rr(d, box(300, 470, 720, 890), 84, BLUEGRAY)
    return im


def opt05():
    """Tilted sticker placed on an orange base."""
    im, d = base(ORANGE)
    card = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    cd = ImageDraw.Draw(card)
    rr(cd, box(230, 230, 794, 794), 110, WHITE)
    rr(cd, box(310, 310, 520, 520), 48, DARK)
    card = card.rotate(9, resample=Image.BICUBIC, center=(S / 2, S / 2))
    im.alpha_composite(card)
    return im


def opt06():
    """Push-pin holding a white card (favourites pinned to Start Page)."""
    im, d = base(DARK)
    rr(d, box(210, 330, 814, 834), 90, WHITE)
    rr(d, box(300, 430, 500, 630), 48, LIGHT)
    rr(d, box(550, 460, 740, 510), 22, GRAY)
    rr(d, box(550, 545, 680, 595), 22, GRAY)
    # pin
    d.ellipse(box(426, 170, 598, 342), fill=ORANGE)
    d.polygon([(v(512), v(500)), (v(446), v(290)), (v(578), v(290))], fill=ORANGE)
    return im


def opt07():
    """Browser tabs, active one in orange."""
    im, d = base(PALE)
    rr(d, box(150, 300, 620, 740), 52, DARK2)
    rr(d, box(404, 240, 874, 740), 52, ORANGE)
    rr(d, box(470, 360, 808, 580), 32, WHITE)
    return im


def opt08():
    """Fanned stack of icon cards."""
    im, d = base(DARK)
    back = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    bd = ImageDraw.Draw(back)
    rr(bd, box(260, 250, 764, 754), 90, DARK2)
    back = back.rotate(-10, resample=Image.BICUBIC, center=(S / 2, S / 2))
    im.alpha_composite(back)
    front = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    fd = ImageDraw.Draw(front)
    rr(fd, box(260, 270, 764, 774), 90, WHITE)
    rr(fd, box(330, 340, 514, 524), 44, ORANGE)
    front = front.rotate(6, resample=Image.BICUBIC, center=(S / 2, S / 2))
    im.alpha_composite(front)
    return im


def opt09():
    """Rounded frame with an orange plus (add / replace icon)."""
    im, d = base(WHITE)
    rr(d, box(230, 230, 794, 794), 100, DARK)
    rr(d, box(330, 330, 694, 694), 60, WHITE)
    d.line((v(512), v(400), v(512), v(624)), fill=DARK, width=v(46))
    d.line((v(400), v(512), v(624), v(512)), fill=DARK, width=v(46))
    d.ellipse(box(660, 660, 850, 850), fill=ORANGE)
    d.line((v(755), v(710), v(755), v(800)), fill=WHITE, width=v(30))
    d.line((v(710), v(755), v(800), v(755)), fill=WHITE, width=v(30))
    return im


def opt10():
    """Folder with orange tab (bookmarks folder)."""
    im, d = base(DARK)
    rr(d, box(160, 300, 864, 780), 60, WHITE)
    d.polygon([(v(160), v(360)), (v(160), v(300 + 60)), (v(160), v(300)),
               (v(440), v(300)), (v(500), v(230)), (v(640), v(230)),
               (v(700), v(300)), (v(864), v(300)), (v(864), v(360)), (v(160), v(360))], fill=WHITE)
    rr(d, box(160, 300, 864, 390), 40, WHITE)
    rr(d, box(200, 230, 480, 350), 40, ORANGE)
    return im


options = [opt01, opt02, opt03, opt04, opt05, opt06, opt07, opt08, opt09, opt10]
LABELS = [
    '01 指南针', '02 浏览器窗口', '03 小房子', '04 三色错位', '05 倾斜贴纸',
    '06 图钉卡片', '07 标签页', '08 扇形堆叠', '09 画框加号', '10 收藏夹'
]

if __name__ == '__main__':
    thumbs = []
    for i, fn in enumerate(options, 1):
        im = fn().resize((1024, 1024), Image.LANCZOS)
        im.save(os.path.join(OUT, f'b2-{i:02d}.png'))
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
    sheet.save(os.path.join(OUT, 'preview2.png'))
    print('Generated batch 2 in', OUT)
