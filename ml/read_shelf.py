"""Read the text on book spines in shelf photos: detect spines, then read them with PP-OCRv5.

CLI: python read_shelf.py [photos...]   (default: every photos/*.jpg)
Writes out/models/<stem>.json for each photo (OUT=<folder> to write elsewhere).
"""
import json
import os
import re
import sys
import time
import unicodedata
from difflib import SequenceMatcher
from pathlib import Path

import cv2
import numpy as np

from ocr import find_lines, read_line

HERE = Path(__file__).resolve().parent
PHOTOS = HERE / "photos"
OUT = Path(os.environ.get("OUT", HERE / "out/models"))

from detect import detect

# A standalone 1-3 digit number, or a number after tome / t. / vol / #
PURE_NUM = re.compile(r"\d{1,3}")
VOLUME = re.compile(r"(?:\b(?:tome|t|vol|volume)\.?\s*|#\s*)(\d{1,3})\b", re.I)
# Lines that only say which volume this is (dropped from the title)
VOLUME_ONLY = re.compile(r"(?:tome|t|vol|volume|#)?\.?\s*\d{1,3}", re.I)


MIN_CONF = 0.6
ROMAN = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6, "VII": 7, "VIII": 8, "IX": 9, "X": 10}

# Added around a spine before reading: shares of its thickness and of its length, both sides together.
MARGIN_THICK, MARGIN_LONG = 0.15, 0.02


def straighten(img, quad):
    """Cuts a quad out of the photo, straightened, its long side horizontal."""
    (cx, cy), (w, h), angle = cv2.minAreaRect(np.asarray(quad, np.float32))
    if w < h:
        w, h, angle = h, w, angle + 90
    # Between -45 and 135 degrees: the top of a standing book always ends up on the left.
    angle = (angle + 45) % 180 - 45
    m = cv2.getRotationMatrix2D((cx, cy), angle, 1)
    W, H = max(1, round(w)), max(1, round(h))
    m[:, 2] += (W / 2 - cx, H / 2 - cy)
    return cv2.warpAffine(img, m, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE), angle > 45


def candidates(img, turn, spine_size, flips=(0, 2)):
    """Lines read on the spine turned by `turn` x 90 degrees, with their box on the unturned spine. The widest texts are
    read both ways up; the way that reads best is then used for the others."""
    W, H = spine_size
    boxes = []
    for box in find_lines(img):
        x0, y0, x1, y1 = (int(round(v)) for v in box)
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(img.shape[1], x1), min(img.shape[0], y1)
        w, h = x1 - x0, y1 - y0
        # Much taller than wide: letters lying on their side, read in the other turn. A single digit is up to twice as tall.
        if w >= 4 and h >= 4 and h <= 2.2 * w:
            boxes.append((x0, y0, x1, y1))
    found, score = [], {flip: 0.0 for flip in flips}
    for k, (x0, y0, x1, y1) in enumerate(sorted(boxes, key=lambda b: b[0] - b[2])):
        patch = img[y0:y1, x0:x1]
        # Back to the unturned spine (turn 1 = clockwise).
        box = (x0, y0, x1, y1) if turn == 0 else (y0, H - x1, y1, H - x0)
        settled = k >= 2 and max(score.values()) > 0
        for flip in [max(score, key=score.get)] if settled else flips:
            text, conf = read_line(cv2.rotate(patch, cv2.ROTATE_180) if flip else patch)
            text = text.strip()
            size = sum(ch.isalnum() for ch in text)
            if size and conf >= MIN_CONF:
                score[flip] += conf ** 2 * size
                found.append({"text": text, "conf": conf, "size": size, "h": y1 - y0, "turn": turn + flip, "box": box})
    return found


def covered(a, b):
    """Share of box a that box b covers."""
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    return w * h / ((a[2] - a[0]) * (a[3] - a[1])) if w > 0 and h > 0 else 0.0


def read_spine(photo, quad):
    """Title along the spine, volume and logo often across it: every place is read in the four directions and the
    best reading of each place is kept. Lines in reading order."""
    spine, standing = straighten(photo, quad)
    H, W = spine.shape[:2]
    # Text across a standing book is never upside down: a 6 cannot be a 9.
    found = candidates(spine, 0, (W, H)) + candidates(cv2.rotate(spine, cv2.ROTATE_90_CLOCKWISE), 1, (W, H), (0,) if standing else (0, 2))
    # A long text read with confidence settles which way up the book is; the opposite way is noise.
    weight = {t: sum(l["conf"] ** 2 * l["size"] for l in found if l["turn"] == t) for t in range(4)}
    for low, high in ((0, 2), (1, 3)):
        worse = low if weight[low] < weight[high] else high
        found = [l for l in found if l["turn"] != worse]

    kept = []
    for line in sorted(found, key=lambda l: -l["conf"] ** 2 * l["size"]):
        if all(covered(line["box"], k["box"]) < 0.5 for k in kept):
            kept.append(line)

    def place(l):
        x, y = (l["box"][0] + l["box"][2]) / 2, (l["box"][1] + l["box"][3]) / 2
        # Along the text: rows first, then left to right, seen in the direction the line is read.
        if l["turn"] in (0, 2):
            row, col = (y, l["box"][0]) if l["turn"] == 0 else (H - y, W - l["box"][2])
            return (0, round(row / max(1, l["h"])), col)
        return (1, x if l["turn"] == 1 else W - x, 0)

    main_first = weight[0] + weight[2] >= weight[1] + weight[3]
    return sorted(kept, key=lambda l: (place(l)[0] if main_first else -place(l)[0], *place(l)[1:]))


def halves(quad, share):
    """The quad cut in two along its length, at `share` of its height."""
    (cx, cy), (w, h), a = cv2.minAreaRect(np.asarray(quad, np.float32))
    if w < h:
        w, h, a = h, w, a + 90
    a = np.radians((a + 45) % 180 - 45)
    u, v = np.array([np.cos(a), np.sin(a)]), np.array([-np.sin(a), np.cos(a)])
    o = np.array([cx, cy]) - u * w / 2 - v * h / 2
    return [np.array([o + v * y0, o + u * w + v * y0, o + u * w + v * y1, o + v * y1], np.float32)
            for y0, y1 in ((0, h * share), (h * share, h))]


def plain(text):
    return "".join(c for c in unicodedata.normalize("NFD", text.upper()) if c.isalnum())


def seam(lines):
    """Height between two books read as one spine: the same words (author, series) written twice, one above the other."""
    along = [l for l in lines if l["turn"] in (0, 2) and len(plain(l["text"])) >= 5]
    for i, a in enumerate(along):
        for b in along[i + 1:]:
            A, B = sorted((a["box"], b["box"]), key=lambda box: box[1])
            wide = min(A[2], B[2]) - max(A[0], B[0])
            apart = (B[1] + B[3]) / 2 - (A[1] + A[3]) / 2
            if (wide > 0.5 * min(A[2] - A[0], B[2] - B[0]) and apart > 0.7 * min(a["h"], b["h"])
                    and SequenceMatcher(None, plain(a["text"]), plain(b["text"])).ratio() >= 0.8):
                return (A[3] + B[1]) / 2
    return None


def with_margin(quad):
    """The spine with a little of what surrounds it: a box slightly too tight would cut the letters."""
    (cx, cy), (w, h), angle = cv2.minAreaRect(np.asarray(quad, np.float32))
    thick, long = (1 + MARGIN_THICK, 1 + MARGIN_LONG)
    return cv2.boxPoints(((cx, cy), (w * thick, h * long) if w < h else (w * long, h * thick), angle))


def read_books(photo, quad, depth=0):
    """(quad, lines) of each book of a spine: two thin volumes can be found as one."""
    lines = read_spine(photo, quad)
    y = seam(lines) if depth < 2 else None
    height = min(cv2.minAreaRect(np.asarray(quad, np.float32))[1])
    if y is None or not 0.2 * height < y < 0.8 * height:
        return [(quad, lines)]
    return [book for half in halves(quad, y / height) for book in read_books(photo, half, depth + 1)]


def spine_result(lines):
    texts = [l["text"] for l in lines]
    title = " ".join(t for t in texts if not VOLUME_ONLY.fullmatch(t))
    # The surest kind of number wins, then the biggest: "vol. 3", a number alone, a number after a title, a roman numeral.
    numbers = []
    for l in lines:
        text = l["text"].strip(" .,:;-")
        if m := VOLUME.search(text):
            numbers.append((3, l["h"], int(m.group(1))))
        elif PURE_NUM.fullmatch(text):
            numbers.append((2, l["h"], int(text)))
        elif m := re.fullmatch(r"(?:vol\.?|tome)\s*([IVX]+)", text, re.I):
            numbers.append((3, l["h"], ROMAN.get(m.group(1).upper(), 0)))
        elif m := re.fullmatch(r".*[^\W\d]{3,}\s*(\d{1,2})", text):
            numbers.append((1, l["h"], int(m.group(1))))
        elif text in ROMAN:
            numbers.append((0, l["h"], ROMAN[text]))
    numbers = [n for n in numbers if n[2] > 0]
    return title, max(numbers)[2] if numbers else None


def read_photo(path):
    img = cv2.imread(str(path))
    t0 = time.perf_counter()
    spines = []
    for s in detect(img):
        quad = np.asarray(s["quad"], np.float32).reshape(4, 2)
        for book, lines in read_books(img, with_margin(quad)):
            title, volume = spine_result(lines)
            spines.append({"title": title, "volume": volume,
                           "lines": [l["text"] for l in lines],
                           "quad": np.asarray(book).tolist()})
    ms = int(round((time.perf_counter() - t0) * 1000))
    return {"photo": path.name, "ms": ms, "spines": spines}


def main(args):
    paths = [Path(a) for a in args] or sorted(PHOTOS.glob("*.jpg"))
    paths = [p if p.exists() else PHOTOS / p.name for p in paths]
    OUT.mkdir(parents=True, exist_ok=True)
    for p in paths:
        result = read_photo(p)
        (OUT / f"{p.stem}.json").write_text(json.dumps(result, ensure_ascii=False, indent=1),
                                            encoding="utf-8")
        print(f"{p.name}: {len(result['spines'])} spines, {result['ms']} ms")


if __name__ == "__main__":
    main(sys.argv[1:])
