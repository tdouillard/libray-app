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

/** Books lean and the camera is rarely straight: slope of the searched lines, as a share of their length. */
const MAX_SLOPE = 0.2;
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

/** The searched lines are cut into pieces, and the colours averaged along each one: noise and small print cancel out. */
const PIECES = 32;
/** Colour change (0 to 255) of a visible edge, of a strong one, and expected even at the weakest pieces of a real one. */
const VISIBLE = 12;
const STRONG = 50;
const WEAKEST = 25;
/** Lines that are kept in the running around every height: enough to choose from, few enough to compare all pairs. */
const RIVALS = 4;
/** Neighbouring books lean almost the same way: price of a larger difference of slope. */
const BEND_COST = 5;
const FREE_BEND = 0.008;

/** Slopes the colours are averaged along: a thin gap between leaning books would be blurred away otherwise. */
const SLOPES = 13;

/**
 * How much every row looks like an edge, for each piece of the range: the colour changes from above to below, or a
 * thin line (the gap between two books of the same colour) differs from both sides. Averaged along `slope`.
 */
function pieceContrast({ width, height, data, stride }: PixelImage, x0: number, x1: number, slope: number): Float32Array {
  const starts = Array.from({ length: PIECES + 1 }, (_, i) => Math.round(x0 + ((x1 - x0) * i) / PIECES));
  const contrast = new Float32Array(PIECES * height);
  const mean = new Float32Array(height * 3);
  const row = new Float32Array(height);
  for (let piece = 0; piece < PIECES; piece += 1) {
    const from = starts[piece];
    const to = Math.max(from + 1, starts[piece + 1]);
    const share = 1 / (to - from);
    mean.fill(0);
    for (let x = from; x < to; x += 1) {
      const shift = Math.round((x - (from + to - 1) / 2) * slope);
      const first = Math.max(0, -shift);
      const last = Math.min(height, height - shift);
      for (let y = first, at = ((first + shift) * width + x) * stride; y < last; y += 1, at += width * stride) {
        mean[y * 3] += data[at] * share;
        mean[y * 3 + 1] += data[at + 1] * share;
        mean[y * 3 + 2] += data[at + 2] * share;
      }
    }
    for (let y = 2; y < height - 2; y += 1) {
      let change = 0;
      for (let i = y * 3; i < y * 3 + 3; i += 1) {
        const step = Math.abs(mean[i - 6] + mean[i - 3] - mean[i] - mean[i + 3]) / 2;
        const line = Math.min(Math.abs(mean[i] - mean[i - 6]), Math.abs(mean[i] - mean[i + 6]));
        change = Math.max(change, step, line);
      }
      row[y] = change;
    }
    // One row off is nearly as good: done once here rather than for every line.
    for (let y = 1; y < height - 1; y += 1) contrast[piece * height + y] = Math.max(row[y], 0.9 * row[y - 1], 0.9 * row[y + 1]);
  }
  return contrast;
}

/** The value that a fifth of the pieces do not reach. Runs for every line: keeps the lowest ones instead of sorting all. */
const lowest = new Float32Array(Math.floor(PIECES * 0.2) + 1);
function weakPiece(values: Float32Array): number {
  lowest.fill(Infinity);
  const last = lowest.length - 1;
  for (const value of values) {
    if (value >= lowest[last]) continue;
    let i = last;
    for (; i > 0 && lowest[i - 1] > value; i -= 1) lowest[i] = lowest[i - 1];
    lowest[i] = value;
  }
  return lowest[last];
}

/**
 * The lines between the books, from top to bottom. A line of print also looks like an edge, but it has gaps between
 * its words, so a line is judged by its weakest pieces too. The lines are then chosen together and not one by one:
 * they may not cross, and neighbours lean alike. `minScore` is what a line must bring to be worth a separation.
 */
export function findEdges(image: PixelImage, x0: number, x1: number, minGap: number, minScore = 0.7): Edge[] {
  return bestChain(image, x0, x1, minGap, minScore).edges;
}

function bestChain(image: PixelImage, x0: number, x1: number, minGap: number, minScore: number): { edges: Edge[]; total: number } {
  const { height } = image;
  const reach = Math.round((x1 - x0) * MAX_SLOPE);
  const slopes = Array.from({ length: SLOPES }, (_, i) => pieceContrast(image, x0, x1, MAX_SLOPE * ((2 * i) / (SLOPES - 1) - 1)));
  // Cheap test first: most lines are not visible over most of their length.
  const lines: Edge[] = [];
  const values = new Float32Array(PIECES);
  for (let left = 1; left < height - 1; left += 1) {
    for (let right = Math.max(1, left - reach); right <= Math.min(height - 2, left + reach); right += 1) {
      const contrast = slopes[Math.round(((right - left) / (2 * reach) + 0.5) * (SLOPES - 1))];
      const rise = (right - left) / PIECES;
      let visible = 0;
      for (let piece = 0; piece < PIECES && visible + PIECES - piece > 0.6 * PIECES; piece += 1) {
        const value = contrast[piece * height + ((left + rise * (piece + 0.5) + 0.5) | 0)];
        values[piece] = value;
        visible += value < VISIBLE ? value / VISIBLE : 1;
      }
      if (visible < 0.6 * PIECES) continue;
      let strength = 0;
      for (const value of values) strength += Math.min(1, value / STRONG);
      const base = (0.3 * visible + 0.35 * strength) / PIECES;
      if (base + 0.35 <= minScore) continue;
      const score = base + 0.35 * Math.min(1, weakPiece(values) / WEAKEST);
      // A lone weak line can never pay for itself.
      if (score > minScore) lines.push({ left, right, score });
    }
  }

  lines.sort((a, b) => b.score - a.score);
  const rivals = new Map<number, Edge[]>();
  const choice: Edge[] = [];
  for (const line of lines) {
    const place = Math.round((line.left + line.right) / 8);
    const near = rivals.get(place) ?? [];
    if (near.length >= RIVALS) continue;
    const same = [place - 1, place, place + 1].some((p) => rivals.get(p)?.some((o) => Math.abs(o.left - line.left) <= 2 && Math.abs(o.right - line.right) <= 2));
    if (same) continue;
    rivals.set(place, [...near, line]);
    choice.push(line);
  }
  choice.sort((a, b) => a.left + a.right - (b.left + b.right));

  // Best chain of lines from top to bottom.
  const total: number[] = [];
  const previous: number[] = [];
  let last = -1;
  choice.forEach((line, i) => {
    total[i] = line.score - minScore;
    previous[i] = -1;
    for (let j = 0; j < i; j += 1) {
      const left = line.left - choice[j].left;
      const right = line.right - choice[j].right;
      if (Math.min(left, right) < 0.6 * minGap || (left + right) / 2 < minGap) continue;
      const bend = Math.max(0, Math.abs(left - right) / (x1 - x0) - FREE_BEND);
      const sum = total[j] + line.score - minScore - BEND_COST * bend;
      if (sum > total[i]) {
        total[i] = sum;
        previous[i] = j;
      }
    }
    if (last < 0 || total[i] > total[last]) last = i;
  });
  const chain: Edge[] = [];
  for (let i = last; i >= 0; i = previous[i]) chain.unshift(choice[i]);
  return { edges: chain, total: last < 0 ? 0 : total[last] };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** Where the books may stand along the photo: start and length of the searched windows, as shares of the width. */
const WINDOWS = [0.3, 0.45, 0.6].flatMap((length) => Array.from({ length: Math.floor((0.95 - length) / 0.1) + 1 }, (_, i) => [0.05 + 0.1 * i, length]));

export interface SpineWindow {
  x0: number;
  x1: number;
  /** How well books explain the window: compare it between the two ways a photo can be turned. */
  score: number;
}

/** Half the size, four times fewer pixels: enough to compare windows. */
function halved({ width, height, data, stride }: PixelImage): PixelImage {
  const w = width >> 1;
  const h = height >> 1;
  const out = new Uint8ClampedArray(w * h * 3);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const at = (2 * y * width + 2 * x) * stride;
      const under = at + width * stride;
      for (let c = 0; c < 3; c += 1) out[(y * w + x) * 3 + c] = (data[at + c] + data[at + stride + c] + data[under + c] + data[under + stride + c]) / 4;
    }
  }
  return { width: w, height: h, data: out, stride: 3 };
}

/** The part of the photo where the most books lie side by side over the greatest length. */
export function findWindow(image: PixelImage, minHeight: number): SpineWindow {
  const small = halved(image);
  let best: SpineWindow = { x0: Math.round(0.2 * image.width), x1: Math.round(0.8 * image.width), score: 0 };
  for (const [start, length] of WINDOWS) {
    const x0 = Math.round(start * image.width);
    const x1 = Math.round((start + length) * image.width) - 1;
    const score = bestChain(small, x0 >> 1, x1 >> 1, minHeight / 2, 0.7).total * Math.sqrt(length);
    if (score > best.score) best = { x0, x1, score };
  }
  return best;
}

/**
 * The spines inside `window`. That is only a part of the books, where a long title can pass for an edge. So they are
 * searched there first, then again over the usual length of what was found.
 */
export function findSpines(image: PixelImage, window: { x0: number; x1: number }, minHeight: number, minPrinted: number): SpineBand[] {
  const search = (from: number, to: number) =>
    extendBands(
      image,
      bandsBetween(withBorders(findEdges(image, from, to, minHeight), image.height), from, to, minHeight).filter((band) => printedShare(image, band) >= minPrinted)
    );
  const first = search(window.x0, window.x1);
  if (first.length < 3) return first;
  const inset = 0.03 * (window.x1 - window.x0);
  const from = Math.round(median(first.map((band) => band.x0)) + inset);
  const to = Math.round(median(first.map((band) => band.x1)) - inset);
  if (to - from < 1.1 * (window.x1 - window.x0)) return first;
  const second = search(from, to);
  // Fewer books over the longer range is normal (titles no longer cut them), far fewer is not.
  return second.length >= 0.6 * first.length ? second : first;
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

const copyBand = (band: SpineBand): SpineBand => ({
  x0: band.x0,
  x1: band.x1,
  top: [band.top[0], band.top[1]],
  bottom: [band.bottom[0], band.bottom[1]],
});

/** Colours that count as a change of surface, and the rows across the band where it must show: four of five. */
const CROSS_CONTRAST = 50;
const CROSS_ROWS = [0.2, 0.35, 0.5, 0.65, 0.8];

/**
 * Follows the edges of every band outwards, to the real ends of the book: the publisher and the volume number are
 * printed there. An end is where the colour inside the band turns into the shelf or the wall behind it along nearly
 * the whole thickness, and not both long edges go on beyond it (a shelf board or a longer neighbour may keep one
 * of them going). A book that starts beyond the search range is shrunk to its real start.
 */
export function extendBands(image: PixelImage, bands: SpineBand[]): SpineBand[] {
  const { width, height, data, stride } = image;
  const contrast = rowContrast(image);
  const step = Math.max(4, Math.round(width * 0.02));
  // Edges fade for a while (a gap in the print, a shadow): this much width is tolerated.
  const gapLimit = Math.max(2, Math.round(width * 0.03));
  // Colours are compared over a few columns: letters are thin and vanish in the median.
  const win = Math.max(3, Math.round(width * 0.005));
  const scratch = new Float64Array(win);
  const isEdge = (x: number, y: number) => {
    const row = Math.round(y);
    if (row < 1 || row >= height - 1) return false;
    const at = row * width + x;
    return Math.max(contrast[at], contrast[at - width], contrast[at + width]) >= MIN_EDGE;
  };

  return bands.map((band) => {
    if (!(band.x1 > band.x0)) return copyBand(band);
    const line = (l: [number, number], x: number) => lineAt(band, l, x);
    const rowAt = (x: number, t: number) => {
      const top = line(band.top, x);
      return Math.min(height - 1, Math.max(0, Math.round(top + (line(band.bottom, x) - top) * t)));
    };
    /** Share of the columns in [from, to) where an edge runs along the line. */
    const edgeShare = (l: [number, number], from: number, to: number) => {
      let hits = 0;
      let n = 0;
      for (let x = Math.max(0, from); x < Math.min(width, to); x += 1) {
        n += 1;
        if (isEdge(x, line(l, x))) hits += 1;
      }
      return n ? hits / n : 0;
    };
    /** The columns just beyond b, in direction s (-1 to the left, 1 to the right). */
    const beyond = (b: number, s: number): [number, number] => (s < 0 ? [b - step, b] : [b + 1, b + step + 1]);
    const alive = (b: number, s: number) => {
      const [from, to] = beyond(b, s);
      return edgeShare(band.top, from, to) >= 0.6 || edgeShare(band.bottom, from, to) >= 0.6;
    };
    const bothOn = (b: number, s: number) => {
      const [from, to] = beyond(b, s);
      return edgeShare(band.top, from, to) >= 0.6 && edgeShare(band.bottom, from, to) >= 0.6;
    };
    /** Median of the `win` columns from `start` in direction `dir`, on row fraction t, for one channel. */
    const median = (start: number, dir: number, t: number, c: number) => {
      for (let k = 0; k < win; k += 1) {
        const x = start + dir * k;
        scratch[k] = data[(rowAt(x, t) * width + x) * stride + c];
      }
      scratch.sort();
      return scratch[win >> 1];
    };
    /** The colour turns at b: inside the band (the side away from s) against the colour beyond b, along the thickness. */
    const turns = (b: number, s: number) => {
      if (b - win < 0 || b + win >= width) return false;
      let changed = 0;
      for (const t of CROSS_ROWS) {
        let diff = 0;
        for (let c = 0; c < 3; c += 1) diff = Math.max(diff, Math.abs(median(b, -s, t, c) - median(b + s, s, t, c)));
        if (diff >= CROSS_CONTRAST) changed += 1;
      }
      return changed >= 4;
    };
    /** Exact place of an end found near b: the first column, from outside, that belongs to the inside. */
    const refineEnd = (b: number, s: number) => {
      const deepIn = b - s * 3 * win;
      const deepOut = b + s * 3 * win;
      const inRange = (x: number) => x >= win && x < width - win;
      if (!inRange(deepIn) || !inRange(deepOut)) return b;
      const inside = CROSS_ROWS.map((t) => [0, 1, 2].map((c) => median(deepIn, -s, t, c)));
      const outside = CROSS_ROWS.map((t) => [0, 1, 2].map((c) => median(deepOut, s, t, c)));
      const distance = (x: number, t: number, ref: number[]) => {
        const at = (rowAt(x, t) * width + x) * stride;
        return Math.max(Math.abs(data[at] - ref[0]), Math.abs(data[at + 1] - ref[1]), Math.abs(data[at + 2] - ref[2]));
      };
      for (let c = deepOut; c !== deepIn - s; c -= s) {
        let inner = 0;
        CROSS_ROWS.forEach((t, j) => {
          if (distance(c, t, inside[j]) < distance(c, t, outside[j])) inner += 1;
        });
        if (inner * 2 > CROSS_ROWS.length) return c;
      }
      return b;
    };
    /** Walks outwards from `start`: stops at an end, or when no long edge has gone on for too long. */
    const walk = (start: number, s: number) => {
      let edge = start;
      for (let b = start + s; b - win >= 0 && b + win < width; b += s) {
        if (!bothOn(b, s) && turns(b, s)) return refineEnd(b, s);
        if (alive(b, s)) edge = b;
        else if (Math.abs(b - edge) > gapLimit) break;
      }
      return edge;
    };
    /** Moves a start that lies beyond the end of a short book inwards to that end, no further than `limit`. */
    const shrink = (from: number, s: number, limit: number) => {
      for (let b = from - s; s < 0 ? b <= limit : b >= limit; b -= s) {
        if (b - win < 0 || b + win >= width) break;
        if (!bothOn(b, s) && turns(b, s)) return refineEnd(b, s);
      }
      return from;
    };

    let x0 = Math.round(Math.max(0, band.x0));
    let x1 = Math.round(Math.min(width - 1, band.x1));
    if (x1 - x0 > 2 * step) {
      x0 = shrink(x0, -1, x1 - step);
      x1 = shrink(x1, 1, x0 + step);
    }
    x0 = walk(x0, -1);
    x1 = walk(x1, 1);
    return {
      x0,
      x1,
      top: [line(band.top, x0), line(band.top, x1)],
      bottom: [line(band.bottom, x0), line(band.bottom, x1)],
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

/** Columns sampled along a line when it is refined, and the clip: letters touching a line must not win alone. */
const REFINE_COLUMNS = 120;
const REFINE_CLIP = 2 * MIN_EDGE;
/** A moved line must put this much more of its length on an edge than the original position does. */
const REFINE_GAIN = 0.02;

/** One distinct line (y = at0 + slope * x) shared by the bands that have it, searched once. */
interface RefineLine {
  at0: number;
  slope: number;
  x0: number;
  x1: number;
  radius: number;
  /** Columns searched, and the refined heights at both of them (null: the line stays where it was). */
  xa: number;
  xb: number;
  moved: [number, number] | null;
}

/** Identity of a line: bands that share an edge compute the same key, whatever their own x range. */
function lineKey(band: SpineBand, line: [number, number]) {
  const slope = (line[1] - line[0]) / (band.x1 - band.x0);
  const at0 = line[0] - slope * band.x0;
  return { key: `${Math.round(at0 * 1000)}:${Math.round(slope * 1e6)}`, at0, slope };
}

/** Tries every pair of offsets (left, right) within the radius; keeps the one that lies on the strongest edge. */
function searchLine(image: PixelImage, line: RefineLine): [number, number] | null {
  const { width, height, data, stride } = image;
  line.xa = Math.min(width - 1, Math.max(0, Math.round(line.x0)));
  line.xb = Math.min(width - 1, Math.max(0, Math.round(line.x1)));
  const { xa, xb } = line;
  if (line.radius < 1 || xb - xa < 2) return null;

  const columns = new Int32Array(REFINE_COLUMNS);
  const along = new Float64Array(REFINE_COLUMNS);
  for (let i = 0; i < REFINE_COLUMNS; i += 1) {
    columns[i] = Math.round(xa + ((xb - xa) * i) / (REFINE_COLUMNS - 1));
    along[i] = (columns[i] - xa) / (xb - xa);
  }
  const score = (left: number, right: number) => {
    let sum = 0;
    for (let i = 0; i < REFINE_COLUMNS; i += 1) {
      const x = columns[i];
      const y = Math.min(height - 2, Math.max(1, Math.round(left + (right - left) * along[i])));
      const above = ((y - 1) * width + x) * stride;
      const below = ((y + 1) * width + x) * stride;
      const contrast = Math.max(Math.abs(data[above] - data[below]), Math.abs(data[above + 1] - data[below + 1]), Math.abs(data[above + 2] - data[below + 2]));
      sum += Math.min(REFINE_CLIP, contrast);
    }
    return sum / (REFINE_COLUMNS * REFINE_CLIP);
  };

  // Nearest offsets first: on a tie (a line of two rows of equal contrast) the closest one wins.
  const r = line.radius;
  const offsets: [number, number][] = [];
  for (let dl = -r; dl <= r; dl += 1) for (let dr = -r; dr <= r; dr += 1) offsets.push([dl, dr]);
  offsets.sort((a, b) => Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(b[0]) - Math.abs(b[1]) || a[0] - b[0] || a[1] - b[1]);

  const left = line.at0 + line.slope * xa;
  const right = line.at0 + line.slope * xb;
  const original = score(left, right);
  let best = original;
  let found: [number, number] = [left, right];
  for (const [dl, dr] of offsets) {
    const value = score(left + dl, right + dr);
    if (value > best) {
      best = value;
      found = [left + dl, right + dr];
    }
  }
  return best - original >= REFINE_GAIN ? found : null;
}

/**
 * Puts every band line on the strongest edge within a few pixels: the bands come from a small copy and are off by
 * a few pixels in the large photo. The search radius is 0.3% of the height, at least 4 px, and never more than a
 * fifth of the band's thickness. Bands sharing an edge get the same line. Order and count are kept; a band that
 * would invert is returned as it was.
 */
export function refineBands(image: PixelImage, bands: SpineBand[]): SpineBand[] {
  const { height } = image;
  const base = Math.max(4, Math.round(height * 0.003));
  const thickness = (band: SpineBand) => (band.bottom[0] + band.bottom[1] - band.top[0] - band.top[1]) / 2;
  const lines = new Map<string, RefineLine>();

  for (const band of bands) {
    if (!(band.x1 > band.x0)) continue;
    const radius = Math.min(base, Math.floor(0.2 * thickness(band)));
    for (const line of [band.top, band.bottom]) {
      const { key, at0, slope } = lineKey(band, line);
      const known = lines.get(key);
      if (known) {
        known.x0 = Math.min(known.x0, band.x0);
        known.x1 = Math.max(known.x1, band.x1);
        known.radius = Math.min(known.radius, radius);
      } else {
        lines.set(key, { at0, slope, x0: band.x0, x1: band.x1, radius, xa: 0, xb: 0, moved: null });
      }
    }
  }
  for (const line of lines.values()) line.moved = searchLine(image, line);

  const place = (band: SpineBand, line: [number, number]): [number, number] => {
    const known = lines.get(lineKey(band, line).key);
    if (!known?.moved) return [line[0], line[1]];
    const [l, r] = known.moved;
    const at = (x: number) => {
      const y = l + ((r - l) * (x - known.xa)) / (known.xb - known.xa);
      return Math.min(height - 1, Math.max(0, y));
    };
    return [at(band.x0), at(band.x1)];
  };

  return bands.map((band) => {
    if (!(band.x1 > band.x0)) return copyBand(band);
    const top = place(band, band.top);
    const bottom = place(band, band.bottom);
    const inverted = top[0] >= bottom[0] || top[1] >= bottom[1];
    return inverted ? copyBand(band) : { x0: band.x0, x1: band.x1, top, bottom };
  });
}
