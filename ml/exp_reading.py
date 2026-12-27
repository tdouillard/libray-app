"""Experiments on ml/read_shelf.py (not part of the repo). With every option off it must give the reference's reading.

Options (cfg dict):
  split        two rows in one box: cut at a valley of the ink profile, keep the cut when conf*letters is higher
  second       second look on badly read spines: enhanced spine, bigger detector input, lower threshold
  conf5        lines of 5+ letters accepted from 0.5
  pad          box padded by this share of its height before recognition
  short/thr    detector short side and threshold (first pass)
  enh          enhancement of the second look: '+'-joined of clahe, stretch, sharp
  second_short, second_thr, second_enh   the second look's settings
  log          list to which every read is appended (diagnosis only)
"""
import sys
import time

import cv2
import numpy as np

import ocr  # noqa: E402
from read_shelf import covered, halves, seam, straighten  # noqa: E402

MIN_CONF = 0.6
MIN_PART = 0.25
SECOND = [0]  # spines that got the second look (per process)
SPLIT_TRIED, SPLIT_KEPT = [0], [0]  # boxes with a valley, and the cuts kept (per process)

DEFAULT = dict(split=False, second=False, conf5=False, pad=0.0, short=160, thr=0.3, enh="",
               second_short=224, second_thr=0.2, second_enh="clahe+sharp", log=None)


def find_lines(img, short, thr):
    """ocr.find_lines with the short side and the threshold as arguments."""
    if ocr._det is None:
        ocr._det = ocr._session(ocr.DET_PATH)
    det = ocr._det
    h0, w0 = img.shape[:2]
    scale = min(short / min(h0, w0), ocr.MAX_SIDE / max(h0, w0))
    H = max(32, int(round(h0 * scale / 32)) * 32)
    W = max(32, int(round(w0 * scale / 32)) * 32)
    sx, sy = W / w0, H / h0
    x = cv2.resize(img, (W, H)).astype(np.float32) / 255.0
    x = ((x - ocr.MEAN) / ocr.STD).transpose(2, 0, 1)[None].astype(np.float32)
    prob = det.run(None, {det.get_inputs()[0].name: x})[0][0, 0]
    mask = (prob > thr).astype(np.uint8) * 255
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    boxes = []
    for k in range(1, count):
        x0, y0, w, h = stats[k, :4]
        if min(w, h) < 3:
            continue
        if prob[y0:y0 + h, x0:x0 + w][labels[y0:y0 + h, x0:x0 + w] == k].mean() < 0.6:
            continue
        d = w * h * 1.5 / (2 * (w + h))
        boxes.append(((x0 - d) / sx, (y0 - d) / sy, (x0 + w + d) / sx, (y0 + h + d) / sy))
    return boxes


def enhance(img, enh):
    for part in [p for p in enh.split("+") if p]:
        if part == "clahe":
            lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
            l, a, b = cv2.split(lab)
            l = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(l)
            img = cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)
        elif part == "stretch":
            lo, hi = np.percentile(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), [1, 99])
            if hi > lo:
                img = np.clip((img.astype(np.float32) - lo) * 255.0 / (hi - lo), 0, 255).astype(np.uint8)
        elif part == "sharp":
            blur = cv2.GaussianBlur(img, (0, 0), 1.0).astype(np.float32)
            img = np.clip(1.5 * img.astype(np.float32) - 0.5 * blur, 0, 255).astype(np.uint8)
        else:
            raise ValueError(part)
    return img


def valley(patch):
    """Row of a deep valley between two rows of ink in a box, or None. Ink = the minority colour after Otsu."""
    g = cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY)
    h = g.shape[0]
    if h < 16:
        return None
    _, b = cv2.threshold(g, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    ink = b if (b > 0).mean() < 0.5 else 255 - b
    prof = ink.mean(axis=1) / 255.0
    s = np.convolve(prof, np.ones(3) / 3, mode="same")
    best = None
    for y in range(max(1, int(MIN_PART * h)), min(h - 1, h - int(MIN_PART * h)) + 1):
        lo = min(s[:y].max(), s[y:].max())
        if lo < 0.2:
            continue
        ratio = s[y] / lo
        if ratio <= 0.35 and (best is None or ratio < best[0]):
            best = (ratio, y)
    return None if best is None else best[1]


def read_region(img, box, flip, cfg):
    """(text, conf, size) of one region of the picture if it is accepted, else None."""
    x0, y0, x1, y1 = box
    p = int(round(cfg["pad"] * (y1 - y0)))
    patch = img[max(0, y0 - p):y1 + p, max(0, x0 - p):x1 + p]
    text, conf = ocr.read_line(cv2.rotate(patch, cv2.ROTATE_180) if flip else patch)
    text = text.strip()
    size = sum(ch.isalnum() for ch in text)
    if cfg["log"] is not None:
        cfg["log"].append((text, round(float(conf), 3), size, flip))
    if size and (conf >= MIN_CONF or (cfg["conf5"] and conf >= 0.5 and size >= 5)):
        return text, float(conf), size
    return None


def candidates(img, turn, spine_size, flips, cfg, short, thr):
    """Lines read on the picture turned by `turn` quarter turns, and how many wide boxes were left unread."""
    W, H = spine_size
    boxes = []
    for box in find_lines(img, short, thr):
        x0, y0, x1, y1 = (int(round(v)) for v in box)
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(img.shape[1], x1), min(img.shape[0], y1)
        w, h = x1 - x0, y1 - y0
        if w >= 4 and h >= 4 and h <= 2.2 * w:
            boxes.append((x0, y0, x1, y1))
    found, score, wide_unread = [], {flip: 0.0 for flip in flips}, 0
    for k, (x0, y0, x1, y1) in enumerate(sorted(boxes, key=lambda b: b[0] - b[2])):
        settled = k >= 2 and max(score.values()) > 0
        cut = valley(img[y0:y1, x0:x1]) if cfg["split"] else None
        got = False
        for flip in [max(score, key=score.get)] if settled else flips:
            whole = read_region(img, (x0, y0, x1, y1), flip, cfg)
            options = [[((x0, y0, x1, y1), whole)] if whole else []]
            if cut is not None:
                parts = []
                for part in ((x0, y0, x1, y0 + cut), (x0, y0 + cut, x1, y1)):
                    r = read_region(img, part, flip, cfg)
                    if r:
                        parts.append((part, r))
                options.append(parts)
            chosen = max(options, key=lambda rs: sum(r[1] * r[2] for _, r in rs))
            if cut is not None:
                SPLIT_TRIED[0] += 1
                if chosen is not options[0]:
                    SPLIT_KEPT[0] += 1
            for (a0, b0, a1, b1), (text, conf, size) in chosen:
                # Back to the unturned spine (turn 1 = clockwise)
                box = (a0, b0, a1, b1) if turn == 0 else (b0, H - a1, b1, H - a0)
                score[flip] += conf ** 2 * size
                found.append({"text": text, "conf": conf, "size": size, "h": b1 - b0, "turn": turn + flip,
                              "box": box, "tbox": (a0, b0, a1, b1)})
                got = True
        if not got and (x1 - x0) >= 0.25 * img.shape[1]:
            wide_unread += 1
    return found, wide_unread


SECOND_WIDE = [True]


def bad(found, wide_unread, W):
    """A spine read badly: no long text read well, or a wide text box left unread."""
    return not any(l["size"] >= 4 and l["conf"] >= 0.85 for l in found) or (SECOND_WIDE[0] and wide_unread > 0)


def read_spine(photo, quad, cfg):
    spine, standing = straighten(photo, quad)
    H, W = spine.shape[:2]

    def both(pic, short, thr, flips1):
        c0, u0 = candidates(pic, 0, (W, H), [0, 2], cfg, short, thr)
        c1, u1 = candidates(cv2.rotate(pic, cv2.ROTATE_90_CLOCKWISE), 1, (W, H), flips1, cfg, short, thr)
        return c0 + c1, u0 + u1

    flips1 = (0,) if standing else (0, 2)
    found, wide = both(spine, cfg["short"], cfg["thr"], flips1)
    if cfg["second"] and bad(found, wide, W):
        SECOND[0] += 1
        enhanced = enhance(spine, cfg["second_enh"])
        found2, _ = both(enhanced, cfg["second_short"], cfg["second_thr"], flips1)
        found = found + found2
    if cfg["log"] is not None:
        cfg["log"].append(("__second", cfg["second"] and bad(found, wide, W)))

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
        if l["turn"] in (0, 2):
            row, col = (y, l["box"][0]) if l["turn"] == 0 else (H - y, W - l["box"][2])
            return (0, round(row / max(1, l["h"])), col)
        return (1, x if l["turn"] == 1 else W - x, 0)

    main_first = weight[0] + weight[2] >= weight[1] + weight[3]
    return sorted(kept, key=lambda l: (place(l)[0] if main_first else -place(l)[0], *place(l)[1:]))


def read_books(photo, quad, cfg, depth=0):
    lines = read_spine(photo, quad, cfg)
    y = seam(lines) if depth < 2 else None
    height = min(cv2.minAreaRect(np.asarray(quad, np.float32))[1])
    if y is None or not 0.2 * height < y < 0.8 * height:
        return [(quad, lines)]
    return [book for half in halves(quad, y / height) for book in read_books(photo, half, cfg, depth + 1)]
