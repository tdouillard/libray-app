"""Hand-made labels of our own shelf photos (own_labels/*.txt): where every spine is, and its title and author.

One line per book: `H x0 top0 bottom0 x1 top1 bottom1 | title | author` for a book lying flat (its left and right ends), or
`V y0 left0 right0 y1 left1 right1 | title | author` for a standing one (its top and bottom ends). `?` = the title cannot be
read on the photo. `I x0 y0 x1 y1`: books there are cut or illegible, neither book nor background. `scale s` multiplies
every number below it.
"""
import os
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
LABELS = HERE / "own_labels"
PHOTOS = Path(os.environ.get("OWN_PHOTOS", HERE / "photos/own"))


def read_labels(path):
    """(quads, ignored rectangles as quads, [(title or None, author)]) of a photo, in its pixels."""
    quads, ignored, texts, scale = [], [], [], 1.0
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        place, *text = [part.strip() for part in line.split("|")]
        kind, *numbers = place.split()
        v = [float(n) * scale for n in numbers]
        if kind == "scale":
            scale = float(numbers[0])
        elif kind == "I":
            ignored.append(np.array([[v[0], v[1]], [v[2], v[1]], [v[2], v[3]], [v[0], v[3]]]))
        else:
            a0, low0, high0, a1, low1, high1 = v
            quad = np.array([[a0, low0], [a1, low1], [a1, high1], [a0, high0]])
            quads.append(quad if kind == "H" else quad[:, ::-1].copy())
            title, author = (text + ["", ""])[:2]
            texts.append((None if title in ("", "?") else title, author))
    return quads, ignored, texts


def labelled():
    """(photo path, label path) of every labelled photo that is on this computer."""
    return [(PHOTOS / f"{p.stem}.jpg", p) for p in sorted(LABELS.glob("*.txt")) if (PHOTOS / f"{p.stem}.jpg").exists()]
