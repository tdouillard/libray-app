# Networks of the shelf reader

They run in the browser of the user, photos never leave the device. How they are made and measured: `ml/README.md` in the repository.

| File | What it does | Origin |
|---|---|---|
| `spines.onnx` | finds the books on the photo | trained for this app (`ml/train_detector.py`) on the [Book Spine Dataset](https://doi.org/10.5281/zenodo.21755243) (CC BY 4.0), our own shelf photos and drawn shelves, starting from the MobileNetV3 weights of torchvision (BSD-3-Clause) |
| `text-detector.onnx`, `text-reader.onnx`, `text-reader.dict.json` | find and read the text | PP-OCRv5 mobile by the PaddleOCR authors (Apache-2.0, see `LICENSE-APACHE-2.0.txt`), converted to ONNX by [nakamura196](https://huggingface.co/nakamura196/ppocrv5-mobile-web-onnx). Changed here: weights stored as 16-bit floats (`ml/shrink.py`) |
