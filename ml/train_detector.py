"""Train our own spine detector (no AGPL code or weights): MobileNetV3 (torchvision, BSD-3) + a small dense head.

Data: Zenodo Book Spine Dataset (10.5281/zenodo.21755243, CC BY 4.0), train split only, the val split only measures;
plus drawn shelves of thin look-alike books (fake_shelves.py) and our own shelf photos (own_photos.py), when they are there.
Each cell near the middle of a book predicts its distances to the four sides and the angle. The exported network
returns (1, 6, cells): cx, cy, w, h, score, angle in radians, in input pixels.

Run: .venv/bin/python train_detector.py <minutes> [start.pt]   -> models/own/detector.pt, detector.onnx
OUT=<folder> writes elsewhere. HOLD=<stem,stem> leaves own photos out, to measure on photos the network never saw.
"""
import math
import os
import random
import sys
import time
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
import torchvision

from fake_shelves import shelf
from own_photos import labelled, read_labels

HERE = Path(__file__).resolve().parent
DATA = Path("/tmp/opencode/zenodo/x/obbdatasetxuanzhuan")
OUT = Path(os.environ.get("OUT", HERE / "models/own"))
HOLD = set(filter(None, os.environ.get("HOLD", "").split(",")))
# Share of the examples drawn, and taken from our own photos.
FAKE, OWN = 0.2, 0.4
# Long side of a photo in the training picture, in pixels (log-uniform). The network reads photos at the size they are
# read at (detect.py SIZE): SCALE=900,2000 trains for a 1536 input.
SCALE = tuple(float(v) for v in os.environ.get("SCALE", "600,1350").split(","))
CROP, STRIDE, BATCH = 704, 8, 4
MEAN, STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)


def block(i, o, k=3, s=1):
    return nn.Sequential(nn.Conv2d(i, i, k, s, k // 2, groups=i, bias=False), nn.BatchNorm2d(i),
                         nn.Conv2d(i, o, 1, bias=False), nn.BatchNorm2d(o), nn.Hardswish())


class Detector(nn.Module):
    def __init__(self, width=96, pretrained=True):
        super().__init__()
        weights = "IMAGENET1K_V2" if pretrained else None
        self.body = torchvision.models.mobilenet_v3_large(weights=weights).features
        self.side = nn.ModuleList(nn.Conv2d(c, width, 1) for c in (24, 40, 112, 960))
        # Long spines need to be seen whole: wide kernels on the coarse maps.
        self.wide = nn.Sequential(block(width, width, 9), block(width, width, 9))
        self.mix16 = nn.Sequential(block(width, width, 7), block(width, width, 7))
        self.fine = block(width, width, 3, 2)
        self.mix8 = nn.Sequential(block(width, width, 5), block(width, width, 5))
        self.score = nn.Sequential(block(width, width, 5), nn.Conv2d(width, 1, 1))
        self.shape = nn.Sequential(block(width, width, 5), block(width, width, 5), nn.Conv2d(width, 6, 1))
        nn.init.constant_(self.score[-1].bias, -3.0)
        self.register_buffer("mean", torch.tensor(MEAN).view(1, 3, 1, 1))
        self.register_buffer("std", torch.tensor(STD).view(1, 3, 1, 1))

    def forward(self, x):
        """RGB in 0..1. Returns the score logit (B,1,H,W), the 4 distances in pixels, and (cos, sin) of twice the angle."""
        x = (x - self.mean) / self.std
        maps = []
        for i, layer in enumerate(self.body):
            x = layer(x)
            if i in (3, 6, 12, 16):
                maps.append(x)
        s4, s8, s16, s32 = (conv(m) for conv, m in zip(self.side, maps))
        x = self.wide(s32)
        x = self.mix16(s16 + F.interpolate(x, scale_factor=2.0, mode="nearest"))
        x = self.mix8(s8 + self.fine(s4) + F.interpolate(x, scale_factor=2.0, mode="nearest"))
        shape = self.shape(x)
        # Two distances along the book, two across: they start near typical sizes.
        start = torch.tensor([math.log(150.0)] * 2 + [math.log(16.0)] * 2).view(1, 4, 1, 1)
        dist = torch.exp((shape[:, :4] + start).clamp(-1, 7.5))
        turn = shape[:, 4:]
        return self.score(x), dist, turn / (turn.pow(2).sum(1, keepdim=True) + 1e-6).sqrt()


class Exported(nn.Module):
    """Adds the decoding: (1, 6, cells) as cx, cy, w, h, score, angle."""

    def __init__(self, net, size):
        super().__init__()
        self.net = net
        c = (torch.arange(size // STRIDE) + 0.5) * STRIDE
        self.register_buffer("gx", c.view(1, 1, -1).expand(1, len(c), len(c)).clone())
        self.register_buffer("gy", c.view(1, -1, 1).expand(1, len(c), len(c)).clone())

    def forward(self, images):
        score, d, turn = self.net(images)
        angle = torch.atan2(turn[:, 1], turn[:, 0]) / 2
        angle = torch.where(angle < -math.pi / 4, angle + math.pi, angle)  # same range as long_box()
        along, across = (d[:, 1] - d[:, 0]) / 2, (d[:, 3] - d[:, 2]) / 2
        c, s = torch.cos(angle), torch.sin(angle)
        out = torch.stack([self.gx + along * c - across * s, self.gy + along * s + across * c,
                           d[:, 0] + d[:, 1], d[:, 2] + d[:, 3], torch.sigmoid(score[:, 0]), angle], 1)
        return out.flatten(2)


def read_quads(path, w, h):
    rows = [l.split() for l in open(path)]
    return [np.array(r[1:], float).reshape(4, 2) * [w, h] for r in rows if len(r) == 9]


def long_box(points):
    """cx, cy, long side, short side, angle of the long side in radians, always between -45 and 135 degrees: a turn of
    180 degrees swaps the ends, so both ways of writing one angle would give the network opposite distances to learn.
    The jump sits on the diagonal, where books are rare."""
    (cx, cy), (w, h), a = cv2.minAreaRect(np.asarray(points, np.float32))
    if w < h:
        w, h, a = h, w, a + 90
    return cx, cy, w, h, math.radians((a + 45) % 180 - 45)


class Shelves(torch.utils.data.Dataset):
    def __init__(self):
        self.files = sorted((DATA / "images/train").glob("*.jpg"))
        self.own = [pair for pair in labelled() if pair[0].stem not in HOLD]

    def __len__(self):
        return len(self.files) * 1000

    def __getitem__(self, i):
        rng = random.Random()
        path = self.files[i % len(self.files)]
        pick, ignored = rng.random(), []
        fake = pick < FAKE
        if fake:
            img, quads = shelf(rng)
            H, W = img.shape[:2]
        elif self.own and pick < FAKE + OWN:
            photo, label = rng.choice(self.own)
            img = cv2.imread(str(photo))
            H, W = img.shape[:2]
            quads, ignored, _ = read_labels(label)
        else:
            img = cv2.imread(str(path))
            H, W = img.shape[:2]
            quads = read_quads(DATA / "labels/train" / f"{path.stem}.txt", W, H)
        boxes = [long_box(q) for q in quads]
        # Which way the books stand on this photo, so they can be made thinner (comics) without being shortened.
        lean = 0.5 * math.atan2(sum(math.sin(2 * b[4]) for b in boxes), sum(math.cos(2 * b[4]) for b in boxes))
        thin = rng.uniform(0.25, 1.0) if rng.random() < 0.65 and not fake else 1.0
        size = math.exp(rng.uniform(math.log(SCALE[0]), math.log(SCALE[1]))) / max(W, H)
        turn = rng.choice([0, 90, 180, 270]) - (math.degrees(lean) if rng.random() < 0.8 else 0) + rng.gauss(0, 6)
        c, s = math.cos(lean), math.sin(lean)
        upright = np.array([[c, s], [-s, c]])
        squeeze = np.diag([size * (-1 if rng.random() < 0.3 else 1), size * thin])
        t = math.radians(turn) + lean
        rot = np.array([[math.cos(t), -math.sin(t)], [math.sin(t), math.cos(t)]])
        A = rot @ squeeze @ upright
        focus = np.array(rng.choice(boxes)[:2]) if boxes else np.array([W / 2, H / 2])
        where = np.array([rng.uniform(0.15, 0.85) * CROP, rng.uniform(0.15, 0.85) * CROP])
        M = np.column_stack([A, where - A @ focus])
        shrink = size < 0.7
        if shrink:
            img = cv2.GaussianBlur(img, (0, 0), 0.35 / size)
        grey = rng.choice([114, 114, 0, 200])
        out = cv2.warpAffine(img, M, (CROP, CROP), flags=cv2.INTER_LINEAR, borderValue=(grey,) * 3)
        frame = np.array([[0, 0], [CROP, 0], [CROP, CROP], [0, CROP]], np.float32)
        kept = []
        for q in quads:
            p = (q @ A.T + M[:, 2]).astype(np.float32)
            area = cv2.contourArea(p)
            inside, poly = cv2.intersectConvexConvex(p, frame)
            if inside < 60:
                continue
            kept.append((*long_box(poly.reshape(-1, 2)), inside > 0.3 * area))
        out = self.colours(out, rng)
        x = torch.from_numpy(cv2.cvtColor(out, cv2.COLOR_BGR2RGB)).permute(2, 0, 1).float() / 255
        hidden = np.zeros((CROP, CROP), np.uint8)
        for q in ignored:
            cv2.fillConvexPoly(hidden, np.round(q @ A.T + M[:, 2]).astype(np.int32), 1)
        return (x, *targets(kept, hidden[STRIDE // 2::STRIDE, STRIDE // 2::STRIDE] > 0))

    @staticmethod
    def colours(img, rng):
        f = img.astype(np.float32)
        f = (f - 128) * rng.uniform(0.6, 1.35) + 128 + rng.uniform(-45, 35)
        f *= np.array([rng.uniform(0.85, 1.15) for _ in range(3)], np.float32)
        if rng.random() < 0.15:
            f = np.repeat(f.mean(2, keepdims=True), 3, 2)
        if rng.random() < 0.3:
            ramp = np.linspace(rng.uniform(0.5, 1), rng.uniform(0.5, 1), CROP, dtype=np.float32)
            f *= ramp[None, :, None] if rng.random() < 0.5 else ramp[:, None, None]
        if rng.random() < 0.35:
            f = cv2.GaussianBlur(f, (0, 0), rng.uniform(0.4, 1.6))
        if rng.random() < 0.3:
            f = f + np.random.default_rng(rng.getrandbits(32)).normal(0, rng.uniform(2, 10), f.shape).astype(np.float32)
        return np.clip(f, 0, 255).astype(np.uint8)


def targets(boxes, hidden=None):
    n = CROP // STRIDE
    g = (np.arange(n) + 0.5) * STRIDE
    gx, gy = np.meshgrid(g, g)
    state = np.zeros((n, n), np.float32)  # 0 background, 1 book, -1 not counted
    best = np.full((n, n), 9.0, np.float32)
    dist = np.zeros((4, n, n), np.float32)
    turn = np.zeros((2, n, n), np.float32)
    for cx, cy, w, h, a, good in boxes:
        c, s = math.cos(a), math.sin(a)
        x, y = (gx - cx) * c + (gy - cy) * s, -(gx - cx) * s + (gy - cy) * c
        inside = (abs(x) < w / 2) & (abs(y) < h / 2)
        core = inside & (abs(x) < 0.38 * w) & (abs(y) < max(0.27 * h, STRIDE * 0.55))
        state[inside & (state == 0)] = -1
        if not good:
            continue
        near = core & (abs(y) / h < best)
        best[near] = (abs(y) / h)[near]
        state[near] = 1
        for k, d in enumerate((w / 2 + x, w / 2 - x, h / 2 + y, h / 2 - y)):
            dist[k][near] = d[near]
        turn[0][near], turn[1][near] = math.cos(2 * a), math.sin(2 * a)
    if hidden is not None:
        state[hidden & (state == 0)] = -1
    return torch.from_numpy(state), torch.from_numpy(dist), torch.from_numpy(turn)


def loss_of(net, x, state, dist, turn):
    logit, d, t = net(x)
    logit = logit[:, 0]
    pos = state == 1
    d, g = d.permute(0, 2, 3, 1)[pos], dist.permute(0, 2, 3, 1)[pos].clamp(min=0.5)
    inter = (torch.min(d[:, 0], g[:, 0]) + torch.min(d[:, 1], g[:, 1])) * (torch.min(d[:, 2], g[:, 2]) + torch.min(d[:, 3], g[:, 3]))
    union = d[:, :2].sum(1) * d[:, 2:].sum(1) + g[:, :2].sum(1) * g[:, 2:].sum(1) - inter
    iou = inter / union
    e = (t.permute(0, 2, 3, 1)[pos] - turn.permute(0, 2, 3, 1)[pos]).abs().sum(1)
    # A small error of angle matters more on a long thin book.
    slim = (g[:, :2].sum(1) / g[:, 2:].sum(1)).clamp(1, 12)
    goal = torch.zeros_like(logit)
    goal[pos] = (iou.detach() * (1 - (e.detach() * slim / 4).clamp(max=0.8))).clamp(min=0.1)
    p = torch.sigmoid(logit)
    focal = F.binary_cross_entropy_with_logits(logit, goal, reduction="none") * (goal - p).abs().pow(2)
    n = max(1, int(pos.sum()))
    parts = (focal[state >= 0].sum() / n * 2, -torch.log(iou.clamp(min=1e-4)).sum() / n, (e * slim.sqrt()).sum() / n)
    return sum(parts), [float(v.detach()) for v in parts]


def export(net, path, size):
    model = Exported(net, size).eval()
    torch.onnx.export(model, torch.zeros(1, 3, size, size), str(path), dynamo=False, opset_version=17,
                      input_names=["images"], output_names=["boxes"])


def main():
    minutes = float(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(8)
    net = Detector()
    # A network that already finds books is only adjusted.
    top = 7e-4 if len(sys.argv) > 2 else 2e-3
    if len(sys.argv) > 2:
        net.load_state_dict(torch.load(sys.argv[2], weights_only=True))
    net = net.to(memory_format=torch.channels_last).train()
    # The first layers (edges, colours) stay as pretrained: faster on a processor.
    for layer in net.body[:4]:
        layer.requires_grad_(False)
    average = {k: v.detach().clone() for k, v in net.state_dict().items()}
    body = [p for p in net.body.parameters() if p.requires_grad]
    rest = [p for n, p in net.named_parameters() if not n.startswith("body.")]
    opt = torch.optim.AdamW([{"params": body, "k": 0.3}, {"params": rest, "k": 1.0}], lr=1e-3, weight_decay=0.02)
    loader = torch.utils.data.DataLoader(Shelves(), BATCH, shuffle=True, num_workers=3, drop_last=True,
                                         worker_init_fn=lambda _: cv2.setNumThreads(1))
    begin = said = saved = time.time()
    seen = []
    for step, batch in enumerate(loader, 1):
        done = (time.time() - begin) / (minutes * 60)
        if done >= 1:
            break
        for group in opt.param_groups:
            group["lr"] = top * group["k"] * min(1, step / 100) * (0.02 + 0.98 * (1 + math.cos(math.pi * done)) / 2)
        # The statistics of the pretrained layers are kept: the batches are small.
        for m in net.body.modules():
            if isinstance(m, nn.BatchNorm2d):
                m.eval()
        loss, parts = loss_of(net, batch[0].contiguous(memory_format=torch.channels_last), *batch[1:])
        opt.zero_grad(set_to_none=True)
        loss.backward()
        nn.utils.clip_grad_norm_(body + rest, 5)
        opt.step()
        keep = min(0.998, step / (step + 20))
        with torch.no_grad():
            for k, v in net.state_dict().items():
                average[k].lerp_(v, 1 - keep) if v.is_floating_point() else average[k].copy_(v)
        seen.append(parts)
        if time.time() - said > 30:
            said = time.time()
            print(f"{(said - begin) / 60:.1f} of {minutes:.0f} min, step {step}: score, box, angle =", np.mean(seen, 0).round(3), flush=True)
            seen = []
        if time.time() - saved > 300:
            saved = time.time()
            torch.save(average, OUT / "detector.pt")
    torch.save(average, OUT / "detector.pt")
    net.load_state_dict(average)
    export(net.to(memory_format=torch.contiguous_format), OUT / "detector.onnx", 1024)
    print("saved after", step, "steps", flush=True)


if __name__ == "__main__":
    main()
