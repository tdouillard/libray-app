"""Exports trained weights (detector.pt) at another input size: the network is fully convolutional, the grid of the
decoding is baked in the export. The same weights at 1280 or 1536 see the spines at a bigger scale.

    python export_size.py <detector.pt> <size> <out.onnx>
Then detect.py needs SIZE = <size> (CFG for eval_folds.py, or the constant in spineDetector.ts).
"""
import sys
from pathlib import Path

import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from train_detector import Detector, export  # noqa: E402


def main(args):
    weights, size, out = args[0], int(args[1]), args[2]
    net = Detector(pretrained=False)
    net.load_state_dict(torch.load(weights, weights_only=True, map_location="cpu"))
    export(net.eval().to(memory_format=torch.contiguous_format), out, size)
    print("exported", out, size)


if __name__ == "__main__":
    main(sys.argv[1:])
