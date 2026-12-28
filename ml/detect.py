"""Find book spines in a shelf photo with our own network (train_detector.py), run with ONNX.

DETECTOR=stairscutter uses StairsCutter instead: AGPL-3.0, only here to compare, never shipped.

detect(image_bgr) -> [{"quad": 4x2 float array (photo pixels), "score": float}], left to right.
CLI: python detect.py photo.jpg out.jpg   (draws the quads on a copy of the photo)
"""
import json
import math
import os
import sys

import cv2
import numpy as np
import onnxruntime as ort

HERE = os.path.dirname(os.path.abspath(__file__))
OWN = os.environ.get("DETECTOR") != "stairscutter"
if not OWN:
    MODEL, SIZE = os.path.join(HERE, "models/stairscutter/stairscutter.onnx"), 1280
else:
    MODEL, SIZE = os.environ.get("SPINES", os.path.join(HERE, "models/own/detector.onnx")), 1024
# Boxes that share this much of the smaller one are the same spine found twice (rule and value of the model's author).
MAX_OVERLAP = 0.35
# Share of a box that better boxes may cover together, and least agreement of the cells inside it (own network).
MAX_COVERED = 0.5
MIN_SUPPORT = 0.4
# Share of the shorter of two boxes, along the spine, that lies on the other when they are the same book.
MIN_SHARED = 0.5
# Books that look thinner than this to the network (pixels) are looked at again on enlarged parts of the photo:
# ZOOM_PARTS x ZOOM_PARTS parts, each this share of its width and height.
THIN = 20
ZOOM_PARTS, ZOOM_SHARE = 2, 0.6
# Thin books (the same test as the zoom): a second look at the whole photo at LARGE_SIZE pixels (0: off). Its boxes are added
# only where no confident box of the first look covers them: a big book cut in pieces at the bigger size is one box.
# CONFIDENT: least support of such a box. ZOOM_ON: the zoom on enlarged parts (off when LARGE_SIZE replaces it).
LARGE_SIZE, CONFIDENT, ZOOM_ON = 0, 0.6, True
# The boxes of the second look must also lie beside a book already found (as the zoom's boxes do).
LARGE_BESIDE = True
# Off: the second look only adds places where no box of the first look overlaps (the first look's boxes are never replaced).
LARGE_NEW_ONLY = False
MIN_SCORE = 0.15 if OWN else 0.25
# Pieces of one spine are stretched into one box (_join_pieces). Off: each cell-fitted box stays as it is.
JOIN_PIECES = True

# Grey border added around the photo, as a share of its longest side: books that run from edge to edge are cut wrongly without it.
BORDER = 0.1
# Constants overridden for experiments (ml/gate.py), e.g. DETECT_CFG='{"LARGE_SIZE": 1536}'
globals().update(json.loads(os.environ.get("DETECT_CFG", "{}")))

_session = None


def _load():
    # Loaded once, on first use. One file takes any input size that is a multiple of 32 (export_size.py dynamic).
    global _session
    if _session is None:
        ort.set_default_logger_severity(3)
        _session = ort.InferenceSession(MODEL, providers=["CPUExecutionProvider"])
    return _session


def _letterbox(image_bgr, size):
    # Scale to fit the square keeping the aspect ratio, pad the rest with grey 114, centred.
    h, w = image_bgr.shape[:2]
    r = min(size / h, size / w)
    new_w, new_h = round(w * r), round(h * r)
    left = round((size - new_w) / 2 - 0.1)
    top = round((size - new_h) / 2 - 0.1)
    canvas = np.full((size, size, 3), 114, dtype=np.uint8)
    canvas[top:top + new_h, left:left + new_w] = cv2.resize(image_bgr, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
    return canvas, r, left, top


def _corners(cx, cy, w, h, angle):
    # Four corners of a rotated box; angle in radians (same convention as ultralytics xywhr2xyxyxyxy).
    c, s = math.cos(angle), math.sin(angle)
    v1 = np.array([w / 2 * c, w / 2 * s])
    v2 = np.array([-h / 2 * s, h / 2 * c])
    ctr = np.array([cx, cy])
    return np.array([ctr + v1 + v2, ctr + v1 - v2, ctr - v1 - v2, ctr - v1 + v2], dtype=np.float32)


def _overlap(a, b):
    # Share of the smaller of two boxes covered by the other. Boxes are (cx, cy, w, h, angle in radians) with cv2.rotatedRectangleIntersection.
    ra = ((a[0], a[1]), (a[2], a[3]), math.degrees(a[4]))
    rb = ((b[0], b[1]), (b[2], b[3]), math.degrees(b[4]))
    ret, pts = cv2.rotatedRectangleIntersection(ra, rb)
    if ret == cv2.INTERSECT_NONE or pts is None or len(pts) < 3:
        return 0.0
    inter = cv2.contourArea(pts)
    smaller = min(a[2] * a[3], b[2] * b[3])
    return inter / smaller if smaller > 0 else 0.0


def _nms(boxes, scores):
    # Greedy rotated NMS; returns the kept indices, best score first.
    order = np.argsort(-scores)
    kept = []
    for i in order:
        if all(_overlap(boxes[i], boxes[j]) < MAX_OVERLAP for j in kept):
            kept.append(i)
    return kept


def _settle(boxes, scores, cells, kept, step):
    # Every cell of a spine gives its own box. Each knows best what is near it, so they are combined: the middle line is
    # fitted through all of them, and each end is taken mostly from the cells close to it. Also returns how well the
    # cells inside each box agree with it (0 to about 1): a box across several books has little support.
    settled, support = [], []
    for i in kept:
        cx, cy, w, h, angle = boxes[i]
        if w < h:
            w, h, angle = h, w, angle + math.pi / 2
        for _ in range(2):
            c, s = math.cos(angle), math.sin(angle)
            rows = []
            for (x, y, w2, h2, a2), score, (px, py) in zip(boxes, scores, cells):
                if w2 < h2:
                    w2, h2, a2 = h2, w2, a2 + math.pi / 2
                c2, s2 = math.cos(a2), math.sin(a2)
                if c2 * c + s2 * s < 0:
                    c2, s2 = -c2, -s2
                t = (px - x) * c2 + (py - y) * s2
                # The cell brought onto the middle line of its own box, seen from the spine.
                mx, my = x + t * c2 - cx, y + t * s2 - cy
                along, across = mx * c + my * s, -mx * s + my * c
                # A book on the shelf above or below can lie on the same line: its box does not share the length of this one.
                shared = min(w / 2, along - t + w2 / 2) - max(-w / 2, along - t - w2 / 2)
                if (abs(c2 * s - s2 * c) < 0.2 and abs(across) < 0.3 * h and 0.6 < h2 / h < 1.6 and abs(along) < 0.75 * w
                        and shared > MIN_SHARED * min(w, w2)):
                    rows.append((along, across, h2, along - t - w2 / 2, along - t + w2 / 2, score))
            if len(rows) < 3:
                break
            u, v, thick, low, high, weight = np.array(rows).T
            total = weight.sum()
            mu, mv = (weight * u).sum() / total, (weight * v).sum() / total
            spread = (weight * (u - mu) ** 2).sum()
            slope = (weight * (u - mu) * (v - mv)).sum() / spread if spread > total * h * h / 4 else 0.0
            # Only the cells of the outer quarter speak for an end: the others may see a part of the book.
            quarter = 0.25 * (u.max() - u.min())
            near_low = (u <= u.min() + quarter) * weight / (u - low + h) ** 2
            near_high = (u >= u.max() - quarter) * weight / (high - u + h) ** 2
            a, b = (near_low * low).sum() / near_low.sum(), (near_high * high).sum() / near_high.sum()
            mid = (a + b) / 2
            side = mv + slope * (mid - mu)
            cx, cy = cx + mid * c - side * s, cy + mid * s + side * c
            w, h, angle = (b - a) * math.hypot(1, slope), (weight * thick).sum() / total, angle + math.atan(slope)
        settled.append((cx, cy, w, h, angle))
        # The network answers in the middle of the spine only (see targets() in train_detector.py).
        expected = 0.76 * w * max(0.54 * h, step) / step ** 2
        support.append(sum(row[5] for row in rows) / max(expected, 1))
    return settled, support


def _best(boxes, support):
    # Best supported first. A box must not repeat a better one, nor lie across several of them.
    kept = []
    for i in np.argsort(-np.asarray(support), kind="stable"):
        area = boxes[i][2] * boxes[i][3]
        shares = [(_overlap(boxes[i], boxes[j]), min(area, boxes[j][2] * boxes[j][3]) / area) for j in kept]
        if all(o < MAX_OVERLAP for o, _ in shares) and sum(o * k for o, k in shares) < MAX_COVERED:
            kept.append(i)
    return kept


def _lengthwise(box):
    # The same box with the long side as width.
    cx, cy, w, h, angle = box
    return (cx, cy, h, w, angle + math.pi / 2) if w < h else (cx, cy, w, h, angle)


def _join_pieces(boxes, kept):
    # A long thin spine is sometimes found in pieces: the best one is stretched, along its length, over the
    # others that lie on the same line and are about as thick.
    joined = []
    for i in kept:
        cx, cy, w, h, angle = boxes[i]
        if w < h:
            w, h, angle = h, w, angle + math.pi / 2
        c, s = math.cos(angle), math.sin(angle)
        low, high = -w / 2, w / 2
        for x, y, w2, h2, a2 in boxes:
            if w2 < h2:
                w2, h2, a2 = h2, w2, a2 + math.pi / 2
            along, across = (x - cx) * c + (y - cy) * s, -(x - cx) * s + (y - cy) * c
            same_way = abs(math.sin(a2 - angle)) * w2 < 0.5 * h
            if same_way and abs(across) < 0.25 * h and 0.7 < h2 / h < 1.4 and along - w2 / 2 < high and along + w2 / 2 > low:
                low, high = min(low, along - w2 / 2), max(high, along + w2 / 2)
        mid = (low + high) / 2
        joined.append((cx + mid * c, cy + mid * s, high - low, h, angle))
    return joined


def _find(image_bgr, conf, size=None):
    # One look of the network at a square input of `size` pixels: (boxes in photo pixels, scores, photo to network scale).
    size = SIZE if size is None else size
    session = _load()
    border = round(max(image_bgr.shape[:2]) * BORDER)
    image_bgr = cv2.copyMakeBorder(image_bgr, border, border, border, border, cv2.BORDER_CONSTANT, value=(114, 114, 114))
    canvas, r, left, top = _letterbox(image_bgr, size)
    rgb = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB)
    x = rgb.astype(np.float32).transpose(2, 0, 1)[None] / 255.0

    out = session.run(None, {"images": x})[0][0].T  # (cells, 6): cx, cy, w, h, score, angle
    side = round(math.sqrt(len(out)))
    strong = out[:, 4] >= conf
    cells = (np.stack([np.arange(len(out)) % side, np.arange(len(out)) // side], 1)[strong] + 0.5) * size / side
    out = out[strong]
    boxes = out[:, [0, 1, 2, 3, 5]].astype(np.float64)  # cx, cy, w, h, angle (radians)
    scores = out[:, 4].astype(np.float64)

    kept = _nms(boxes, scores)
    if OWN:
        settled, support = _settle(boxes, scores, cells, kept, size / side)
        solid = [k for k, value in enumerate(support) if value >= MIN_SUPPORT]
        boxes, scores = np.array(settled).reshape(-1, 5)[solid], np.array(support)[solid]
        kept = list(range(len(solid)))
    found = _join_pieces(boxes, kept) if JOIN_PIECES else [_lengthwise(boxes[i]) for i in kept]
    # Two pieces of one spine are both stretched over it: keep it once.
    once = _best(found, scores[kept]) if OWN else _nms(found, scores[kept])
    # Undo the letterbox: photo pixels = (square pixels - padding) / scale.
    spines = [((cx - left) / r - border, (cy - top) / r - border, w / r, h / r, angle) for cx, cy, w, h, angle in (found[k] for k in once)]
    return spines, [float(scores[kept[k]]) for k in once], r


def _beside(box, others):
    # A book of the same pile or row: parallel, side by side, one book between them at most. Slats of furniture look like
    # books once enlarged, but have none beside them.
    cx, cy, w, h, angle = box
    c, s = math.cos(angle), math.sin(angle)
    for x, y, w2, h2, a2 in others:
        along, across = (x - cx) * c + (y - cy) * s, -(x - cx) * s + (y - cy) * c
        shared = min(w / 2, along + w2 / 2) - max(-w / 2, along - w2 / 2)
        if abs(math.sin(a2 - angle)) < 0.15 and shared > 0.6 * max(w, w2) and abs(across) < 1.5 * (h + h2):
            return True
    return False


def _zoom(image_bgr, conf, known):
    # Books found on enlarged parts of the photo, beside a book already known.
    height, width = image_bgr.shape[:2]
    h, w = round(height * ZOOM_SHARE), round(width * ZOOM_SHARE)
    edge = 0.01 * max(h, w)
    boxes, scores = [], []
    for row in range(ZOOM_PARTS):
        for column in range(ZOOM_PARTS):
            x, y = round(column * (width - w) / (ZOOM_PARTS - 1)), round(row * (height - h) / (ZOOM_PARTS - 1))
            for box, score in zip(*_find(image_bgr[y:y + h, x:x + w], conf)[:2]):
                (x0, y0), (x1, y1) = _corners(*box).min(0), _corners(*box).max(0)
                # Cut by a side of the part that is not a side of the photo: another part shows it whole.
                if (x > 0 and x0 < edge) or (x + w < width and x1 > w - edge) or (y > 0 and y0 < edge) or (y + h < height and y1 > h - edge):
                    continue
                box = (box[0] + x, box[1] + y, *box[2:])
                if _beside(box, known):
                    boxes.append(box)
                    scores.append(score)
    return boxes, scores


def _large(image_bgr, conf, boxes, scores):
    # Boxes of the look at LARGE_SIZE that no confident, bigger box of the first look covers.
    more, more_scores, _ = _find(image_bgr, conf, LARGE_SIZE)
    known = [k for k, s in zip(boxes, scores) if s >= CONFIDENT]
    if LARGE_NEW_ONLY:
        fresh = [(b, s) for b, s in zip(more, more_scores)
                 if not any(_overlap(k, b) >= MAX_OVERLAP for k in boxes) and (not LARGE_BESIDE or _beside(b, boxes))]
    else:
        fresh = [(b, s) for b, s in zip(more, more_scores)
                 if not any(k[2] * k[3] > b[2] * b[3] and _overlap(k, b) >= MAX_COVERED for k in known)
                 and (not LARGE_BESIDE or _beside(b, boxes))]
    return [b for b, _ in fresh], [s for _, s in fresh]


def detect(image_bgr, conf=MIN_SCORE):
    boxes, scores, scale = _find(image_bgr, conf)
    if OWN and boxes and np.median([min(w, h) for _, _, w, h, _ in boxes]) * scale < THIN:
        if ZOOM_ON:
            more, more_scores = _zoom(image_bgr, conf, boxes)
            boxes, scores = boxes + more, scores + more_scores
            kept = _best(boxes, np.array(scores))
            boxes, scores = [boxes[k] for k in kept], [scores[k] for k in kept]
        if LARGE_SIZE:
            fresh, fresh_scores = _large(image_bgr, conf, boxes, scores)
            boxes, scores = list(boxes) + fresh, list(scores) + fresh_scores
            kept = _best(boxes, np.array(scores))
            boxes, scores = [boxes[k] for k in kept], [scores[k] for k in kept]
    results = [{"quad": _corners(*box).astype(np.float64), "score": score} for box, score in zip(boxes, scores)]
    results.sort(key=lambda d: d["quad"][:, 0].mean())
    return results


def main():
    if len(sys.argv) != 3:
        sys.exit("usage: python detect.py photo.jpg out.jpg")
    image = cv2.imread(sys.argv[1])
    if image is None:
        sys.exit(f"cannot read {sys.argv[1]}")
    found = detect(image)
    for d in found:
        cv2.polylines(image, [np.round(d["quad"]).astype(np.int32)], True, (0, 0, 255), 3)
    cv2.imwrite(sys.argv[2], image)
    print(f"{len(found)} spines -> {sys.argv[2]}")


if __name__ == "__main__":
    main()
