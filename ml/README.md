# Spine model test

Compares two ways to read a shelf photo: the reader of the app (Tesseract.js) and StairsCutter (finds the spines) + PP-OCRv5 (reads them).
Nothing here is shipped with the app. Weights, photos and results are git-ignored.

## File formats

- `truth.csv`: `photo,position,title,volume,author,publisher`, one row per spine, left to right. `photo` is the file name in `photos/`, `volume` may be empty.
- `out/<reader>/<photo stem>.json`: `{"photo": "tintin.jpg", "ms": 1234, "spines": [{"title": "...", "volume": 3 or null, "lines": ["..."], "quad": [[x, y], ...4 points, pixels of the photo] or null}]}`, spines left to right.
  `<reader>` is `tesseract` or `models`.
- `detect.py`: `detect(image_bgr, conf=0.25) -> list[dict]`, each `{"quad": float array 4x2 in photo pixels, "score": float}`, left to right.
