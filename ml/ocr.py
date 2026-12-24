"""PP-OCRv5 text detection and recognition with onnxruntime + numpy + cv2 only."""
import json
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

HERE = Path(__file__).resolve().parent
DET_PATH = HERE / "models/ppocr/PP-OCRv5_mobile_det.onnx"
REC_PATH = HERE / "models/ppocr/latin_PP-OCRv5_mobile_rec.onnx"
DICT_PATH = HERE / "models/ppocr/latin_PP-OCRv5_mobile_rec.dict.json"

# ImageNet stats, applied to BGR channels in this order (as PaddleOCR does)
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)

SHORT_SIDE = 160
MAX_SIDE = 3840
MIN_WIDTH = 320
SPACE_HINT = 0.2

_det = None
_rec = None
_table = None  # CTC class index -> character


def _session(path):
    return ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])


def find_lines(img_bgr):
    """Text boxes (x0, y0, x1, y1) of an image, in image pixels."""
    global _det
    if _det is None:
        _det = _session(DET_PATH)

    h0, w0 = img_bgr.shape[:2]
    # Spines are long and thin: scale on the short side, or the letters become too small. H and W are multiples of 32
    scale = min(SHORT_SIDE / min(h0, w0), MAX_SIDE / max(h0, w0))
    H = max(32, int(round(h0 * scale / 32)) * 32)
    W = max(32, int(round(w0 * scale / 32)) * 32)
    sx, sy = W / w0, H / h0

    img = cv2.resize(img_bgr, (W, H)).astype(np.float32) / 255.0
    img = (img - MEAN) / STD
    x = img.transpose(2, 0, 1)[None].astype(np.float32)
    prob = _det.run(None, {_det.get_inputs()[0].name: x})[0][0, 0]

    # Binarise the probability map and find the text regions
    mask = (prob > 0.3).astype(np.uint8) * 255
    # Spines are straightened first, so level boxes are enough (and easy to port to the browser)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)

    boxes = []
    for k in range(1, count):
        x, y, w, h = stats[k, :4]
        if min(w, h) < 3:
            continue
        # Mean probability inside the region; weak regions are dropped
        if prob[y:y + h, x:x + w][labels[y:y + h, x:x + w] == k].mean() < 0.6:
            continue
        # Unclip: grow each side by area * 1.5 / perimeter
        d = w * h * 1.5 / (2 * (w + h))
        boxes.append(((x - d) / sx, (y - d) / sy, (x + w + d) / sx, (y + h + d) / sy))
    return boxes


def _load_rec():
    global _rec, _table
    if _rec is None:
        _rec = _session(REC_PATH)
        chars = json.loads(DICT_PATH.read_text(encoding="utf-8"))
        # class 0 = blank, classes 1..836 = dict, last class (837) = space
        _table = [""] + chars + [" "]


def read_line(img_bgr):
    """Read one text line image. Returns (text, mean confidence of kept characters)."""
    _load_rec()
    h, w = img_bgr.shape[:2]
    new_w = max(1, int(round(w * 48 / h)))
    img = cv2.resize(img_bgr, (new_w, 48)).astype(np.float32) / 255.0
    img = (img - 0.5) / 0.5
    if new_w < MIN_WIDTH:  # the model was trained on padded lines: a single digit is not read without it
        img = np.pad(img, ((0, 0), (0, MIN_WIDTH - new_w), (0, 0)))
    x = img.transpose(2, 0, 1)[None].astype(np.float32)
    out = _rec.run(None, {_rec.get_inputs()[0].name: x})[0][0]  # [T, 838]

    # Greedy CTC decode: take the best class per step, drop repeats and blanks
    best = out.argmax(axis=1)
    probs = out.max(axis=1)
    chars, kept, prev, space = [], [], 0, 0.0
    for k, p, hint in zip(best, probs, out[:, -1]):
        if k != 0 and k != prev:
            # Tight capitals ("HOKAHEY"): the network only hints at the space, but never inside a word.
            if space > SPACE_HINT and chars and chars[-1] != " " and _table[k] != " ":
                chars.append(" ")
            chars.append(_table[k])
            kept.append(p)
            space = 0.0
        elif k == 0:
            space = max(space, hint)
        prev = k
    if not kept:
        return "", 0.0
    return "".join(chars), float(np.mean(kept))
