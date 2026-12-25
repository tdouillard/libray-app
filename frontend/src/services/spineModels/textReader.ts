/**
 * Finds the text lines of a spine and reads them. Port of ml/ocr.py (PP-OCRv5 detection and recognition), which is the
 * measured reference. Pure logic apart from the network calls, no DOM.
 */
import type { Matrix, Picture, Pixels, RunModel, Tensor, TextBox } from "./types";

const SHORT_SIDE = 160;
const MAX_SIDE = 3840;
const MIN_WIDTH = 320;
const LINE_HEIGHT = 48;
/** Chance of a space, between two letters, from which one is written although "nothing" is likelier. */
const SPACE_HINT = 0.2;
const THRESHOLD = 0.3;
const MIN_REGION_MEAN = 0.6;
const MIN_REGION_SIDE = 3;
/** ImageNet stats for the detector, applied to B, G, R in this order (as PaddleOCR does). */
const DET_MEAN = [0.485, 0.456, 0.406];
const DET_STD = [0.229, 0.224, 0.225];
/** The reader maps [0, 1] to [-1, 1]. */
const REC_MEAN = [0.5, 0.5, 0.5];
const REC_STD = [0.5, 0.5, 0.5];

/** A connected region of the probability map, with its bounds (inclusive) and probability sum. */
interface Region {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  sum: number;
  count: number;
}

/** Text boxes of a picture, in its pixels. */
export async function findLines(picture: Picture, run: RunModel): Promise<TextBox[]> {
  const w0 = picture.width;
  const h0 = picture.height;
  // Spines are long and thin: scale on the short side, or the letters become too small. Sides are multiples of 32.
  const scale = Math.min(SHORT_SIDE / Math.min(w0, h0), MAX_SIDE / Math.max(w0, h0));
  const W = Math.max(32, Math.round((w0 * scale) / 32) * 32);
  const H = Math.max(32, Math.round((h0 * scale) / 32) * 32);
  const sx = W / w0;
  const sy = H / h0;

  const pixels = picture.cut([sx, 0, 0, sy, 0, 0], W, H);
  const output = await run(toTensor(pixels, W, DET_MEAN, DET_STD));
  const regions = components(output.data, W, H);

  const boxes: TextBox[] = [];
  for (const region of regions) {
    const w = region.maxX - region.minX + 1;
    const h = region.maxY - region.minY + 1;
    if (Math.min(w, h) < MIN_REGION_SIDE) continue;
    if (region.sum / region.count < MIN_REGION_MEAN) continue;
    // Unclip: grow each side by area * 1.5 / perimeter
    const d = (w * h * 1.5) / (2 * (w + h));
    boxes.push({
      x0: (region.minX - d) / sx,
      y0: (region.minY - d) / sy,
      x1: (region.maxX + 1 + d) / sx,
      y1: (region.maxY + 1 + d) / sy,
    });
  }
  return boxes;
}

/** Reads one text line of the picture. `upsideDown` turns the box by 180 degrees first. */
export async function readLine(
  picture: Picture,
  box: TextBox,
  upsideDown: boolean,
  run: RunModel,
  dict: string[],
): Promise<{ text: string; confidence: number }> {
  const w = Math.max(1, box.x1 - box.x0);
  const h = Math.max(1, box.y1 - box.y0);
  const scale = LINE_HEIGHT / h;
  const width = Math.max(1, Math.round(w * scale));
  // One matrix cuts the box, scales it to the line height and turns it when it is upside down
  const matrix: Matrix = upsideDown
    ? [-scale, 0, 0, -scale, scale * box.x1, scale * box.y1]
    : [scale, 0, 0, scale, -scale * box.x0, -scale * box.y0];
  const pixels = picture.cut(matrix, width, LINE_HEIGHT);
  // The model was trained on padded lines: a single digit is not read without the padding
  const output = await run(toTensor(pixels, Math.max(MIN_WIDTH, width), REC_MEAN, REC_STD));
  return decodeCtc(output, dict);
}

/**
 * Greedy CTC decoding of a [1, T, classes] output: the best class of each step, without blanks and repeats.
 * Class 0 is blank, classes 1..dict.length are dict[k - 1], the last class is a space.
 */
export function decodeCtc(output: Tensor, dict: string[]): { text: string; confidence: number } {
  const steps = output.dims[1];
  const classes = output.dims[2];
  if (classes !== dict.length + 2) throw new Error(`text reader has ${classes} classes for a dict of ${dict.length}`);
  const table = ["", ...dict, " "];

  let text = "";
  let total = 0;
  let kept = 0;
  let previous = 0;
  let space = 0;
  for (let t = 0; t < steps; t += 1) {
    let best = 0;
    let bestValue = -Infinity;
    for (let c = 0; c < classes; c += 1) {
      const value = output.data[t * classes + c];
      if (value > bestValue) {
        best = c;
        bestValue = value;
      }
    }
    // A repeat only counts as a new letter after a blank, so "a a" is written with a blank between the two a's
    if (best !== 0 && best !== previous) {
      // Tight capitals ("HOKAHEY"): the network only hints at the space, but never inside a word
      if (space > SPACE_HINT && text && !text.endsWith(" ") && table[best] !== " ") text += " ";
      text += table[best];
      total += bestValue;
      kept += 1;
      space = 0;
    } else if (best === 0) {
      space = Math.max(space, output.data[t * classes + classes - 1]);
    }
    previous = best;
  }
  return kept ? { text, confidence: total / kept } : { text: "", confidence: 0 };
}

/** Writes the pixels as a [1, 3, height, width] tensor: channels B, G, R, normalised with mean and std. */
export function toTensor(pixels: Pixels, width: number, mean: number[], std: number[]): Tensor {
  const { height, data } = pixels;
  const plane = height * width;
  // Columns right of the picture stay 0: the padding, which is zero once normalised
  const out = new Float32Array(3 * plane);
  // The normalised value of each byte, per channel: looked up instead of divided and subtracted for every pixel.
  const [blue, green, red] = [0, 1, 2].map((c) => {
    const values = new Float32Array(256);
    for (let byte = 0; byte < 256; byte += 1) values[byte] = (byte / 255 - mean[c]) / std[c];
    return values;
  });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < pixels.width; x += 1) {
      // RGBA bytes of the pixel: red at 0, green at 1, blue at 2
      const p = (y * pixels.width + x) * 4;
      const o = y * width + x;
      out[o] = blue[data[p + 2]];
      out[plane + o] = green[data[p + 1]];
      out[2 * plane + o] = red[data[p]];
    }
  }
  return { data: out, dims: [1, 3, height, width] };
}

/** 8-connected regions of the pixels above the threshold, in the order of their first pixel. */
function components(prob: ArrayLike<number>, width: number, height: number): Region[] {
  // Flood fill with an explicit stack (no recursion); `seen` marks pixels already in a region
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  const regions: Region[] = [];
  for (let start = 0; start < width * height; start += 1) {
    if (seen[start] || !(prob[start] > THRESHOLD)) continue;
    const region: Region = { minX: width, minY: height, maxX: -1, maxY: -1, sum: 0, count: 0 };
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const p = stack.pop() as number;
      const x = p % width;
      const y = (p - x) / width;
      region.minX = Math.min(region.minX, x);
      region.minY = Math.min(region.minY, y);
      region.maxX = Math.max(region.maxX, x);
      region.maxY = Math.max(region.maxY, y);
      region.sum += prob[p];
      region.count += 1;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const q = ny * width + nx;
          if (!seen[q] && prob[q] > THRESHOLD) {
            seen[q] = 1;
            stack.push(q);
          }
        }
      }
    }
    regions.push(region);
  }
  return regions;
}
