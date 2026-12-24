import { describe, expect, it } from "vitest";
import { cutSpinePixels } from "./spineCut";
import type { PixelImage, SpineBand } from "./spineDetection";

const CREAM = [230, 230, 200];
const RED = [200, 40, 40];
const BLUE = [40, 40, 200];
const GREEN = [40, 200, 60];
const DARK = [30, 30, 30];

/** A photo painted by `colour(x, y)` (RGB), RGBA in memory. */
function paint(width: number, height: number, colour: (x: number, y: number) => number[]): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set([...colour(x, y), 255], (y * width + x) * 4);
  }
  return { width, height, data, stride: 4 };
}

/** Neighbours are pure red or pure blue: far from the cream of the book. */
const isNeighbour = (data: Uint8ClampedArray, at: number) => data[at] - data[at + 1] > 100 || data[at + 2] - data[at] > 100;

// A cream book leaning from x = 100 to x = 300: 60 px thick at the left end, 80 px at the right end. Red above, blue below.
const leaningBand: SpineBand = { x0: 100, x1: 300, top: [100, 120], bottom: [160, 200] };
const leaningPhoto = paint(400, 300, (x, y) => {
  if (x < 100 || x > 300) return DARK;
  const top = 100 + (20 * (x - 100)) / 200;
  const bottom = 160 + (40 * (x - 100)) / 200;
  if (y < top) return RED;
  if (y >= bottom) return BLUE;
  return CREAM;
});

describe("cutSpinePixels", () => {
  it("cuts a leaning book of different thickness at both ends without any neighbour colour inside", () => {
    const cut = cutSpinePixels(leaningPhoto, leaningBand, 44);
    expect(cut.height).toBe(44);
    // Mean thickness 70 px, length 200 px plus 1% at each end: 44 * 204 / 72.8 = 123.3.
    expect(cut.width).toBe(123);
    expect(cut.data).toHaveLength(cut.width * cut.height * 4);
    // Top and bottom rows keep a margin that may touch the neighbours; the rows between do not.
    for (let y = 1; y < cut.height - 1; y += 1) {
      for (let x = 0; x < cut.width; x += 1) {
        expect(isNeighbour(cut.data, (y * cut.width + x) * 4)).toBe(false);
      }
    }
    // And it is mostly the book.
    let cream = 0;
    for (let i = 0; i < cut.width * cut.height; i += 1) if (cut.data[i * 4] > 200) cream += 1;
    expect(cream / (cut.width * cut.height)).toBeGreaterThan(0.85);
  });

  it("is landscape, opaque, and runs the spine's length along the width", () => {
    // Green print on the left part of the spine only: it must come out on the left.
    const photo = paint(400, 300, (x, y) => {
      if (x < 100 || x > 300) return DARK;
      const top = 100 + (20 * (x - 100)) / 200;
      const bottom = 160 + (40 * (x - 100)) / 200;
      if (y < top || y >= bottom) return DARK;
      return x < 150 ? GREEN : CREAM;
    });
    const cut = cutSpinePixels(photo, leaningBand, 44);
    expect(cut.width).toBeGreaterThan(cut.height);
    const pixel = (x: number, y: number) => Array.from(cut.data.slice((y * cut.width + x) * 4, (y * cut.width + x) * 4 + 4));
    const left = pixel(15, 22);
    const right = pixel(cut.width - 15, 22);
    expect(left[1]).toBeGreaterThan(150);
    expect(left[0]).toBeLessThan(120);
    expect(right[0]).toBeGreaterThan(200);
    expect(right[3]).toBe(255);
  });

  it("averages when shrinking, so fine stripes do not alias to one colour", () => {
    // Alternating one-pixel columns of dark and cream: averaging gives a flat mid tone, skipping would not.
    const stripes = paint(400, 300, (x, y) => (y >= 100 && y < 160 ? (x % 2 ? CREAM : DARK) : DARK));
    const cut = cutSpinePixels(stripes, { x0: 100, x1: 300, top: [100, 100], bottom: [160, 160] }, 20);
    const mid = cut.data[(10 * cut.width + Math.floor(cut.width / 2)) * 4];
    expect(mid).toBeGreaterThan(90);
    expect(mid).toBeLessThan(170);
  });
});

describe("cutSpinePixels speed", () => {
  it("cuts 40 spines of a 3200 x 2400 photo in a reasonable time (generous: CI machines are slow)", () => {
    const photo: PixelImage = { width: 3200, height: 2400, data: new Uint8ClampedArray(3200 * 2400 * 4).fill(128), stride: 4 };
    const started = performance.now();
    for (let m = 0; m < 40; m += 1) {
      const top = 58 * m + 22;
      cutSpinePixels(photo, { x0: 600, x1: 2600, top: [top, top], bottom: [top + 58, top + 58] }, 44);
    }
    expect(performance.now() - started).toBeLessThan(10000);
  });
});
