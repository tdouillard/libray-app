import { editSimilarity, normToken } from "../shelfAnalysis";
import { pyRound } from "./spineDetector";
import { findLines, readLine } from "./textReader";
import type { Matrix, Picture, Pixels, Point, SpineBox, ReadingModels, TextBox } from "./types";

/**
 * Reads the text on the spines found on a photo. Port of ml/read_shelf.py (read_spine, spine_result): the
 * reference, measured on the shelves, is the rule book.
 */

/** A line read on a spine. `turn` is the quarter turn that reads it (0 to 3; 2 and 3 are upside down), `box` is on the unturned spine. */
export interface Line {
  text: string;
  conf: number;
  /** Letters and digits in the text. */
  size: number;
  /** Height of the line on the picture it was read on. */
  h: number;
  turn: number;
  box: [number, number, number, number];
}

const MIN_CONF = 0.6;
const ROMAN = new Map([
  ["I", 1],
  ["II", 2],
  ["III", 3],
  ["IV", 4],
  ["V", 5],
  ["VI", 6],
  ["VII", 7],
  ["VIII", 8],
  ["IX", 9],
  ["X", 10],
]);

/** A standalone 1-3 digit number, or a number after tome / t. / vol / #. */
const PURE_NUM = /^\d{1,3}$/;
const VOLUME = /(?:\b(?:tome|t|vol|volume)\.?\s*|#\s*)(\d{1,3})\b/i;
/** Lines that only say which volume this is: dropped from the title. */
const VOLUME_ONLY = /^(?:tome|t|vol|volume|#)?\.?\s*\d{1,3}$/i;
const ROMAN_VOLUME = /^(?:vol\.?|tome)\s*([IVX]+)$/i;
/** A number after a title. */
const TITLE_NUMBER = /^.*\p{L}{3,}\s*(\d{1,2})$/u;

const mod = (x: number, m: number) => ((x % m) + m) % m;
const hypot = ([x, y]: number[]) => Math.hypot(x, y);

/**
 * Axes of the straightened spine, in photo pixels: `origin` is the top left corner of the picture, `u` runs along the
 * long side and `v` across it. The quad is already a rectangle: its long side is the one to use, and the angle is kept
 * between -45 and 135 degrees so that the top of a standing book always ends up on the left.
 */
interface Frame {
  origin: Point;
  u: Point;
  v: Point;
  width: number;
  height: number;
  standing: boolean;
}

function frameOf(quad: SpineBox["quad"]): Frame {
  const [p0, p1, p2, p3] = quad;
  const cx = (p0[0] + p1[0] + p2[0] + p3[0]) / 4;
  const cy = (p0[1] + p1[1] + p2[1] + p3[1]) / 4;
  const first = [p1[0] - p0[0], p1[1] - p0[1]];
  const second = [p2[0] - p1[0], p2[1] - p1[1]];
  const [long, short] = hypot(first) >= hypot(second) ? [first, second] : [second, first];
  const angle = mod((Math.atan2(long[1], long[0]) * 180) / Math.PI + 45, 180) - 45;
  const theta = (angle * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const width = Math.max(1, pyRound(hypot(long)));
  const height = Math.max(1, pyRound(hypot(short)));
  const u: Point = [cos, sin];
  const v: Point = [-sin, cos];
  // The centre of the spine goes to the middle of the picture (same as cv2.getRotationMatrix2D).
  const origin: Point = [cx - (u[0] * width) / 2 - (v[0] * height) / 2, cy - (u[1] * width) / 2 - (v[1] * height) / 2];
  return { origin, u, v, width, height, standing: angle > 45 };
}

/** Matrix that cuts the spine out of the photo, straightened with its long side horizontal. */
function straighten(quad: SpineBox["quad"]): { matrix: Matrix; width: number; height: number; standing: boolean } {
  const { origin, u, v, width, height, standing } = frameOf(quad);
  // Inverse of the frame: x is the distance along u from the origin, y along v.
  const matrix: Matrix = [u[0], v[0], u[1], v[1], -(u[0] * origin[0] + u[1] * origin[1]), -(v[0] * origin[0] + v[1] * origin[1])];
  return { matrix, width, height, standing };
}

/** The part x0..x1 by y0..y1 of the straightened spine, as a quad in photo pixels (same corner order as a spine quad). */
function cutQuad(quad: SpineBox["quad"], x0: number, x1: number, y0: number, y1: number): SpineBox["quad"] {
  const { origin, u, v } = frameOf(quad);
  const at = (x: number, y: number): Point => [origin[0] + u[0] * x + v[0] * y, origin[1] + u[1] * x + v[1] * y];
  return [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
}

/** Applies `first`, then `second`. */
function then(first: Matrix, second: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = first;
  const [a2, b2, c2, d2, e2, f2] = second;
  return [a2 * a1 + c2 * b1, b2 * a1 + d2 * b1, a2 * c1 + c2 * d1, b2 * c1 + d2 * d1, a2 * e1 + c2 * f1 + e2, b2 * e1 + d2 * f1 + f2];
}

/** Quarter turn clockwise (turn 1), half turn more when upside down (turn 2 and 3), for a picture of width x height. */
function turned(turn: number, width: number, height: number): { matrix: Matrix; width: number; height: number } {
  let result = { matrix: [1, 0, 0, 1, 0, 0] as Matrix, width, height };
  if (turn & 1) result = { matrix: [0, 1, -1, 0, height, 0], width: height, height: width };
  if (turn & 2) result = { ...result, matrix: then(result.matrix, [-1, 0, 0, -1, result.width, result.height]) };
  return result;
}

/** A text box of a picture, in its pixels, with the box on the unturned spine. */
interface Spot {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  w: number;
  h: number;
  onSpine: Line["box"];
}

/** A line of text is worth its confidence squared times its letters: a long text read with confidence settles the way up. */
const score = (l: Line) => l.conf ** 2 * l.size;

/** The line read in one flip of a box (+2 when upside down), or nothing when it is no text. */
async function readSpot(picture: Picture, spot: Spot, turn: number, flip: number, models: ReadingModels): Promise<Line | undefined> {
  const read = await readLine(picture, { x0: spot.x0, y0: spot.y0, x1: spot.x1, y1: spot.y1 }, flip === 2, models.textReader, models.dict);
  const text = read.text.trim();
  const size = [...text].filter((ch) => /[\p{L}\p{N}]/u.test(ch)).length;
  if (!size || read.confidence < MIN_CONF) return undefined;
  return { text, conf: read.confidence, size, h: spot.h, turn: turn + flip, box: spot.onSpine };
}

/**
 * Lines read on the picture, turned by `turn` quarter turns. With two flips, the two widest boxes are read both ways
 * and the way that scores more is kept; the other boxes are read only that way. Lines come in box order.
 */
async function candidates(picture: Picture, turn: number, spineHeight: number, flips: number[], models: ReadingModels): Promise<Line[]> {
  const spots: Spot[] = [];
  const boxes: TextBox[] = await findLines(picture, models.textDetector);
  for (const box of boxes) {
    const x0 = Math.max(0, pyRound(box.x0));
    const y0 = Math.max(0, pyRound(box.y0));
    const x1 = Math.min(picture.width, pyRound(box.x1));
    const y1 = Math.min(picture.height, pyRound(box.y1));
    const w = x1 - x0;
    const h = y1 - y0;
    // Much taller than wide: letters lying on their side, read in the other turn.
    if (w < 4 || h < 4 || h > 2.2 * w) continue;
    // Back to the unturned spine (turn 1 = clockwise).
    const onSpine: Line["box"] = turn === 0 ? [x0, y0, x1, y1] : [y0, spineHeight - x1, y1, spineHeight - x0];
    spots.push({ x0, y0, x1, y1, w, h, onSpine });
  }

  // Reading order is by width: the widest boxes carry the most letters, so they settle the way up first.
  const order = spots.map((_, i) => i).sort((a, b) => spots[b].w - spots[a].w || a - b);
  const readings = spots.map(() => new Map<number, Line>());
  const read = async (i: number, flip: number): Promise<number> => {
    const line = await readSpot(picture, spots[i], turn, flip, models);
    if (line) readings[i].set(flip, line);
    return line ? score(line) : 0;
  };

  // Both ways of the two widest; more boxes, both ways too, while neither way has scored yet.
  const totals = flips.map(() => 0);
  let next = 0;
  while (flips.length > 1 && next < order.length && (next < 2 || totals.every((t) => t === 0))) {
    for (const [k, flip] of flips.entries()) totals[k] += await read(order[next], flip);
    next += 1;
  }
  const best = flips.length > 1 ? totals.indexOf(Math.max(...totals)) : 0;
  // A tie keeps the first flip, as before.
  for (const i of order.slice(next)) await read(i, flips[best]);

  const found: Line[] = [];
  for (let i = 0; i < spots.length; i += 1) {
    const line = readings[i].get(flips[best]);
    if (line) found.push(line);
  }
  return found;
}

/** Share of box a that box b covers. */
function covered(a: Line["box"], b: Line["box"]): number {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return w > 0 && h > 0 ? (w * h) / ((a[2] - a[0]) * (a[3] - a[1])) : 0;
}

/** Title along the spine, volume and logo often across it: every place is read in the four directions and the best reading of each place is kept. Lines in reading order. */
export async function readSpine(photo: Picture, spine: SpineBox, models: ReadingModels): Promise<Line[]> {
  const straight = straighten(spine.quad);
  const [W, H] = [straight.width, straight.height];
  const picture = photo.cutPicture(straight.matrix, W, H);
  const quarter = turned(1, W, H);
  const rotated = picture.cutPicture(quarter.matrix, quarter.width, quarter.height);
  // Text across a standing book is never upside down: a 6 cannot be a 9.
  const found = [
    ...(await candidates(picture, 0, H, [0, 2], models)),
    ...(await candidates(rotated, 1, H, straight.standing ? [0] : [0, 2], models)),
  ];

  // Each picture is already read the way up that scored more (see candidates).
  const weight = [0, 1, 2, 3].map((t) => found.filter((l) => l.turn === t).reduce((sum, l) => sum + score(l), 0));

  const chosen: Line[] = [];
  for (const line of [...found].sort((a, b) => score(b) - score(a))) {
    if (chosen.every((k) => covered(line.box, k.box) < 0.5)) chosen.push(line);
  }

  // Along the text: rows first, then left to right, seen in the direction the line is read.
  const place = (l: Line): [number, number, number] => {
    const [x0, y0, x1, y1] = l.box;
    const x = (x0 + x1) / 2;
    const y = (y0 + y1) / 2;
    if (l.turn === 0 || l.turn === 2) {
      const [row, col] = l.turn === 0 ? [y, x0] : [H - y, W - x1];
      return [0, pyRound(row / Math.max(1, l.h)), col];
    }
    return [1, l.turn === 1 ? x : W - x, 0];
  };
  const mainFirst = weight[0] + weight[2] >= weight[1] + weight[3];
  const key = (l: Line) => {
    const [group, a, b] = place(l);
    return [mainFirst ? group : -group, a, b];
  };
  return chosen.sort((p, q) => {
    const [kp, kq] = [key(p), key(q)];
    return kp[0] - kq[0] || kp[1] - kq[1] || kp[2] - kq[2];
  });
}

/**
 * Height between two stacked books: the same words written twice, one above the other along the spine. Undefined when
 * there are none. Port of ml/own/exp.py (seam); normToken drops accents, case and punctuation like its plain().
 */
function seam(lines: Line[]): number | undefined {
  const along = lines.filter((l) => (l.turn === 0 || l.turn === 2) && normToken(l.text).length >= 5);
  for (let i = 0; i < along.length; i += 1) {
    for (const other of along.slice(i + 1)) {
      const a = along[i];
      // The upper box first.
      const [A, B] = a.box[1] > other.box[1] ? [other.box, a.box] : [a.box, other.box];
      const wide = Math.min(A[2], B[2]) - Math.max(A[0], B[0]);
      const apart = (B[1] + B[3]) / 2 - (A[1] + A[3]) / 2;
      // Side by side on one row is one long word, not two books.
      if (
        wide > 0.5 * Math.min(A[2] - A[0], B[2] - B[0]) &&
        apart > 0.7 * Math.min(a.h, other.h) &&
        editSimilarity(a.text, other.text) >= 0.8
      )
        return (A[3] + B[1]) / 2;
    }
  }
  return undefined;
}

/** Deepest split: two books, and a third if one of them is split again. */
const MAX_SPLIT_DEPTH = 2;

/** Added around a spine before reading: shares of its thickness and of its length, both sides together. */
const MARGIN_THICK = 0.15;
const MARGIN_LONG = 0.02;

/** The spine with a little of what surrounds it: a box slightly too tight would cut the letters. */
export function withMargin(spine: SpineBox): SpineBox {
  const { width, height } = frameOf(spine.quad);
  const long = (width * MARGIN_LONG) / 2;
  const thick = (height * MARGIN_THICK) / 2;
  return { ...spine, quad: cutQuad(spine.quad, -long, width + long, -thick, height + thick) };
}

/**
 * Reads the books of a spine: a spine that holds two thin books is cut in two at the seam between them and each half
 * is read again. Returns one entry per book, with the quad of its half. Port of ml/read_shelf.py.
 */
export async function readBooks(photo: Picture, spine: SpineBox, models: ReadingModels): Promise<{ spine: SpineBox; lines: Line[] }[]> {
  return readPart(photo, spine, models, 0);
}

async function readPart(photo: Picture, spine: SpineBox, models: ReadingModels, depth: number): Promise<{ spine: SpineBox; lines: Line[] }[]> {
  const lines = await readSpine(photo, spine, models);
  const { width, height } = frameOf(spine.quad);
  const y = depth < MAX_SPLIT_DEPTH ? seam(lines) : undefined;
  // A seam at the edge is a misread line, not a book boundary.
  if (y === undefined || !(y > 0.2 * height && y < 0.8 * height)) return [{ spine, lines }];
  const top: SpineBox = { quad: cutQuad(spine.quad, 0, width, 0, y), score: spine.score };
  const bottom: SpineBox = { quad: cutQuad(spine.quad, 0, width, y, height), score: spine.score };
  return [...(await readPart(photo, top, models, depth + 1)), ...(await readPart(photo, bottom, models, depth + 1))];
}

/** Title (every line that is not only a volume) and volume: the surest kind of number wins, then the biggest. */
export function spineResult(lines: Line[]): { title: string; volume?: number } {
  const title = lines
    .map((l) => l.text)
    .filter((text) => !VOLUME_ONLY.test(text))
    .join(" ");
  const numbers: Array<[number, number, number]> = [];
  for (const line of lines) {
    const text = line.text.replace(/^[ .,:;-]+|[ .,:;-]+$/g, "");
    const number = numberOf(text);
    if (number && number[1] > 0) numbers.push([number[0], line.h, number[1]]);
  }
  // Compared as tuples: kind, then height, then value.
  const order = (p: number[], q: number[]) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2];
  const best = numbers.reduce<[number, number, number] | undefined>((a, b) => (!a || order(b, a) > 0 ? b : a), undefined);
  return { title, volume: best?.[2] };
}

/** The number a text stands for, with its kind: 3 volume word, 2 lone number, 1 number after a title, 0 roman numeral. */
function numberOf(text: string): [number, number] | undefined {
  let m: RegExpExecArray | null;
  if ((m = VOLUME.exec(text))) return [3, Number(m[1])];
  if (PURE_NUM.test(text)) return [2, Number(text)];
  if ((m = ROMAN_VOLUME.exec(text))) return [3, ROMAN.get(m[1].toUpperCase()) ?? 0];
  if ((m = TITLE_NUMBER.exec(text))) return [1, Number(m[1])];
  if (ROMAN.has(text)) return [0, ROMAN.get(text)!];
  return undefined;
}

/** How thick the spine is on the photo, in its pixels: the size across its text. */
export function spineThickness(spine: SpineBox): number {
  return straighten(spine.quad).height;
}

/**
 * The spine straightened and turned so that its text reads the way up: `height` pixels high, as the picture of a spine.
 * A spine longer than `maxLong` pixels is scaled down to it, height included.
 */
export function spineImage(photo: Picture, spine: SpineBox, turn: number, height: number, maxLong = Infinity): Pixels {
  const straight = straighten(spine.quad);
  const scale = Math.min(height / straight.height, maxLong / straight.width);
  const scaledWidth = Math.max(1, pyRound(straight.width * scale));
  const scaledHeight = Math.max(1, pyRound(straight.height * scale));
  const quarter = turned(turn, scaledWidth, scaledHeight);
  const matrix = then(then(straight.matrix, [scale, 0, 0, scale, 0, 0]), quarter.matrix);
  return photo.cut(matrix, quarter.width, quarter.height);
}

/** The quarter turn that reads the most of the lines: the way the spine is printed. */
export function readingTurn(lines: Line[]): number {
  const weights = [0, 0, 0, 0];
  for (const l of lines) weights[l.turn] += l.conf ** 2 * l.size;
  return weights.indexOf(Math.max(...weights));
}
