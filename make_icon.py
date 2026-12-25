#!/usr/bin/env python3
"""Generate Favman Web's macOS app icon (.icns) and matching vector favicon.

Chosen concept 07: white squircle, deep-navy outlined frame, solid system-blue
inner tile. Flat system palette, strict 8pt-style spacing, no glow or gradients.
"""
import math
import os
import shutil
import subprocess
import tempfile
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
BUNDLE = os.path.join(os.path.dirname(HERE), 'FavmanWeb.app')
SS = 2
S = 1024 * SS


def v(x):
    return int(round(x * SS))


def box(x0, y0, x1, y1):
    return (v(x0), v(y0), v(x1), v(y1))


def squircle(cx, cy, r, n=4.6, steps=720):
    cx, cy, r = v(cx), v(cy), v(r)
    pts = []
    for i in range(steps):
        a = i * math.pi * 2 / steps
        ca, sa = math.cos(a), math.sin(a)
        pts.append((cx + r * math.copysign(abs(ca) ** (2 / n), ca),
                    cy + r * math.copysign(abs(sa) ** (2 / n), sa)))
    return pts


def main():
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.polygon(squircle(512, 512, 512), fill='#FFFFFF')
    d.rounded_rectangle(box(200, 200, 824, 824), radius=v(96),
                       outline='#1C3D5A', width=v(44))
    d.rounded_rectangle(box(320, 320, 704, 704), radius=v(72), fill='#007AFF')

    icon = im.resize((1024, 1024), Image.LANCZOS)
    icon_path = os.path.join(HERE, 'app-icon.png')
    icon.save(icon_path)
    print('Icon PNG:', icon_path)

    if shutil.which('iconutil'):
        tmp = tempfile.mkdtemp(prefix='favman-iconset-')
        iconset = os.path.join(tmp, 'AppIcon.iconset')
        os.makedirs(iconset)
        for size in (16, 32, 128, 256, 512):
            for suffix, mult in (('', 1), ('@2x', 2)):
                s = size * mult
                icon.resize((s, s), Image.LANCZOS).save(os.path.join(iconset, f'icon_{size}x{size}{suffix}.png'))
        icns = os.path.join(BUNDLE, 'Contents', 'Resources', 'AppIcon.icns')
        os.makedirs(os.path.dirname(icns), exist_ok=True)
        subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', icns], check=True)
        shutil.rmtree(tmp, ignore_errors=True)
        print('ICNS:', icns)

    svg = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect width="64" height="64" rx="14" fill="#ffffff"/>
<rect x="12.5" y="12.5" width="39" height="39" rx="6" fill="none" stroke="#1c3d5a" stroke-width="2.75"/>
<rect x="20" y="20" width="24" height="24" rx="4.5" fill="#007aff"/>
</svg>'''
    with open(os.path.join(HERE, 'favicon.svg'), 'w', encoding='utf-8') as f:
        f.write(svg)
    print('Favicon SVG updated')


if __name__ == '__main__':
    main()
