/** Port of ml/detect.py: finds the spines on a photo with our own network (ml/train_detector.py). */
import type { Matrix, Picture, Pixels, Point, RunModel, SpineBox } from "./types";

/**
 * Input of the network (ml/export_size.py): read at 1280 rather than the 1024 it was trained at, which finds more spines
 * and tighter boxes on our held-out photos (ml/README.md).
 */
const SIZE = 1280;
/** Boxes that share this much of the smaller one are the same spine found twice. */
export const MAX_OVERLAP = 0.35;
/** Grey border added around the photo, as a share of its longest side: spines running edge to edge are cut wrongly without it. */
const BORDER = 0.1;
const CHANNELS = 6;
/** Least score of a cell. Low: what counts is how many cells agree on a box. */
const MIN_SCORE = 0.15;
/** Least agreement of the cells inside a box, and share of a box that better boxes may cover together. */
const MIN_SUPPORT = 0.4;
const MAX_COVERED = 0.5;
/** Share of the shorter of two boxes, along the spine, that lies on the other when they are the same book. */
const MIN_SHARED = 0.5;
/**
 * Books that look thinner than this to the network (pixels) are looked at again on enlarged parts of the photo:
 * ZOOM_PARTS x ZOOM_PARTS parts, each this share of its width and height.
 */
const THIN = 20;
const ZOOM_PARTS = 2;
const ZOOM_SHARE = 0.6;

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

/** Rounds of fitting: the second one starts from a better box and gathers the right cells. */
const SETTLE_ROUNDS = 2;

/**
 * Every cell of a spine gives its own box. Each knows best what is near it, so they are combined: the middle line is
 * fitted through all of them, and each end is taken mostly from the cells close to it. `cells` are the cell centres,
 * `step` apart. `support` tells how well the cells inside the box agree with it (0 to about 1): a box that lies across
 * several books has little.
 */
export function settle(boxes: Box[], scores: number[], cells: Point[], kept: number[], step: number): { box: Box; support: number }[] {
  const long = boxes.map(lengthwise);
  return kept.map((index) => {
    let [cx, cy, w, h, angle] = long[index];
    let agreeing = 0;
    for (let round = 0; round < SETTLE_ROUNDS; round += 1) {
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const rows: { along: number; across: number; thick: number; low: number; high: number; weight: number }[] = [];
      long.forEach(([x, y, w2, h2, a2], i) => {
        let c2 = Math.cos(a2);
        let s2 = Math.sin(a2);
        if (c2 * c + s2 * s < 0) [c2, s2] = [-c2, -s2];
        const t = (cells[i][0] - x) * c2 + (cells[i][1] - y) * s2;
        // The cell brought onto the middle line of its own box, seen from the spine.
        const mx = x + t * c2 - cx;
        const my = y + t * s2 - cy;
        const along = mx * c + my * s;
        const across = -mx * s + my * c;
        const ratio = h2 / h;
        const low = along - t - w2 / 2;
        const high = along - t + w2 / 2;
        // A book on the shelf above or below can lie on the same line: its box does not share the length of this one.
        const shared = Math.min(w / 2, high) - Math.max(-w / 2, low);
        const sameLine = Math.abs(c2 * s - s2 * c) < 0.2 && Math.abs(across) < 0.3 * h && ratio > 0.6 && ratio < 1.6;
        if (sameLine && Math.abs(along) < 0.75 * w && shared > MIN_SHARED * Math.min(w, w2)) rows.push({ along, across, thick: h2, low, high, weight: scores[i] });
      });
      agreeing = rows.reduce((sum, row) => sum + row.weight, 0);
      if (rows.length < 3) break;
      const mean = (value: (row: (typeof rows)[number]) => number, weight = (row: (typeof rows)[number]) => row.weight) => {
        let sum = 0;
        let total = 0;
        for (const row of rows) {
          sum += weight(row) * value(row);
          total += weight(row);
        }
        return sum / total;
      };
      const mu = mean((r) => r.along);
      const mv = mean((r) => r.across);
      const spread = mean((r) => (r.along - mu) ** 2);
      // Cells bunched together say nothing about the direction.
      const slope = spread > (h * h) / 4 ? mean((r) => (r.along - mu) * (r.across - mv)) / spread : 0;
      // Only the cells of the outer quarter speak for an end: the others may see a part of the book.
      const first = Math.min(...rows.map((r) => r.along));
      const last = Math.max(...rows.map((r) => r.along));
      const quarter = (last - first) / 4;
      const low = mean((r) => r.low, (r) => (r.along <= first + quarter ? r.weight / (r.along - r.low + h) ** 2 : 0));
      const high = mean((r) => r.high, (r) => (r.along >= last - quarter ? r.weight / (r.high - r.along + h) ** 2 : 0));
      const thick = mean((r) => r.thick);
      const mid = (low + high) / 2;
      const side = mv + slope * (mid - mu);
      cx += mid * c - side * s;
      cy += mid * s + side * c;
      w = (high - low) * Math.hypot(1, slope);
      h = thick;
      angle += Math.atan(slope);
    }
    // The network answers in the middle of the spine only (see targets() in ml/train_detector.py).
    const expected = (0.76 * w * Math.max(0.54 * h, step)) / step ** 2;
    return { box: [cx, cy, w, h, angle], support: agreeing / Math.max(expected, 1) };
  });
}

/** Best supported boxes first. A box must not repeat a better one, nor lie across several of them. */
export function bestSupported(boxes: Box[], support: number[]): number[] {
  const order = support.map((_, i) => i).sort((i, j) => support[j] - support[i]);
  const kept: number[] = [];
  for (const i of order) {
    const area = boxes[i][2] * boxes[i][3];
    let covered = 0;
    const repeats = kept.some((j) => {
      const share = overlap(boxes[i], boxes[j]);
      covered += (share * Math.min(area, boxes[j][2] * boxes[j][3])) / area;
      return share >= MAX_OVERLAP;
    });
    if (!repeats && covered < MAX_COVERED) kept.push(i);
  }
  return kept;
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

/** Spines in photo pixels, and how well the cells agree on each. */
interface Found {
  boxes: Box[];
  support: number[];
}

/** One look of the network at a picture. `scale`: picture pixels to network pixels. */
async function findBoxes(photo: Picture, run: RunModel, minScore: number): Promise<Found & { scale: number }> {
  // The grey border and the letterbox (fit to the square, centred) become one matrix: photo pixels to the square.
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
  const cells: Point[] = [];
  // One answer per cell of a square grid laid over the picture, row by row.
  const side = Math.round(Math.sqrt(anchors));
  const step = SIZE / side;
  for (let i = 0; i < anchors; i += 1) {
    const score = output.data[4 * anchors + i];
    if (score < minScore) continue;
    const at = (c: number) => output.data[c * anchors + i];
    boxes.push([at(0), at(1), at(2), at(3), at(5)]);
    scores.push(score);
    cells.push([((i % side) + 0.5) * step, (Math.floor(i / side) + 0.5) * step]);
  }

  const kept = suppress(boxes, scores);
  const settled = settle(boxes, scores, cells, kept, step).filter(({ support }) => support >= MIN_SUPPORT);
  const support = settled.map((spine) => spine.support);
  const joined = joinPieces(
    settled.map(({ box }) => box),
    settled.map((_, k) => k)
  );
  // Two pieces of one spine are both stretched over it: keep it once.
  const once = bestSupported(joined, support);
  return {
    boxes: once.map((k) => {
      const [cx, cy, w, h, angle] = joined[k];
      return [(cx - left) / r - border, (cy - top) / r - border, w / r, h / r, angle];
    }),
    support: once.map((k) => support[k]),
    scale: r,
  };
}

/**
 * A book of the same pile or row: parallel, side by side, one book between them at most. Slats of furniture look like
 * books once enlarged, but have none beside them.
 */
export function isBeside([cx, cy, w, h, angle]: Box, others: Box[]): boolean {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return others.some(([x, y, w2, h2, a2]) => {
    const along = (x - cx) * c + (y - cy) * s;
    const across = -(x - cx) * s + (y - cy) * c;
    const shared = Math.min(w / 2, along + w2 / 2) - Math.max(-w / 2, along - w2 / 2);
    return Math.abs(Math.sin(a2 - angle)) < 0.15 && shared > 0.6 * Math.max(w, w2) && Math.abs(across) < 1.5 * (h + h2);
  });
}

/** Books found on enlarged parts of the photo, beside a book already known. */
async function zoom(photo: Picture, run: RunModel, minScore: number, known: Box[]): Promise<Found> {
  const width = pyRound(photo.width * ZOOM_SHARE);
  const height = pyRound(photo.height * ZOOM_SHARE);
  const edge = 0.01 * Math.max(width, height);
  const found: Found = { boxes: [], support: [] };
  for (let part = 0; part < ZOOM_PARTS ** 2; part += 1) {
    const x = pyRound(((part % ZOOM_PARTS) * (photo.width - width)) / (ZOOM_PARTS - 1));
    const y = pyRound((Math.floor(part / ZOOM_PARTS) * (photo.height - height)) / (ZOOM_PARTS - 1));
    // Cut by a side of the part that is not a side of the photo: another part shows it whole.
    const isCut = ([px, py]: Point) =>
      (x > 0 && px < edge) || (x + width < photo.width && px > width - edge) || (y > 0 && py < edge) || (y + height < photo.height && py > height - edge);
    const { boxes, support } = await findBoxes(photo.cutPicture([1, 0, 0, 1, -x, -y], width, height), run, minScore);
    boxes.forEach((box, k) => {
      const [cx, cy, w, h, angle] = box;
      const placed: Box = [cx + x, cy + y, w, h, angle];
      if (corners(box).some(isCut) || !isBeside(placed, known)) return;
      found.boxes.push(placed);
      found.support.push(support[k]);
    });
  }
  return found;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export async function detectSpines(photo: Picture, run: RunModel, minScore = MIN_SCORE): Promise<SpineBox[]> {
  const first = await findBoxes(photo, run, minScore);
  let { boxes, support } = first;
  if (boxes.length > 0 && median(boxes.map(([, , w, h]) => Math.min(w, h))) * first.scale < THIN) {
    const more = await zoom(photo, run, minScore, boxes);
    const all = [...boxes, ...more.boxes];
    const allSupport = [...support, ...more.support];
    const kept = bestSupported(all, allSupport);
    boxes = kept.map((k) => all[k]);
    support = kept.map((k) => allSupport[k]);
  }
  const spines = boxes.map((box, k) => ({ quad: corners(box) as Quad, score: support[k] }));
  const meanX = (quad: Quad) => (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) / 4;
  return spines.sort((a, b) => meanX(a.quad) - meanX(b.quad));
}
