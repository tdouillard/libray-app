# Shelf reader: networks and tests

How the networks of the shelf reader (`frontend/src/services/spineModels/`) are made and measured. This folder is not shipped with the app.
Weights, photos and results are git-ignored. The Python code is the reference; the TypeScript is a port that gives the same boxes.

## How a photo is read

1. `detect.py`: the spine network answers for every 8 x 8 pixel cell. The cells of one book are combined into one box (line fitted through them, ends taken from the outer cells); boxes few cells agree on, or that lie across several books, are dropped.
2. `read_shelf.py` + `ocr.py`: each spine is straightened, its text found and read (PP-OCRv5), both ways up until one way wins. Two thin volumes read as one spine (same author or series written twice, one above the other) are cut apart.
3. The app searches the text in the BnF (`shelfSearch.ts`).

## Run it

Needs `onnxruntime`, `opencv-python-headless` and `numpy`; training also needs `torch`, `torchvision`, `onnx` and `pillow`.

- `python train_detector.py <minutes> [start.pt]`: trains the spine network on the train split of the [Book Spine Dataset](https://doi.org/10.5281/zenodo.21755243) (CC BY 4.0) on our own photos (`photos/own/`, labelled in `own_labels/`, see `own_photos.py`) and on drawn shelves (`fake_shelves.py`). About 45 minutes on 8 processor cores. `HOLD=<photo,photo>` keeps photos out of the training, to test on them.
- `python shrink.py in.onnx ../frontend/public/models/spines.onnx`: half-size weights for the download. Bump `MODEL_CACHE` in `modelFiles.ts` when a network changes.
- `python eval_detection.py`: the detector against the val split.
- `python eval_own.py [--boxes | --truth]`: our own photos: spines found, titles read, and spines where only the author is read. `--truth` reads the labelled boxes: what the text reader alone misses.
- `python read_shelf.py [photos]`, then `python score.py [--details]`: text read against `truth.csv`.
- `node run_phone.mjs <photo>`: the built app on a simulated phone, with a made-up account: time, screenshots, list to validate. Never contacts the real library.
- `npx vite-node ml/replay_match.ts <folder> [--details]` (from the root): the matching alone, on texts already read. Counts the books selected right, selected wrong, left to choose and not found. Catalogue answers are cached in the folder, so two versions of the matching are compared on the same answers. Run it before and after a change of the search or the ranking.

`DETECTOR=stairscutter` compares with [StairsCutter](https://huggingface.co/amih/stairscutter), whose weights are AGPL-3.0: never ship them.

`truth.csv` was written by reading the photos (by an AI model, not checked by a person), and the reader was debugged on these same photos: expect lower scores on other shelves.

## File formats

- `truth.csv`: `photo,position,title,volume,author,publisher`, one row per spine, left to right. `photo` is the file name in `photos/`, `volume` may be empty.
- `out/<reader>/<photo stem>.json`: `{"photo": "tintin.jpg", "ms": 1234, "spines": [{"title": "...", "volume": 3 or null, "lines": ["..."], "quad": [[x, y], ...4 points, pixels of the photo] or null}]}`, spines left to right.
