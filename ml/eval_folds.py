"""Hold-out measure of the spine detector: each fold's network is scored on the photos it did not train on.

  python eval_folds.py <name> [--save]           name = out/train/<name>_f<k>/detector.onnx for k = 1..3
  CFG='{"MIN_SUPPORT": 0.3}' python eval_folds.py <name>     decoding constants of detect.py, overridden for the run

Per fold: books (labelled), found at IoU 0.5 and 0.7 (greedy one-to-one, like eval_own.py), extra boxes (found, matching
no label at 0.5, outside the ignored zones), titles read on the boxes found at 0.5 (read_shelf.py's reader), and the
detection time per photo on one processor thread. Folds keep the photos of one shelf together (FOLDS below).
"""
import json
import os
import sys
import time
from multiprocessing import Pool

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import cv2  # noqa: E402
import numpy as np  # noqa: E402

import detect as D  # noqa: E402
from eval_detection import iou  # noqa: E402
from eval_own import one_thread  # noqa: E402
from own_photos import labelled, read_labels  # noqa: E402
from read_shelf import read_books, with_margin  # noqa: E402
from score import RIGHT, title_fit  # noqa: E402

# Same-shelf photos together: photos that share book titles (own_labels), then single photos.
FOLDS = {
    1: ["IMG_0170", "IMG_0171", "IMG_0172", "IMG_0173", "rn_2e30416f", "rn_3957fe5a", "rn_6256ccd7", "rn_deed152f", "rn_efe786b3"],
    2: ["rn_34d16b55", "rn_bc8e255b", "rn_c7436a74", "IMG_0174", "IMG_0175"],
    3: ["IMG_0176", "IMG_0177"],
}
THRESHOLDS = (0.5, 0.7)


def model_of(name, fold):
    return os.path.join(HERE, "out/train", f"{name}_f{fold}", os.environ.get("MODEL_FILE", "detector.onnx"))


def match(boxes, quads, t):
    """Greedy one-to-one matches at IoU >= t: {label index: box index}."""
    pairs = sorted(((iou(b, q), i, j) for i, b in enumerate(boxes) for j, q in enumerate(quads)), reverse=True)
    box_of, used = {}, set()
    for v, i, j in pairs:
        if v >= t and i not in used and j not in box_of:
            box_of[j] = i
            used.add(i)
    return box_of


def measure(job):
    photo, label, model, cfg = job
    D.MODEL, D._session = model, None
    for key, value in cfg.items():
        setattr(D, key, value)
    img = cv2.imread(str(photo))
    quads, ignored, texts = read_labels(label)
    t0 = time.perf_counter()
    found = D.detect(img)
    ms = (time.perf_counter() - t0) * 1000
    boxes = [np.asarray(d["quad"]).reshape(4, 2) for d in found]
    row = {"photo": photo.stem, "books": len(quads), "ms": ms, "found": len(boxes)}
    for t in THRESHOLDS:
        row[f"found{t}"] = len(match(boxes, quads, t))
    box_of = match(boxes, quads, 0.5)
    used = set(box_of.values())
    extra = 0
    for i, b in enumerate(boxes):
        x, y = b.mean(0)
        hidden = any(r[0][0] <= x <= r[2][0] and r[0][1] <= y <= r[2][1] for r in ignored)
        extra += i not in used and not hidden
    row["extra"] = extra
    titled = [(j, title, author) for j, (title, author) in enumerate(texts) if title]
    row["titled"] = len(titled)
    row["titles"] = 0
    if titled and not os.environ.get("NOREAD"):  # NOREAD=1: boxes only, for quick sweeps of the decoding
        for j, title, author in titled:
            if j not in box_of:
                continue
            lines_of = [l["text"] for _, book in read_books(img, with_margin(np.asarray(boxes[box_of[j]], np.float32))) for l in book]
            if lines_of and title_fit(title, {"title": " ".join(lines_of), "lines": lines_of}) >= RIGHT:
                row["titles"] += 1
    return row


def main(args):
    name = args[0]
    cfg = json.loads(os.environ.get("CFG", "{}"))
    jobs = []
    picked = {k: v for k, v in FOLDS.items() if str(k) in os.environ.get("FOLDS", "1,2,3").split(",")}
    for fold, stems in picked.items():
        for photo, label in labelled():
            if photo.stem in stems:
                jobs.append((photo, label, model_of(name, fold), cfg))
    with Pool(min(int(os.environ.get("PROCS", 8)), len(jobs)), one_thread) as pool:
        rows = pool.map(measure, jobs)
    summary = {}
    print(f"{'fold':5} {'books':>5} {'found.5':>8} {'found.7':>8} {'extra':>6} {'titled':>6} {'titles':>6} {'ms/photo':>9}")
    for fold, stems in picked.items():
        part = [r for r in rows if r["photo"] in stems]
        s = {k: sum(r[k] for r in part) for k in ("books", "found0.5", "found0.7", "extra", "titled", "titles")}
        s["ms"] = sum(r["ms"] for r in part) / max(1, len(part))
        summary[fold] = s
        print(f"{fold:5} {s['books']:>5} {s['found0.5']:>8} {s['found0.7']:>8} {s['extra']:>6} {s['titled']:>6} {s['titles']:>6} {s['ms']:>9.0f}")
    total = {k: sum(summary[f][k] for f in picked) for k in ("books", "found0.5", "found0.7", "extra", "titled", "titles")}
    total["ms"] = sum(r["ms"] for r in rows) / len(rows)
    print(f"{'all':5} {total['books']:>5} {total['found0.5']:>8} {total['found0.7']:>8} {total['extra']:>6} {total['titled']:>6} {total['titles']:>6} {total['ms']:>9.0f}")
    if "--save" in args:
        tag = os.environ.get("TAG", name)
        with open(os.path.join(HERE, "out/folds", f"{tag}.json"), "w", encoding="utf-8") as f:
            json.dump({"name": name, "cfg": cfg, "folds": summary, "total": total, "rows": rows}, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    os.makedirs(os.path.join(HERE, "out/folds"), exist_ok=True)
    main(sys.argv[1:])
