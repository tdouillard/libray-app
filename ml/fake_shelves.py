"""Drawn shelves for the detector: rows of thin, look-alike books (comics, series), which the photos of the dataset lack."""
import random
import subprocess

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

WORDS = ("les voyages de la nuit rouge tome jeremiah hermann dupuis dargaud casterman glénat folio pocket gallimard une histoire du "
         "monde sans fin le secret des ombres aventures tintin hergé l'homme bleu sur terre volume integrale manga naruto one piece "
         "silence forêt désert lion proie dernier atlas grand jeu petite reine roman policier actes sud rivages noir points seuil").split()
_fonts = None


def fonts():
    global _fonts
    if _fonts is None:
        listed = subprocess.run(["fc-list", ":lang=fr", "file"], capture_output=True, text=True).stdout.splitlines()
        files = sorted({l.split(":")[0].strip() for l in listed})
        _fonts = [f for f in files if f.lower().endswith((".ttf", ".otf"))
                  and not any(w in f.lower() for w in ("emoji", "symbol", "math", "dingbat", "icon", "braille"))]
    return _fonts


def colour(rng):
    kind = rng.random()
    if kind < 0.35:
        v = rng.randint(195, 250)
        return tuple(int(np.clip(v + rng.randint(-10, 8), 0, 255)) for _ in range(3))
    if kind < 0.55:
        v = rng.randint(12, 60)
        return tuple(v + rng.randint(-10, 10) for _ in range(3))
    return tuple(rng.randint(20, 240) for _ in range(3))


def spine(rng, w, h, style):
    """One book lying flat, w x h pixels, title along it."""
    back, ink, font, places, band = style
    img = Image.new("RGB", (w, h), back)
    draw = ImageDraw.Draw(img)
    if band:
        x0 = int(band[0] * w)
        draw.rectangle([x0, 0, x0 + int(band[1] * w), h], fill=band[2])
    for x, share, words, caps in places:
        text = " ".join(rng.choice(WORDS) for _ in range(words))
        size = max(6, int(h * share))
        draw.text((int(x * w), (h - size * 1.2) / 2), text.upper() if caps else text.title(), fill=ink, font=ImageFont.truetype(font, size))
    if rng.random() < 0.5:
        size = max(6, int(h * rng.uniform(0.4, 0.7)))
        draw.text((int(rng.choice([0.03, 0.94]) * w), (h - size * 1.2) / 2), str(rng.randint(1, 60)), fill=ink, font=ImageFont.truetype(font, size))
    a = np.asarray(img, np.float32)
    # Rounded back: a little darker towards the edges.
    y = np.abs(np.linspace(-1, 1, h, dtype=np.float32))
    return a * (1 - rng.uniform(0, 0.3) * y ** rng.uniform(2, 8))[:, None, None]


def style(rng):
    back = colour(rng)
    light = sum(back) > 380
    ink = tuple(rng.randint(0, 90) if light else rng.randint(170, 255) for _ in range(3))
    if rng.random() < 0.2:
        ink = tuple(rng.randint(0, 255) for _ in range(3))
    places = [(rng.uniform(0.05, 0.12), rng.uniform(0.3, 0.65), 1, True)] if rng.random() < 0.8 else []
    places.append((rng.uniform(0.25, 0.45), rng.uniform(0.3, 0.7), rng.randint(1, 5), rng.random() < 0.6))
    if rng.random() < 0.6:
        places.append((rng.uniform(0.75, 0.85), rng.uniform(0.25, 0.5), 1, True))
    band = (rng.choice([0, 0.02, 0.8]), rng.uniform(0.05, 0.3), colour(rng)) if rng.random() < 0.35 else None
    return back, ink, rng.choice(fonts()), places, band


def shelf(rng):
    """BGR picture and the four corners of every book on it. The books lie flat, one above the other."""
    length = rng.randint(650, 1000)
    margin = rng.randint(20, 160)
    n = rng.randint(6, 26)
    base = rng.uniform(16, 60)
    rows, y = [], margin
    current = style(rng)
    left = 0
    while left < n:
        run = rng.randint(3, 14) if rng.random() < 0.6 else 1  # a series: same look, new titles
        current = style(rng)
        same_length = int(length * rng.uniform(0.6, 1))
        for _ in range(run):
            h = int(np.clip(base * rng.uniform(0.7, 1.4) if run == 1 else base * rng.uniform(0.92, 1.08), 12, 110))
            w = same_length if run > 1 else int(length * rng.uniform(0.55, 1))
            rows.append((y, w, h, current, rng.randint(0, 8)))
            y += h + (rng.randint(0, 2) if rng.random() < 0.85 else rng.randint(3, 12))
            left += 1
    H, W = y + margin, length + 2 * margin
    wall = np.array(colour(rng), np.float32)
    img = np.empty((H, W, 3), np.float32)
    img[:] = wall
    img[margin - 6:y + 4, margin - 10:margin + length + 30] *= rng.uniform(0.15, 0.7)  # shade behind the books
    img += cv2.resize(np.random.default_rng(rng.getrandbits(32)).normal(0, 12, (H // 24 + 1, W // 24 + 1, 3)).astype(np.float32), (W, H))
    quads = []
    seam = rng.uniform(0.35, 0.95)
    for y0, w, h, look, shift in rows:
        x0 = margin + shift
        img[y0:y0 + h, x0:x0 + w] = spine(rng, w, h, look)[:, :min(w, W - x0)]
        img[y0 + h - 1:y0 + h + 1, x0:x0 + w] *= seam
        quads.append(np.array([[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]], float))
    return np.clip(img, 0, 255).astype(np.uint8)[:, :, ::-1].copy(), quads
