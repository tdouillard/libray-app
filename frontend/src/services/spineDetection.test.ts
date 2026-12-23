import { describe, expect, it } from "vitest";
import { bandsBetween, extendBands, findEdges, printedShare, withBorders, type Edge, type PixelImage } from "./spineDetection";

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

  it("ignores short broken strokes imitating text at minScore 0.84", () => {
    // Five lines of text: strokes 5 px wide, 4 px apart, 2 px thick, on a light background.
    const data = new Uint8ClampedArray(WIDTH * HEIGHT * 3).fill(220);
    for (const line of [20, 32, 44, 56, 68]) {
      for (let x = 0; x < WIDTH; x += 1) {
        if (x % 9 >= 5) continue;
        for (const y of [line, line + 1]) data.set(DARK, (y * WIDTH + x) * 3);
      }
    }
    expect(findEdges({ width: WIDTH, height: HEIGHT, data, stride: 3 }, 0, WIDTH - 1, 10, 0.84)).toEqual([]);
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

describe("printedShare", () => {
  it("tells a printed spine from a blank shelf", () => {
    expect(printedShare(book(true), band)).toBeGreaterThan(0.4);
    expect(printedShare(book(false), band)).toBe(0);
  });
});
