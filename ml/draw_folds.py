"""Draws a fold network's boxes on its held-out photos: labels green, found boxes red, labels missed at IoU 0.5 yellow.

  python draw_folds.py <name> <fold> [photo stems]     writes out/folds/draw_<name>_f<fold>_<stem>.jpg
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import cv2  # noqa: E402
import numpy as np  # noqa: E402

import detect as D  # noqa: E402
from eval_folds import FOLDS, match, model_of  # noqa: E402
from own_photos import labelled, read_labels  # noqa: E402


def main(args):
    name, fold = args[0], int(args[1])
    only = set(args[2:])
    D.MODEL, D._session = model_of(name, fold), None
    # SIZE and JOIN_PIECES as in eval_folds.py's CFG, given as env: SIZE=1536 JOIN_PIECES=0
    if "SIZE" in os.environ:
        D.SIZE = int(os.environ["SIZE"])
    if "JOIN_PIECES" in os.environ:
        D.JOIN_PIECES = os.environ["JOIN_PIECES"] != "0"
    for photo, label in labelled():
        if photo.stem not in FOLDS[fold] or (only and photo.stem not in only):
            continue
        img = cv2.imread(str(photo))
        quads, _, _ = read_labels(label)
        found = [np.asarray(d["quad"]).reshape(4, 2) for d in D.detect(img)]
        hit = match(found, quads, 0.5)
        for j, q in enumerate(quads):
            cv2.polylines(img, [np.round(q).astype(np.int32)], True, (0, 255, 0) if j in hit else (0, 255, 255), 2)
        for b in found:
            cv2.polylines(img, [np.round(b).astype(np.int32)], True, (0, 0, 255), 2)
        out = os.path.join(HERE, "out/folds", f"draw_{name}_f{fold}_{photo.stem}.jpg")
        cv2.imwrite(out, cv2.resize(img, (min(1400, img.shape[1]), round(img.shape[0] * min(1400, img.shape[1]) / img.shape[1]))))
        print(out, len(quads), "labels", len(hit), "hit at 0.5", len(found), "found")


if __name__ == "__main__":
    os.makedirs(os.path.join(HERE, "out/folds"), exist_ok=True)
    main(sys.argv[1:])
