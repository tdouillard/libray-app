"""Exports trained weights for the spine network.

    python export_size.py <detector.pt> <size> <out.onnx>      one input size, grid baked in (static)
    python export_size.py <detector.pt> dynamic <out.onnx>     any input size that is a multiple of 32, one file

The network is fully convolutional: the same weights see a photo at 1024 or at 1536. The grid of the decoding is
computed from the input in the dynamic file, so one file serves every size (a second download would not be
acceptable). detect.py and spineDetector.ts take the size from the input they give.
"""
import sys
from pathlib import Path

import torch
import torch.nn as nn

sys.path.insert(0, str(Path(__file__).resolve().parent))
from train_detector import STRIDE, Detector, export  # noqa: E402


class ExportedAny(nn.Module):
    """Same output as train_detector.Exported, with the grid taken from the input's shape."""

    def __init__(self, net):
        super().__init__()
        self.net = net

    def forward(self, images):
        score, d, turn = self.net(images)
        h, w = score.shape[2], score.shape[3]
        gx = ((torch.arange(w, dtype=torch.float32) + 0.5) * STRIDE).view(1, 1, w).expand(1, h, w)
        gy = ((torch.arange(h, dtype=torch.float32) + 0.5) * STRIDE).view(1, h, 1).expand(1, h, w)
        angle = torch.atan2(turn[:, 1], turn[:, 0]) / 2
        angle = torch.where(angle < -3.141592653589793 / 4, angle + 3.141592653589793, angle)
        along, across = (d[:, 1] - d[:, 0]) / 2, (d[:, 3] - d[:, 2]) / 2
        c, s = torch.cos(angle), torch.sin(angle)
        out = torch.stack([gx + along * c - across * s, gy + along * s + across * c,
                           d[:, 0] + d[:, 1], d[:, 2] + d[:, 3], torch.sigmoid(score[:, 0]), angle], 1)
        return out.flatten(2)


def export_dynamic(net, path):
    model = ExportedAny(net).eval()
    torch.onnx.export(model, torch.zeros(1, 3, 1024, 1024), str(path), dynamo=False, opset_version=17,
                      input_names=["images"], output_names=["boxes"],
                      dynamic_axes={"images": {2: "height", 3: "width"}, "boxes": {2: "cells"}})


def main(args):
    weights, size, out = args[0], args[1], args[2]
    net = Detector(pretrained=False)
    net.load_state_dict(torch.load(weights, weights_only=True, map_location="cpu"))
    net = net.eval().to(memory_format=torch.contiguous_format)
    if size == "dynamic":
        export_dynamic(net, out)
    else:
        export(net, out, int(size))
    print("exported", out, size)


if __name__ == "__main__":
    main(sys.argv[1:])
