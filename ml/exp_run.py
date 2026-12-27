"""Experiments on the reading of the spines (exp_reading.py): one variant on the labelled photos, like eval_own.py, plus
garbage letters and time per spine. Not used by the app.

  CFG='{"split": true}' python exp_run.py NAME [--truth] [--diag]   one variant (every option is off by default)
  MATCH_IOU=0.3 python exp_run.py NAME --diag                       box match threshold (eval_own uses 0.5)
  python exp_run.py --classify NAME                                 why the spines not read were lost (needs --diag)

Writes out/exp/NAME[_truth].json (rows and totals) and prints one line. Garbage: letters that fit neither the title nor
the author of their spine (publishers are not labelled). The timings of parallel runs are rough.
"""
import json
import os
import sys
import time
from multiprocessing import Pool

ML = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ML)

import cv2  # noqa: E402
import numpy as np  # noqa: E402

import exp_reading as X  # noqa: E402
from detect import detect  # noqa: E402
from eval_detection import iou  # noqa: E402
from eval_own import one_thread  # noqa: E402
from own_photos import labelled, read_labels  # noqa: E402
from read_shelf import with_margin  # noqa: E402
from score import RIGHT, STOP_WORDS, normalise, similar, title_fit  # noqa: E402

MATCH = float(os.environ.get("MATCH_IOU", 0.5))  # eval_own's match is 0.5; MATCH_IOU only for the diagnosis
NAMES = ("titled", "title", "author only", "nothing", "garbage lines", "garbage letters", "lines", "second look",
         "split tried", "split kept", "ms per spine")
VOLUME_WORDS = {"tome", "t", "vol", "volume", "no", "n", "number"}


def garbage_of(text, label_words):
    """(letters, letters that fit neither title nor author) of one line."""
    words = [w for w in normalise(text) if not w.isdigit() and w not in VOLUME_WORDS]
    letters = bad = 0
    for w in words:
        if len(w) < 3:
            continue
        letters += len(w)
        known = w in STOP_WORDS or any(w == x or (len(w) >= 4 and similar(w, x) >= 0.75) for x in label_words)
        if not known:
            bad += len(w)
    return letters, bad


def measure(job):
    photo, label, truth, cfg, diag = job
    split0 = (X.SPLIT_TRIED[0], X.SPLIT_KEPT[0])
    img = cv2.imread(str(photo))
    quads, ignored, texts = read_labels(label)
    dets = detect(img)
    boxes = quads if truth else [np.asarray(d["quad"]).reshape(4, 2) for d in dets]
    pairs = sorted(((iou(b, q), i, j) for i, b in enumerate(boxes) for j, q in enumerate(quads)), reverse=True)
    box_of, used = {}, set()
    for v, i, j in pairs:
        if v >= MATCH and i not in used and j not in box_of:
            box_of[j] = i
            used.add(i)
    best_iou = {}
    for v, i, j in pairs:
        best_iou[j] = max(best_iou.get(j, 0.0), v)
    count = dict.fromkeys(NAMES, 0)
    count["ms per spine"] = 0.0
    count["extra boxes"] = 0
    count_spines = 0
    rows = []
    times = []
    for j, (title, author) in enumerate(texts):
        if j not in box_of:
            if title:
                count["titled"] += 1
                count["nothing"] += 1
                rows.append({"photo": photo.stem, "title": title, "author": author, "found": False,
                             "result": "nothing", "lines": [], "iou": round(best_iou.get(j, 0.0), 3)})
            continue
        spine_box = with_margin(np.asarray(boxes[box_of[j]], np.float32))
        cfg["log"] = [] if diag else None
        t0 = time.perf_counter()
        before = X.SECOND[0]
        books = X.read_books(img, spine_box, cfg)
        times.append((time.perf_counter() - t0) * 1000)
        count["second look"] += X.SECOND[0] - before

        lines = [l["text"] for _, book in books for l in book]
        log = cfg["log"]
        cfg["log"] = None
        label_words = normalise(f"{title or ''} {author or ''}")
        for text in lines:
            letters, bad = garbage_of(text, label_words)
            count["lines"] += 1
            if letters >= 4 and bad >= 0.5 * letters:
                count["garbage lines"] += 1
                count["garbage letters"] += bad
        if not title:
            continue
        count["titled"] += 1
        spine = {"title": " ".join(lines), "lines": lines}
        ok_title = bool(lines) and title_fit(title, spine) >= RIGHT
        ok_author = bool(lines) and title_fit(author, spine) >= RIGHT
        result = "title" if ok_title else "author only" if ok_author else "nothing"
        count[result] += 1
        row = {"photo": photo.stem, "title": title, "author": author, "found": True, "result": result,
               "lines": lines, "iou": round(best_iou.get(j, 0.0), 3)}
        if diag and result != "title":
            row["log"] = log
            row["diag"] = spine_diag(img, spine_box)
        rows.append(row)
    count["ms per spine"] = sum(times) / len(times) if times else 0.0
    count["spines timed"] = len(times)
    count["split tried"] = X.SPLIT_TRIED[0] - split0[0]
    count["split kept"] = X.SPLIT_KEPT[0] - split0[1]
    # Lines on the detected boxes that match no label: all garbage (not timed)
    if not truth:
        for i, b in enumerate(boxes):
            if i in used:
                continue
            x, y = b.mean(0)
            if any(r[0][0] <= x <= r[2][0] and r[0][1] <= y <= r[2][1] for r in ignored):
                continue
            count["extra boxes"] = count.get("extra boxes", 0) + 1
            cfg["log"] = None
            for _, book in X.read_books(img, with_margin(np.asarray(b, np.float32)), cfg):
                for l in book:
                    letters, bad = garbage_of(l["text"], [])
                    if letters >= 4 and bad >= 0.5 * letters:
                        count["garbage lines"] += 1
                        count["garbage letters"] += bad
    return photo.stem, count, rows


def spine_diag(img, spine_box):
    spine, standing = X.straighten(img, spine_box)
    gray = cv2.cvtColor(spine, cv2.COLOR_BGR2GRAY)
    lo, hi = np.percentile(gray, [2, 98])
    boxes = X.find_lines(spine, X.DEFAULT["short"], X.DEFAULT["thr"])
    valleys = 0
    for x0, y0, x1, y1 in ((int(round(a)), int(round(b)), int(round(c)), int(round(d))) for a, b, c, d in boxes):
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(spine.shape[1], x1), min(spine.shape[0], y1)
        if x1 - x0 >= 4 and y1 - y0 >= 16 and X.valley(spine[y0:y1, x0:x1]) is not None:
            valleys += 1
    return {"H": int(spine.shape[0]), "W": int(spine.shape[1]), "contrast": float(hi - lo),
            "sharp": float(cv2.Laplacian(gray, cv2.CV_64F).var()), "boxes": len(boxes), "valleys": valleys}


def classify(name):
    """Causes of the spines not read, first matching cause wins (thresholds from the baseline's spread)."""
    rows = json.load(open(os.path.join(ML, f"out/exp/{name}.json"), encoding="utf-8"))["rows"]
    causes = {}
    for r in rows:
        if r["result"] == "title":
            continue
        if not r["found"]:
            cause = "box missed (IoU < 0.2)" if r["iou"] < 0.2 else "box poor (0.2 <= IoU < 0.5)"
        else:
            d = r["diag"]
            rejected = [x for x in r.get("log") or [] if x[0] != "__second" and x[2] >= 4 and 0.5 <= x[1] < 0.6]
            if d["H"] < 30:
                cause = "too small (spine < 30 px)"
            elif d["sharp"] < 60:
                cause = "blur (Laplacian variance < 60)"
            elif d["contrast"] < 100:
                cause = "low contrast (p98 - p2 < 100)"
            elif d["valleys"] > 0:
                cause = "two rows? (valley in a box)"
            elif rejected:
                cause = "read at 0.5 to 0.6 only"
            else:
                cause = "other"
        causes[cause] = causes.get(cause, 0) + 1
    for cause, n in sorted(causes.items(), key=lambda kv: -kv[1]):
        print(f"{n:4} {cause}")


def main(args):
    if args[0] == "--classify":
        return classify(args[1])
    name = args[0]
    truth = "--truth" in args
    diag = "--diag" in args
    cfg = dict(X.DEFAULT)
    cfg.update(json.loads(os.environ.get("CFG", "{}")))
    X.SECOND_WIDE[0] = cfg.pop("second_wide", True)
    jobs = [(p, l, truth, dict(cfg), diag) for p, l in labelled()]
    start = time.perf_counter()
    with Pool(8, one_thread) as pool:
        results = pool.map(measure, jobs)
    total = dict.fromkeys(NAMES, 0.0)
    total["extra boxes"] = 0
    rows = []
    stimes = []
    for stem, count, found in results:
        for k in count:
            total[k] = total.get(k, 0) + count[k]
        rows += found
    timed = sum(c["spines timed"] for _, c, _ in results)
    total["ms per spine"] = sum(c["ms per spine"] * c["spines timed"] for _, c, _ in results) / max(1, timed)
    total["spines timed"] = timed
    secs = time.perf_counter() - start
    line = " ".join(f"{k}={total[k]:.0f}" if k != "ms per spine" else f"{k}={total[k]:.0f}" for k in NAMES)
    print(f"{name:14} {'truth' if truth else 'found'} {line} extra={total.get('extra boxes', 0)} wall={secs:.0f}s", flush=True)
    os.makedirs(os.path.join(ML, "out/exp"), exist_ok=True)
    suffix = "_truth" if truth else ""
    with open(os.path.join(ML, f"out/exp/{name}{suffix}.json"), "w", encoding="utf-8") as f:
        json.dump({"name": name, "cfg": cfg, "total": total, "rows": rows}, f, ensure_ascii=False, indent=1,
                  default=str)


if __name__ == "__main__":
    main(sys.argv[1:])
