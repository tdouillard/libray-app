/** Port of ml/detect.py: finds the spines on a photo with the StairsCutter network. */
import type { Matrix, Picture, Pixels, Point, RunModel, SpineBox } from "./types";

const SIZE = 1280;
/** Boxes that share this much of the smaller one are the same spine found twice. */
export const MAX_OVERLAP = 0.35;
/** Grey border added around the photo, as a share of its longest side: spines running edge to edge are cut wrongly without it. */
const BORDER = 0.1;
const CHANNELS = 6;

/** Rotated box: centre x, centre y, width, height, angle in radians. */
export type Box = [number, number, number, number, number];
export type Quad = [Point, Point, Point, Point];

/** Python's round(): halves go to the even neighbour, as the reference geometry expects. */
export function pyRound(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff !== 0.5) return diff < 0.5 ? floor : floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Four corners of a rotated box, in the same order as detect.py. */
export function corners([cx, cy, w, h, angle]: Box): Quad {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const v1: Point = [(w / 2) * c, (w / 2) * s];
  const v2: Point = [(-h / 2) * s, (h / 2) * c];
  const at = (sign1: number, sign2: number): Point => [cx + sign1 * v1[0] + sign2 * v2[0], cy + sign1 * v1[1] + sign2 * v2[1]];
  return [at(1, 1), at(1, -1), at(-1, -1), at(-1, 1)];
}

/** Twice the signed area of a polygon; positive when counter-clockwise (y up). */
function signedArea2(poly: Point[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    sum += x0 * y1 - x1 * y0;
  }
  return sum;
}

/** Keeps the part of `subject` on the left of the edge a -> b. */
function clipByEdge(subject: Point[], a: Point, b: Point): Point[] {
  const side = (p: Point) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const out: Point[] = [];
  for (let i = 0; i < subject.length; i += 1) {
    const p = subject[i];
    const q = subject[(i + 1) % subject.length];
    const sp = side(p);
    const sq = side(q);
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) {
      const t = sp / (sp - sq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

/** Area of the intersection of two convex polygons (Sutherland-Hodgman clipping, then shoelace). */
export function convexIntersectionArea(subject: Point[], clipper: Point[]): number {
  const ccw = signedArea2(clipper) >= 0 ? clipper : [...clipper].reverse();
  let poly = subject;
  for (let i = 0; i < ccw.length && poly.length > 0; i += 1) {
    poly = clipByEdge(poly, ccw[i], ccw[(i + 1) % ccw.length]);
  }
  return poly.length < 3 ? 0 : Math.abs(signedArea2(poly)) / 2;
}

/** Share of the smaller box covered by the other one (detect.py _overlap). */
export function overlap(a: Box, b: Box): number {
  const smaller = Math.min(a[2] * a[3], b[2] * b[3]);
  if (smaller <= 0) return 0;
  // Two rotated boxes cannot meet when their centres are further apart than their half diagonals together.
  const reach = (Math.hypot(a[2], a[3]) + Math.hypot(b[2], b[3])) / 2;
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= reach) return 0;
  return convexIntersectionArea(corners(a), corners(b)) / smaller;
}

/** Greedy suppression, best score first; returns the kept indices. */
export function suppress(boxes: Box[], scores: number[]): number[] {
  const order = scores.map((_, i) => i).sort((i, j) => scores[j] - scores[i]);
  const kept: number[] = [];
  for (const i of order) {
    if (kept.every((j) => overlap(boxes[i], boxes[j]) < MAX_OVERLAP)) kept.push(i);
  }
  return kept;
}

/** Same box with the long side as width. */
function lengthwise([cx, cy, w, h, angle]: Box): Box {
  return w < h ? [cx, cy, h, w, angle + Math.PI / 2] : [cx, cy, w, h, angle];
}

/**
 * A long thin spine is sometimes found in pieces: the kept box is stretched along its length over the other
 * boxes lying on the same line and about as thick.
 */
export function joinPieces(boxes: Box[], kept: number[]): Box[] {
  const long = boxes.map(lengthwise);
  return kept.map((i) => {
    const [cx, cy, w, h, angle] = long[i];
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    let low = -w / 2;
    let high = w / 2;
    for (const [x, y, w2, h2, a2] of long) {
      const along = (x - cx) * c + (y - cy) * s;
      const across = -(x - cx) * s + (y - cy) * c;
      const sameWay = Math.abs(Math.sin(a2 - angle)) * w2 < 0.5 * h;
      const sameThickness = h2 / h > 0.7 && h2 / h < 1.4;
      if (sameWay && Math.abs(across) < 0.25 * h && sameThickness && along - w2 / 2 < high && along + w2 / 2 > low) {
        low = Math.min(low, along - w2 / 2);
        high = Math.max(high, along + w2 / 2);
      }
    }
    const mid = (low + high) / 2;
    return [cx + mid * c, cy + mid * s, high - low, h, angle];
  });
}

/** Planar RGB in [0, 1]: [1, 3, SIZE, SIZE]. */
function toTensorData(pixels: Pixels): Float32Array {
  const plane = SIZE * SIZE;
  const data = new Float32Array(3 * plane);
  for (let p = 0; p < plane; p += 1) {
    for (let c = 0; c < 3; c += 1) data[c * plane + p] = pixels.data[p * 4 + c] / 255;
  }
  return data;
}

export async function detectSpines(photo: Picture, run: RunModel, minScore = 0.25): Promise<SpineBox[]> {
  // The grey border and the letterbox (fit to the square, centred) become one matrix: photo pixels to the 1280 square.
  const border = pyRound(Math.max(photo.width, photo.height) * BORDER);
  const boxWidth = photo.width + 2 * border;
  const boxHeight = photo.height + 2 * border;
  const r = Math.min(SIZE / boxHeight, SIZE / boxWidth);
  const left = pyRound((SIZE - pyRound(boxWidth * r)) / 2 - 0.1);
  const top = pyRound((SIZE - pyRound(boxHeight * r)) / 2 - 0.1);
  const matrix: Matrix = [r, 0, 0, r, border * r + left, border * r + top];

  const input = toTensorData(photo.cut(matrix, SIZE, SIZE));
  const output = await run({ data: input, dims: [1, 3, SIZE, SIZE] });
  const [, channels, anchors] = output.dims;
  if (channels !== CHANNELS) throw new Error(`spine model: expected ${CHANNELS} channels, got ${channels}`);

  // Channel-major: value(channel c, anchor i) = data[c * anchors + i].
  const boxes: Box[] = [];
  const scores: number[] = [];
  for (let i = 0; i < anchors; i += 1) {
    const score = output.data[4 * anchors + i];
    if (score < minScore) continue;
    const at = (c: number) => output.data[c * anchors + i];
    boxes.push([at(0), at(1), at(2), at(3), at(5)]);
    scores.push(score);
  }

  const kept = suppress(boxes, scores);
  const joined = joinPieces(boxes, kept);
  // Two pieces of one spine are both stretched over it: keep it once.
  const once = suppress(joined, kept.map((index) => scores[index]));
  const spines = once.map((k) => {
    const quad = corners(joined[k]).map(([x, y]): Point => [(x - left) / r - border, (y - top) / r - border]);
    return { quad: quad as Quad, score: scores[kept[k]] };
  });
  const meanX = (quad: Quad) => (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) / 4;
  return spines.sort((a, b) => meanX(a.quad) - meanX(b.quad));
}
