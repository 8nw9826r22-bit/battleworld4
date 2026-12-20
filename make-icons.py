# Procedurally generates the app icons (run once; output committed in /icons). Requires Pillow.
from PIL import Image, ImageDraw
import math, os
def icon(size, maskable=False):
    S = size * 4
    im = Image.new('RGBA', (S, S), (255, 255, 255, 255))
    d = ImageDraw.Draw(im)
    pad = S * (0.18 if maskable else 0.06)
    # split background
    d.rounded_rectangle([pad, pad, S - pad, S - pad], radius=S * 0.16, fill=(255, 255, 255, 255), outline=(28, 29, 34, 255), width=int(S * 0.035))
    d.rectangle([pad + S*0.02, pad + S*0.02, S/2, S - pad - S*0.02], fill=(220, 232, 253, 255))
    d.rectangle([S/2, pad + S*0.02, S - pad - S*0.02, S - pad - S*0.02], fill=(253, 224, 221, 255))
    # dashed centre line
    y = pad
    while y < S - pad:
        d.line([S/2, y, S/2, min(y + S*0.04, S - pad)], fill=(201, 205, 214, 255), width=int(S*0.012)); y += S*0.07
    # flag
    cx, cy = S*0.5, S*0.52
    d.line([cx - S*0.08, cy + S*0.22, cx - S*0.08, cy - S*0.22], fill=(28, 29, 34, 255), width=int(S*0.035))
    pts = []
    for k in range(9):
        x = cx - S*0.08 + S*0.3*k/8; pts.append((x, cy - S*0.22 + math.sin(k*0.8)*S*0.02*k/8))
    for k in range(8, -1, -1):
        x = cx - S*0.08 + S*0.3*k/8; pts.append((x, cy - S*0.03 + math.sin(k*0.8)*S*0.02*k/8))
    d.polygon(pts, fill=(226, 70, 59, 255), outline=(28, 29, 34, 255))
    d.ellipse([cx - S*0.2, cy + S*0.18, cx + S*0.04, cy + S*0.26], fill=(47, 111, 228, 255), outline=(28, 29, 34, 255), width=int(S*0.015))
    return im.resize((size, size), Image.LANCZOS)
icon(192).save('icon-192.png')
icon(512).save('icon-512.png')
icon(512, True).save('icon-maskable-512.png')
print('icons written')
