"""Score detect() on the human-labelled val set (read-only input, nothing is run from it).

Greedy one-to-one matching by polygon IoU, per photo. Precision and recall at IoU 0.5 and 0.75.
Writes out/detection.json and out/detection-worst.jpg (6 worst photos: labels green, predictions red).
Run: .venv/bin/python -I eval_detection.py
"""
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I drops the script dir from sys.path

import cv2  # noqa: E402
import numpy as np  # noqa: E402

from detect import detect  # noqa: E402

DATA = "/tmp/opencode/zenodo/x/obbdatasetxuanzhuan"
IMAGES = os.path.join(DATA, "images", "val")
LABELS = os.path.join(DATA, "labels", "val")
OUT = os.path.join(HERE, "out")
THRESHOLDS = [0.5, 0.75]


def iou(a, b):
    inter, _ = cv2.intersectConvexConvex(a.astype(np.float32), b.astype(np.float32))
    if inter <= 0:
        return 0.0
    return inter / (cv2.contourArea(a.astype(np.float32)) + cv2.contourArea(b.astype(np.float32)) - inter)


def matches(preds, labels, t):
    # Greedy: take the best remaining pair at or above t, each box used once.
    pairs = sorted(((iou(p, g), i, j) for i, p in enumerate(preds) for j, g in enumerate(labels)), reverse=True)
    used_p, used_g, n = set(), set(), 0
    for v, i, j in pairs:
        if v < t:
            break
        if i not in used_p and j not in used_g:
            used_p.add(i)
            used_g.add(j)
            n += 1
    return n


def read_labels(path, w, h):
    # Lines: "class x1 y1 x2 y2 x3 y3 x4 y4", normalised. Returns 4x2 arrays in pixels.
    quads = []
    with open(path) as f:
        for line in f:
            v = line.split()
            if len(v) == 9:
                quads.append(np.array(v[1:], dtype=float).reshape(4, 2) * [w, h])
    return quads


def draw_sheet(items, path):
    # items: (stem, image, labels, preds). Each photo letterboxed in a 600x800 cell, 3 per row.
    cw, ch = 600, 800
    cells = []
    for stem, img, labels, preds in items:
        h, w = img.shape[:2]
        s = min(cw / w, ch / h)
        canvas = np.zeros((ch, cw, 3), np.uint8)
        small = cv2.resize(img, (round(w * s), round(h * s)))
        canvas[:small.shape[0], :small.shape[1]] = small
        for quads, colour in [(labels, (0, 255, 0)), (preds, (0, 0, 255))]:
            for q in quads:
                pts = np.round(q * s).astype(np.int32)
                cv2.polylines(canvas, [pts], True, colour, 3)
        cv2.putText(canvas, stem, (10, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (255, 255, 255), 3)
        cells.append(canvas)
    while len(cells) % 3:
        cells.append(np.zeros((ch, cw, 3), np.uint8))
    rows = [np.hstack(cells[k:k + 3]) for k in range(0, len(cells), 3)]
    cv2.imwrite(path, np.vstack(rows))


def main():
    stems = sorted(f[:-4] for f in os.listdir(IMAGES) if f.lower().endswith(".jpg"))
    per_photo, ms, total = [], [], {t: [0, 0, 0] for t in THRESHOLDS}  # matched, labels, preds
    kept = {}
    detect(np.zeros((64, 64, 3), np.uint8))  # load the model before timing

    for stem in stems:
        img = cv2.imread(os.path.join(IMAGES, stem + ".jpg"))
        if img is None:
            continue
        h, w = img.shape[:2]
        labels = read_labels(os.path.join(LABELS, stem + ".txt"), w, h)
        t0 = time.perf_counter()
        preds = [d["quad"] for d in detect(img)]
        ms.append((time.perf_counter() - t0) * 1000)

        row = {"photo": stem, "labels": len(labels), "preds": len(preds)}
        for t in THRESHOLDS:
            m = matches(preds, labels, t)
            total[t][0] += m
            total[t][1] += len(labels)
            total[t][2] += len(preds)
            row[f"recall_{t}"] = m / len(labels) if labels else None
        per_photo.append(row)
        kept[stem] = (labels, preds)

    result = {"photos": len(per_photo), "labels": sum(r["labels"] for r in per_photo),
              "preds": sum(r["preds"] for r in per_photo),
              "ms_per_photo": round(float(np.mean(ms)), 1)}
    for t in THRESHOLDS:
        m, nl, npred = total[t]
        result[f"iou_{t}"] = {"matched": m, "precision": round(m / npred, 4) if npred else None,
                              "recall": round(m / nl, 4) if nl else None}

    # Worst by recall at IoU 0.5 (ties: more labels first, i.e. the photo misses more)
    scored = [r for r in per_photo if r["labels"]]
    worst = sorted(scored, key=lambda r: (r["recall_0.5"], -r["labels"]))
    result["worst10_by_recall_0.5"] = [
        {k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items()} for r in worst[:10]]

    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "detection.json"), "w") as f:
        json.dump(result, f, indent=2)
    sheet = []
    for r in worst[:6]:
        img = cv2.imread(os.path.join(IMAGES, r["photo"] + ".jpg"))
        sheet.append((r["photo"], img, *kept[r["photo"]]))
    draw_sheet(sheet, os.path.join(OUT, "detection-worst.jpg"))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
