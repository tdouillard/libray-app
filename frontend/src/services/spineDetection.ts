/**
 * Finds the spines on a shelf photo. Pure logic, no DOM. The photo is turned so that the spines lie flat (text
 * left to right or upside down): two neighbouring books are then separated by a long, nearly horizontal line.
 */

/** RGB(A) pixels, row by row. */
export interface PixelImage {
  width: number;
  height: number;
  data: ArrayLike<number>;
  stride: 3 | 4;
}

/** A nearly horizontal line, by its height at the left and right ends of the searched range. */
export interface Edge {
  left: number;
  right: number;
  /** Share of the line that lies on an edge, 0 to 1. */
  score: number;
}

/** The area between two edges, in the pixels of the image given to `findSpines`. */
export interface SpineBand {
  x0: number;
  x1: number;
  /** Top line at x0 and x1, bottom line at x0 and x1. */
  top: [number, number];
  bottom: [number, number];
}

const SAMPLES = 96;
/** Books lean and the camera is rarely straight: slope of the searched lines, as a share of their length. */
const MAX_SLOPE = 0.14;
const MIN_EDGE = 10;

const contrasts = new WeakMap<PixelImage, Float32Array>();

/** Strongest colour change between the rows above and below every pixel (computed once per image). */
function rowContrast(image: PixelImage): Float32Array {
  const known = contrasts.get(image);
  if (known) return known;
  const { width, height, data, stride } = image;
  const raw = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const above = ((y - 1) * width + x) * stride;
      const below = ((y + 1) * width + x) * stride;
      raw[y * width + x] = Math.max(
        Math.abs(data[above] - data[below]),
        Math.abs(data[above + 1] - data[below + 1]),
        Math.abs(data[above + 2] - data[below + 2])
      );
    }
  }
  contrasts.set(image, raw);
  return raw;
}

/** Every line that follows an edge over most of the range [x0, x1], strongest first, without near duplicates. */
export function findEdges(image: PixelImage, x0: number, x1: number, minGap: number, minScore = 0.5): Edge[] {
  const { width, height } = image;
  const contrast = rowContrast(image);
  const reach = Math.round((x1 - x0) * MAX_SLOPE);
  const found: Edge[] = [];
  const columns = Array.from({ length: SAMPLES }, (_, i) => Math.round(x0 + ((x1 - x0) * i) / (SAMPLES - 1)));

  for (let left = 1; left < height - 1; left += 1) {
    let best: Edge | null = null;
    for (let right = Math.max(1, left - reach); right <= Math.min(height - 2, left + reach); right += 1) {
      let hits = 0;
      for (let i = 0; i < SAMPLES; i += 1) {
        const y = Math.round(left + ((right - left) * i) / (SAMPLES - 1));
        const at = y * width + columns[i];
        const value = Math.max(contrast[at], contrast[at - width] ?? 0, contrast[at + width] ?? 0);
        hits += Math.min(1, value / (2 * MIN_EDGE));
      }
      const score = hits / SAMPLES;
      if (score >= minScore && (!best || score > best.score)) best = { left, right, score };
    }
    if (best) found.push(best);
  }

  found.sort((a, b) => b.score - a.score);
  const kept: Edge[] = [];
  for (const edge of found) {
    // Two lines that cross or nearly touch are the same edge.
    const apart = kept.every((k) => {
      const l = edge.left - k.left;
      const r = edge.right - k.right;
      return Math.sign(l) === Math.sign(r) && Math.min(Math.abs(l), Math.abs(r)) >= minGap * 0.5 && (Math.abs(l) + Math.abs(r)) / 2 >= minGap;
    });
    if (apart) kept.push(edge);
  }
  return kept.sort((a, b) => a.left + a.right - (b.left + b.right));
}

/** The books cut by the border of the photo have only one edge: the border is the other. */
export function withBorders(edges: Edge[], height: number): Edge[] {
  const first = { left: 0, right: 0, score: 0 };
  const last = { left: height - 1, right: height - 1, score: 0 };
  return [first, ...edges, last];
}

/**
 * The bands between neighbouring edges. Some are not books (the shelf itself, the gap above): they hold no text
 * and are dropped when they are read. `x0` and `x1` are where the edges were searched.
 */
export function bandsBetween(edges: Edge[], x0: number, x1: number, minHeight: number): SpineBand[] {
  return edges.slice(1).flatMap((bottom, i) => {
    const top = edges[i];
    const height = (bottom.left + bottom.right - top.left - top.right) / 2;
    return height >= minHeight ? [{ x0, x1, top: [top.left, top.right], bottom: [bottom.left, bottom.right] } as SpineBand] : [];
  });
}

const lineAt = (band: SpineBand, line: [number, number], x: number) => line[0] + ((line[1] - line[0]) * (x - band.x0)) / (band.x1 - band.x0);

/**
 * Follows the edges of every band outwards, to the real ends of the book: the publisher and the volume number are
 * printed there. Stops where neither the top nor the bottom edge goes on.
 */
export function extendBands(image: PixelImage, bands: SpineBand[]): SpineBand[] {
  const { width, height } = image;
  const contrast = rowContrast(image);
  const step = Math.max(4, Math.round(width * 0.02));
  const isEdge = (x: number, y: number) => {
    const at = Math.round(y) * width + x;
    return Math.round(y) >= 1 && Math.round(y) < height - 1 && Math.max(contrast[at], contrast[at - width], contrast[at + width]) >= MIN_EDGE;
  };

  return bands.map((band) => {
    const goesOn = (from: number, line: [number, number]) => {
      let hits = 0;
      for (let x = from; x < from + step; x += 1) if (isEdge(x, lineAt(band, line, x))) hits += 1;
      return hits >= step * 0.6;
    };
    const follow = (from: number) => from >= 0 && from + step <= width && (goesOn(from, band.top) || goesOn(from, band.bottom));
    let { x0, x1 } = band;
    while (follow(x0 - step)) x0 -= step;
    while (follow(x1)) x1 += step;
    return {
      x0,
      x1,
      top: [lineAt(band, band.top, x0), lineAt(band, band.top, x1)],
      bottom: [lineAt(band, band.bottom, x0), lineAt(band, band.bottom, x1)],
    };
  });
}

/** Share of the band's length with something printed on it: about 0 for the shelf or a gap. */
export function printedShare(image: PixelImage, band: SpineBand): number {
  const contrast = rowContrast(image);
  let printed = 0;
  const from = Math.ceil(band.x0);
  const to = Math.floor(band.x1);
  for (let x = from; x < to; x += 1) {
    const top = lineAt(band, band.top, x);
    const bottom = lineAt(band, band.bottom, x);
    // The middle of the spine only: the edges themselves do not count.
    for (let y = Math.ceil(top + (bottom - top) * 0.3); y <= top + (bottom - top) * 0.7; y += 1) {
      if (contrast[y * image.width + x] >= 2 * MIN_EDGE) {
        printed += 1;
        break;
      }
    }
  }
  return to > from ? printed / (to - from) : 0;
}
