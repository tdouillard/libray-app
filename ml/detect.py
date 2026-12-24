"""Find book spines in a shelf photo with StairsCutter (ONNX, no ultralytics).

detect(image_bgr, conf=0.25) -> [{"quad": 4x2 float array (photo pixels), "score": float}], left to right.
CLI: python detect.py photo.jpg out.jpg   (draws the quads on a copy of the photo)
"""
import math
import os
import sys

import cv2
import numpy as np
import onnxruntime as ort

MODEL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models/stairscutter/stairscutter.onnx")
SIZE = 1280
# Boxes that share this much of the smaller one are the same spine found twice (rule and value of the model's author).
MAX_OVERLAP = 0.35

# Grey border added around the photo, as a share of its longest side: books that run from edge to edge are cut wrongly without it.
BORDER = 0.1

_session = None


def _load():
    # Loaded once, on first use.
    global _session
    if _session is None:
        ort.set_default_logger_severity(3)
        _session = ort.InferenceSession(MODEL, providers=["CPUExecutionProvider"])
    return _session


def _letterbox(image_bgr):
    # Scale to fit the 1280 square keeping the aspect ratio, pad the rest with grey 114, centred.
    h, w = image_bgr.shape[:2]
    r = min(SIZE / h, SIZE / w)
    new_w, new_h = round(w * r), round(h * r)
    left = round((SIZE - new_w) / 2 - 0.1)
    top = round((SIZE - new_h) / 2 - 0.1)
    canvas = np.full((SIZE, SIZE, 3), 114, dtype=np.uint8)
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


def detect(image_bgr, conf=0.25):
    session = _load()
    border = round(max(image_bgr.shape[:2]) * BORDER)
    image_bgr = cv2.copyMakeBorder(image_bgr, border, border, border, border, cv2.BORDER_CONSTANT, value=(114, 114, 114))
    canvas, r, left, top = _letterbox(image_bgr)
    rgb = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB)
    x = rgb.astype(np.float32).transpose(2, 0, 1)[None] / 255.0

    out = session.run(None, {"images": x})[0][0].T  # (33600, 6): cx, cy, w, h, score, angle
    out = out[out[:, 4] >= conf]
    boxes = out[:, [0, 1, 2, 3, 5]].astype(np.float64)  # cx, cy, w, h, angle (radians)
    scores = out[:, 4].astype(np.float64)

    results = []
    kept = _nms(boxes, scores)
    found = _join_pieces(boxes, kept)
    # Two pieces of one spine are both stretched over it: keep it once.
    for k in _nms(found, scores[kept]):
        i, box = kept[k], found[k]
        quad = _corners(*box).astype(np.float64)
        # Undo the letterbox: photo pixels = (1280 square pixels - padding) / scale.
        quad[:, 0] = (quad[:, 0] - left) / r - border
        quad[:, 1] = (quad[:, 1] - top) / r - border
        results.append({"quad": quad, "score": float(scores[i])})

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
