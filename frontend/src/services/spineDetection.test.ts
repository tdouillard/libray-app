import { describe, expect, it } from "vitest";
import { bandsBetween, extendBands, findEdges, findSpines, findWindow, printedShare, refineBands, withBorders, type Edge, type PixelImage, type SpineBand } from "./spineDetection";

const WIDTH = 200;
const HEIGHT = 120;
const DARK = [30, 30, 30];
const LIGHT = [220, 220, 220];

/** Horizontal bands: the colour alternates each time a boundary row (possibly sloped) is crossed. */
function bands(boundaries: (x: number) => number[]): PixelImage {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 3);
  for (let x = 0; x < WIDTH; x += 1) {
    const rows = boundaries(x);
    for (let y = 0; y < HEIGHT; y += 1) {
      const index = rows.filter((row) => y >= Math.round(row)).length;
      data.set(index % 2 ? LIGHT : DARK, (y * WIDTH + x) * 3);
    }
  }
  return { width: WIDTH, height: HEIGHT, data, stride: 3 };
}

/** The line is within two pixels of the expected height at both ends. */
function expectEdge(edge: Edge, left: number, right: number) {
  expect(Math.abs(edge.left - left)).toBeLessThanOrEqual(2);
  expect(Math.abs(edge.right - right)).toBeLessThanOrEqual(2);
}

describe("findEdges", () => {
  it("finds one straight edge at each boundary between bands", () => {
    const edges = findEdges(bands(() => [40, 80]), 0, WIDTH - 1, 10);
    expect(edges).toHaveLength(2);
    expectEdge(edges[0], 40, 40);
    expectEdge(edges[1], 80, 80);
  });

  it("follows a leaning boundary at both ends", () => {
    const edges = findEdges(bands((x) => [50 + (10 * x) / (WIDTH - 1), 90 + (10 * x) / (WIDTH - 1)]), 0, WIDTH - 1, 10);
    expect(edges).toHaveLength(2);
    expectEdge(edges[0], 50, 60);
    expectEdge(edges[1], 90, 100);
  });

  it("finds no edge on a flat image", () => {
    expect(findEdges(bands(() => []), 0, WIDTH - 1, 10)).toEqual([]);
  });

  it("ignores short broken strokes imitating text ", () => {
    // Five lines of text: words of strokes 5 px wide, 4 px apart, 2 px thick, on a light background.
    const data = new Uint8ClampedArray(WIDTH * HEIGHT * 3).fill(220);
    for (const line of [20, 32, 44, 56, 68]) {
      for (let x = 0; x < WIDTH; x += 1) {
        if (x % 9 >= 5 || x % 60 >= 40) continue;
        for (const y of [line, line + 1]) data.set(DARK, (y * WIDTH + x) * 3);
      }
    }
    expect(findEdges({ width: WIDTH, height: HEIGHT, data, stride: 3 }, 0, WIDTH - 1, 10)).toEqual([]);
  });
});

describe("withBorders", () => {
  it("adds the top and the bottom of the photo", () => {
    const edge: Edge = { left: 40, right: 40, score: 0.9 };
    expect(withBorders([edge], 120)).toEqual([
      { left: 0, right: 0, score: 0 },
      edge,
      { left: 119, right: 119, score: 0 },
    ]);
  });
});

describe("bandsBetween", () => {
  it("makes a band between each pair of neighbouring edges", () => {
    const edges = withBorders(
      [
        { left: 40, right: 40, score: 1 },
        { left: 80, right: 80, score: 1 },
      ],
      120
    );
    const found = bandsBetween(edges, 0, WIDTH - 1, 10);
    expect(found).toHaveLength(3);
    expect(found[1]).toEqual({ x0: 0, x1: WIDTH - 1, top: [40, 40], bottom: [80, 80] });
  });

  it("drops bands thinner than minHeight and keeps bands of exactly minHeight", () => {
    const edges: Edge[] = [
      { left: 0, right: 0, score: 0 },
      { left: 40, right: 40, score: 1 },
      { left: 49, right: 49, score: 1 },
      { left: 59, right: 59, score: 1 },
    ];
    const found = bandsBetween(edges, 0, WIDTH - 1, 10);
    expect(found.map((b) => b.top[0])).toEqual([0, 49]);
  });

  it("measures the height of a leaning band between its two sides", () => {
    const edges: Edge[] = [
      { left: 40, right: 50, score: 1 },
      { left: 80, right: 90, score: 1 },
    ];
    expect(bandsBetween(edges, 0, WIDTH - 1, 40)).toEqual([{ x0: 0, x1: WIDTH - 1, top: [40, 50], bottom: [80, 90] }]);
    expect(bandsBetween(edges, 0, WIDTH - 1, 41)).toEqual([]);
  });
});

/** A light book from x = 40 to x = 160 between two rows, on a dark background, with or without a printed title. */
function book(printed: boolean): PixelImage {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 3).fill(30);
  for (let y = 40; y < 80; y += 1) for (let x = 40; x < 160; x += 1) data.set(LIGHT, (y * WIDTH + x) * 3);
  if (printed) for (let y = 55; y < 65; y += 1) for (let x = 70; x < 130; x += 1) if (x % 6 < 3) data.set(DARK, (y * WIDTH + x) * 3);
  return { width: WIDTH, height: HEIGHT, data, stride: 3 };
}
const band = { x0: 80, x1: 120, top: [40, 40] as [number, number], bottom: [80, 80] as [number, number] };

describe("extendBands", () => {
  it("follows the edges to the ends of the book", () => {
    const [extended] = extendBands(book(false), [band]);
    expect(Math.abs(extended.x0 - 40)).toBeLessThanOrEqual(4);
    expect(Math.abs(extended.x1 - 160)).toBeLessThanOrEqual(4);
    expect(extended.top).toEqual([40, 40]);
  });
});

describe("findWindow and findSpines", () => {
  /** Eight leaning books of the same light colour, with only a thin dark gap between them, from x = 80 to x = 320. */
  function shelf(): PixelImage {
    const [width, height] = [400, 300];
    const data = new Uint8ClampedArray(width * height * 3).fill(120);
    for (let x = 80; x < 320; x += 1) {
      for (let y = 0; y < height; y += 1) {
        const across = y - 0.15 * (x - 80) - 10;
        if (across < 0 || across >= 240) continue;
        const inBook = across % 30;
        const letter = inBook > 10 && inBook < 18 && x > 120 && x < 260 && x % 40 < 28 && x % 7 < 4;
        data.set(inBook < 1.5 || letter ? [40, 40, 40] : LIGHT, (y * width + x) * 3);
      }
    }
    return { width, height, data, stride: 3 };
  }

  it("separates leaning books that only a thin gap divides, and stops at their ends", () => {
    const image = shelf();
    const spines = findSpines(image, findWindow(image, 9), 9, 0.06).filter((spine) => spine.bottom[0] - spine.top[0] > 20);
    expect(spines.length).toBeGreaterThanOrEqual(7);
    for (const spine of spines.slice(1, -1)) {
      expect(Math.abs(spine.bottom[0] - spine.top[0] - 30)).toBeLessThanOrEqual(3);
      expect(Math.abs(spine.x0 - 80)).toBeLessThanOrEqual(12);
      expect(Math.abs(spine.x1 - 320)).toBeLessThanOrEqual(12);
    }
  });

  it("scores the photo higher when the books lie flat than when they stand", () => {
    const flat = shelf();
    const data = new Uint8ClampedArray(flat.width * flat.height * 3);
    for (let y = 0; y < flat.height; y += 1)
      for (let x = 0; x < flat.width; x += 1) for (let c = 0; c < 3; c += 1) data[(x * flat.height + y) * 3 + c] = flat.data[(y * flat.width + x) * 3 + c];
    const standing: PixelImage = { width: flat.height, height: flat.width, data, stride: 3 };
    expect(findWindow(flat, 9).score).toBeGreaterThan(2 * findWindow(standing, 9).score);
  });
});

describe("printedShare", () => {
  it("tells a printed spine from a blank shelf", () => {
    expect(printedShare(book(true), band)).toBeGreaterThan(0.4);
    expect(printedShare(book(false), band)).toBe(0);
  });
});

/** A photo painted by `colour(x, y)` (RGB), RGBA in memory. */
function paint(width: number, height: number, colour: (x: number, y: number) => number[]): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set([...colour(x, y), 255], (y * width + x) * 4);
  }
  return { width, height, data, stride: 4 };
}

const MID = [120, 120, 120];
const inBook = (x: number, y: number, x0: number, x1: number, y0 = 40, y1 = 80) => x >= x0 && x < x1 && y >= y0 && y < y1;

describe("refineBands", () => {
  // Dark above row 60, light from 60 to 99, dark from 100: the edges are at 60 and 100.
  const stripe = paint(WIDTH, HEIGHT, (_, y) => (y >= 60 && y < 100 ? LIGHT : DARK));

  it("moves a line that is 3 px off onto the edge", () => {
    const [refined] = refineBands(stripe, [{ x0: 20, x1: 180, top: [57, 57], bottom: [103, 103] }]);
    expect(Math.abs(refined.top[0] - 60)).toBeLessThanOrEqual(1);
    expect(Math.abs(refined.top[1] - 60)).toBeLessThanOrEqual(1);
    expect(Math.abs(refined.bottom[0] - 100)).toBeLessThanOrEqual(1);
    expect(Math.abs(refined.bottom[1] - 100)).toBeLessThanOrEqual(1);
  });

  it("keeps a line where no position is on a better edge", () => {
    const flat = paint(WIDTH, HEIGHT, () => DARK);
    const bands: SpineBand[] = [{ x0: 20, x1: 180, top: [57, 57], bottom: [103, 103] }];
    expect(refineBands(flat, bands)).toEqual(bands);
  });

  it("gives a shared edge the same line for both neighbours", () => {
    // Edges leaning by 2 px over the width: y = 58 + x / 50 and y = 100 + x / 50.
    const leaning = paint(WIDTH, HEIGHT, (x, y) => {
      const s = 58 + x / 50;
      const t = 100 + x / 50;
      return y >= s && y < t ? LIGHT : DARK;
    });
    const above: SpineBand = { x0: 20, x1: 180, top: [20, 20], bottom: [61.4, 64.6] };
    const below: SpineBand = { x0: 20, x1: 180, top: [61.4, 64.6], bottom: [103.4, 106.6] };
    const [a, b] = refineBands(leaning, [above, below]);
    expect(a.bottom).toEqual(b.top);
    expect(Math.abs(a.bottom[0] - 58.4)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(a.bottom[1] - 61.6)).toBeLessThanOrEqual(1.5);
  });

  it("keeps order and count, and never inverts a band", () => {
    const bands: SpineBand[] = [
      { x0: 20, x1: 180, top: [57, 57], bottom: [103, 103] },
      { x0: 20, x1: 180, top: [59, 59], bottom: [61, 61] },
    ];
    const refined = refineBands(stripe, bands);
    expect(refined).toHaveLength(2);
    for (const band of refined) expect(band.top[0]).toBeLessThan(band.bottom[0]);
  });
});

/** A light book from x0 to x1 between rows 40 and 80, on a dark background; `extra` paints over it. */
function scene(x0: number, x1: number, extra?: (x: number, y: number) => number[] | null) {
  return paint(WIDTH, HEIGHT, (x, y) => extra?.(x, y) ?? (inBook(x, y, x0, x1) ? LIGHT : DARK));
}

describe("extendBands ends", () => {
  it("stops at the end of a book shorter than its neighbour, which goes on", () => {
    // The book is light from 40 to 120, the neighbour below (rows 80 to 110) goes on to x = 160.
    const image = paint(WIDTH, HEIGHT, (x, y) => {
      if (inBook(x, y, 40, 120)) return LIGHT;
      if (x >= 40 && x < 160 && y >= 80 && y < 110) return MID;
      return DARK;
    });
    const [extended] = extendBands(image, [{ x0: 60, x1: 100, top: [40, 40], bottom: [80, 80] }]);
    expect(Math.abs(extended.x0 - 40)).toBeLessThanOrEqual(2);
    expect(Math.abs(extended.x1 - 119)).toBeLessThanOrEqual(2);
  });

  it("keeps a publisher block at the foot, which is followed by more book", () => {
    // Light book from 40 to 160; a mid-grey block from 120 to 140 across the whole thickness.
    const image = scene(40, 160, (x, y) => (inBook(x, y, 120, 140) ? MID : null));
    const [extended] = extendBands(image, [{ x0: 60, x1: 100, top: [40, 40], bottom: [80, 80] }]);
    expect(Math.abs(extended.x0 - 40)).toBeLessThanOrEqual(2);
    expect(Math.abs(extended.x1 - 159)).toBeLessThanOrEqual(2);
  });

  it("shrinks a search range that starts beyond the end of a short book", () => {
    const image = scene(40, 120);
    const [extended] = extendBands(image, [{ x0: 10, x1: 150, top: [40, 40], bottom: [80, 80] }]);
    expect(Math.abs(extended.x0 - 40)).toBeLessThanOrEqual(2);
    expect(Math.abs(extended.x1 - 119)).toBeLessThanOrEqual(2);
  });
});

describe("refineBands speed", () => {
  it("refines 40 bands of a 3200 x 2400 photo well under a second", () => {
    const W = 3200;
    const H = 2400;
    const edgeAt = (m: number) => 58 * m + 20;
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y += 1) {
      let index = 0;
      for (let m = 0; m <= 40; m += 1) if (y >= edgeAt(m)) index += 1;
      const value = index % 2 ? 220 : 30;
      for (let x = 0; x < W; x += 1) {
        const at = (y * W + x) * 4;
        data[at] = value;
        data[at + 1] = value;
        data[at + 2] = value;
        data[at + 3] = 255;
      }
    }
    const image: PixelImage = { width: W, height: H, data, stride: 4 };
    const bands: SpineBand[] = Array.from({ length: 40 }, (_, m) => ({
      x0: 600,
      x1: 2600,
      top: [edgeAt(m) + 2, edgeAt(m) + 2],
      bottom: [edgeAt(m + 1) + 2, edgeAt(m + 1) + 2],
    }));

    const started = performance.now();
    const refined = refineBands(image, bands);
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(1000);
    refined.forEach((band, m) => {
      expect(Math.abs(band.top[0] - edgeAt(m))).toBeLessThanOrEqual(1);
      expect(Math.abs(band.bottom[1] - edgeAt(m + 1))).toBeLessThanOrEqual(1);
    });
  });
});
