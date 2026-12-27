"""Where are the titles of our own photos lost? Scores against own_labels/*.txt:
found = a box fits the spine (IoU >= 0.5), title = most letters of the title are in the text read, author only = the
author is read but not the title.

Run: python eval_own.py [--truth] [--save out/x.json] [photo stems]   --truth reads the labelled boxes, not the found ones;
--boxes only counts the spines found (fast). SPINES=<file.onnx> measures another spine network.
"""
import json
import os
import sys
from multiprocessing import Pool

import cv2
import numpy as np
import onnxruntime as ort

from detect import detect
from eval_detection import iou
from own_photos import labelled, read_labels
from read_shelf import read_books, with_margin
from score import RIGHT, title_fit


def reads(text, spine):
    return bool(text) and title_fit(text, spine) >= RIGHT


NAMES = ("books", "found", "extra", "titled", "title", "author only", "nothing")


def one_thread():
    """Photos are read side by side: one processor core each."""
    cv2.setNumThreads(1)
    plain = ort.InferenceSession

    def session(*args, **kwargs):
        options = ort.SessionOptions()
        options.intra_op_num_threads, options.log_severity_level = 1, 3
        return plain(*args, sess_options=options, **kwargs)

    ort.InferenceSession = session


def measure(job):
    photo, label, truth, read = job
    img = cv2.imread(str(photo))
    quads, ignored, texts = read_labels(label)
    boxes = quads if truth else [np.asarray(d["quad"]).reshape(4, 2) for d in detect(img)]
    count = dict.fromkeys(NAMES, 0)
    count["books"] = len(quads)
    pairs = sorted(((iou(b, q), i, j) for i, b in enumerate(boxes) for j, q in enumerate(quads)), reverse=True)
    box_of, used = {}, set()
    for v, i, j in pairs:
        if v >= 0.5 and i not in used and j not in box_of:
            box_of[j] = i
            used.add(i)
    count["found"] = len(box_of)
    for i, b in enumerate(boxes):
        x, y = b.mean(0)
        hidden = any(r[0][0] <= x <= r[2][0] and r[0][1] <= y <= r[2][1] for r in ignored)
        count["extra"] += i not in used and not hidden
    rows = []
    for j, (title, author) in enumerate(texts):
        if not title:
            continue
        count["titled"] += 1
        lines = []
        if read and j in box_of:
            lines = [l["text"] for _, book in read_books(img, with_margin(np.asarray(boxes[box_of[j]], np.float32))) for l in book]
        spine = {"title": " ".join(lines), "lines": lines}
        result = "title" if reads(title, spine) else "author only" if reads(author, spine) else "nothing"
        count[result] += 1
        rows.append({"photo": photo.stem, "title": title, "author": author, "found": j in box_of, "result": result, "lines": lines})
    return photo.stem, count, rows


def main(args):
    save = args[args.index("--save") + 1] if "--save" in args else None
    stems = [a for a in args if not a.startswith("--") and a != save]
    names = NAMES[:3] if "--boxes" in args else NAMES
    jobs = [(p, l, "--truth" in args, "--boxes" not in args) for p, l in labelled() if not stems or p.stem in stems]
    total, rows = dict.fromkeys(NAMES, 0), []
    with Pool(min(len(jobs), max(1, (os.cpu_count() or 2) // 2)), one_thread) as pool:
        for stem, count, found in pool.imap(measure, jobs):
            rows += found
            for k in NAMES:
                total[k] += count[k]
            print(f"{stem:12}", *(f"{k} {count[k]:<4}" for k in names), flush=True)
    print(f"{'TOTAL':12}", *(f"{k} {total[k]:<4}" for k in names))
    if save:
        with open(save, "w", encoding="utf-8") as f:
            json.dump(rows, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main(sys.argv[1:])
