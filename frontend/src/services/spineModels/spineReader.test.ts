import { beforeEach, describe, expect, it, vi } from "vitest";
import { pictureHeight } from "../spinePicture";
import { readBooks, readSpine, spineImage, spineResult, spineThickness, type Line, withMargin } from "./spineReader";
import { findLines, readLine } from "./textReader";
import type { Matrix, Picture, Pixels, Point, SpineBox, ReadingModels } from "./types";

vi.mock("./textReader", () => ({ findLines: vi.fn(), readLine: vi.fn() }));

const unused = async () => {
  throw new Error("the readers are mocked");
};
const models: ReadingModels = { textDetector: unused, textReader: unused, dict: [] };

/** A picture that remembers the matrices it was cut with. */
function fakePicture(width: number, height: number, cuts: Matrix[] = []): Picture {
  return {
    width,
    height,
    cut(matrix: Matrix, outWidth: number, outHeight: number): Pixels {
      cuts.push(matrix);
      return { width: outWidth, height: outHeight, data: new Uint8ClampedArray(outWidth * outHeight * 4) };
    },
    cutPicture(matrix: Matrix, outWidth: number, outHeight: number): Picture {
      cuts.push(matrix);
      return fakePicture(outWidth, outHeight, cuts);
    },
  };
}

/** The point `u` along and `v` across a book whose long side runs at `degrees` (y down), centred on (200, 200). */
function pointOf(degrees: number, u: number, v: number): Point {
  const a = (degrees * Math.PI) / 180;
  const d = [Math.cos(a), Math.sin(a)];
  const n = [-d[1], d[0]];
  return [200 + u * d[0] + v * n[0], 200 + u * d[1] + v * n[1]];
}

/** A spine `long` x `short` (100 x 20 by default) whose long side runs at `degrees`, centred on (200, 200). */
function spineAt(degrees: number, long = 100, short = 20): SpineBox {
  const corner = (u: number, v: number) => pointOf(degrees, u, v);
  return { quad: [corner(-long / 2, -short / 2), corner(long / 2, -short / 2), corner(long / 2, short / 2), corner(-long / 2, short / 2)], score: 0.9 };
}

/** Whether a quad has the same four corners as `expected`, in any order. */
function isQuad(actual: SpineBox["quad"], expected: Point[]): boolean {
  const same = (p: Point, q: Point) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6;
  return actual.every((p) => expected.some((q) => same(p, q))) && expected.every((q) => actual.some((p) => same(p, q)));
}

/** The picture of the spine turned a quarter (tall), as readSpine makes it. */
const isTurned = (picture: Picture) => picture.height > picture.width;

const line = (text: string, h = 10): Line => ({ text, conf: 0.95, size: 1, h, turn: 0, box: [0, 0, 1, 1] });

beforeEach(() => {
  vi.resetAllMocks();
  // The whole picture is one line of text, or the top half of a turned picture.
  vi.mocked(findLines).mockImplementation(async (picture) => [
    { x0: 0, y0: 0, x1: picture.width, y1: Math.min(picture.height, picture.width / 2) },
  ]);
});

describe("readSpine: the way the book stands", () => {
  it.each([80, 100, -80, -100])("a standing book (long side at %i degrees) is cut with its long side horizontal", async (degrees) => {
    const cuts: Matrix[] = [];
    vi.mocked(readLine).mockResolvedValue({ text: "ASTERIX", confidence: 0.95 });
    await readSpine(fakePicture(400, 400, cuts), spineAt(degrees), models);
    // Both sides of vertical turn the same way (the sine is the same), the tilt is the only difference.
    expect(cuts[0][2]).toBeCloseTo(Math.sin((80 * Math.PI) / 180), 6);
  });

  it.each([80, 100, -80, -100])("a standing book (%i degrees) is never read upside down on its turned picture", async (degrees) => {
    vi.mocked(readLine).mockResolvedValue({ text: "ASTERIX", confidence: 0.95 });
    await readSpine(fakePicture(400, 400), spineAt(degrees), models);
    const upsideDownTurned = vi.mocked(readLine).mock.calls.filter(([picture, , upsideDown]) => upsideDown && isTurned(picture));
    expect(upsideDownTurned).toHaveLength(0);
  });

  it("a book lying flat (10 degrees) is also read upside down on its turned picture", async () => {
    vi.mocked(readLine).mockResolvedValue({ text: "ASTERIX", confidence: 0.95 });
    await readSpine(fakePicture(400, 400), spineAt(10), models);
    const upsideDownTurned = vi.mocked(readLine).mock.calls.filter(([picture, , upsideDown]) => upsideDown && isTurned(picture));
    expect(upsideDownTurned.length).toBeGreaterThan(0);
  });
});

describe("readSpine: which lines are kept", () => {
  it("a big digit covering a small word is kept, with the word", async () => {
    vi.mocked(findLines).mockImplementation(async (picture) =>
      isTurned(picture)
        ? []
        : [
            { x0: 0, y0: 0, x1: 60, y1: 20 },
            { x0: 10, y0: 5, x1: 30, y1: 12 },
          ]
    );
    vi.mocked(readLine).mockImplementation(async (_picture, box) =>
      box.x1 === 60 ? { text: "7", confidence: 0.99 } : { text: "ABC", confidence: 0.95 }
    );
    const lines = await readSpine(fakePicture(400, 400), spineAt(0), models);
    expect(lines.map((l) => l.text).sort()).toEqual(["7", "ABC"]);
  });

  it("an upside-down title wins by weight: the other way up is noise", async () => {
    vi.mocked(findLines).mockImplementation(async (picture) => (isTurned(picture) ? [] : [{ x0: 0, y0: 0, x1: picture.width, y1: picture.height }]));
    vi.mocked(readLine).mockImplementation(async (_picture, _box, upsideDown) =>
      upsideDown ? { text: "LONG TITLE", confidence: 0.99 } : { text: "xzq", confidence: 0.7 }
    );
    const lines = await readSpine(fakePicture(400, 400), spineAt(0), models);
    expect(lines.map((l) => [l.text, l.turn])).toEqual([["LONG TITLE", 2]]);
  });
});

/** Boxes stacked down a spine, one line each, the first widths on top. */
const stacked = (widths: number[]) => widths.map((x1, i) => ({ x0: 0, y0: i * 10, x1, y1: i * 10 + 8 }));

describe("readSpine: which way up is read, and how often", () => {
  it("the two widest boxes are read both ways, the others only the way that is kept", async () => {
    vi.mocked(findLines).mockImplementation(async (picture) => (isTurned(picture) ? [] : stacked([100, 95, 90, 85, 80, 75])));
    vi.mocked(readLine).mockResolvedValue({ text: "ASTERIX", confidence: 0.95 });
    const lines = await readSpine(fakePicture(400, 400), spineAt(0, 100, 60), models);
    expect(lines).toHaveLength(6);
    // 2 boxes both ways (4 reads), then the 4 others one way: 8 reads where reading every box both ways took 12.
    expect(vi.mocked(readLine)).toHaveBeenCalledTimes(8);
  });

  it("the way that scores on the two widest boxes is the one kept, for the other boxes too", async () => {
    vi.mocked(findLines).mockImplementation(async (picture) => (isTurned(picture) ? [] : stacked([100, 90, 80, 70])));
    vi.mocked(readLine).mockImplementation(async (_picture, _box, upsideDown) =>
      upsideDown ? { text: "LONG TITLE", confidence: 0.99 } : { text: "xzq", confidence: 0.7 }
    );
    const lines = await readSpine(fakePicture(400, 400), spineAt(0, 100, 40), models);
    expect(lines.map((l) => [l.text, l.turn])).toEqual([
      ["LONG TITLE", 2],
      ["LONG TITLE", 2],
      ["LONG TITLE", 2],
      ["LONG TITLE", 2],
    ]);
    // Only the two widest boxes were read the way that was not kept.
    const readUprightWay = vi.mocked(readLine).mock.calls.filter(([picture, , upsideDown]) => !upsideDown && !isTurned(picture));
    expect(readUprightWay).toHaveLength(2);
  });

  it("when the two widest boxes score nothing, the next box decides the way up", async () => {
    vi.mocked(findLines).mockImplementation(async (picture) => (isTurned(picture) ? [] : stacked([100, 90, 80])));
    vi.mocked(readLine).mockImplementation(async (_picture, box, upsideDown) =>
      box.x1 === 80 && upsideDown ? { text: "LONG TITLE", confidence: 0.99 } : { text: "", confidence: 0 }
    );
    const lines = await readSpine(fakePicture(400, 400), spineAt(0, 100, 40), models);
    expect(lines.map((l) => [l.text, l.turn])).toEqual([["LONG TITLE", 2]]);
    // Box 1 and box 2 both ways, then box 3 both ways until it scores: 6 reads.
    expect(vi.mocked(readLine)).toHaveBeenCalledTimes(6);
  });
});

/** Two lines of text one above the other on a 100 x 40 spine. A picture of half the height (a book) reads its one line. */
function stackedWords(first: string, second: string): void {
  vi.mocked(findLines).mockImplementation(async (picture) => {
    if (isTurned(picture)) return [];
    if (picture.height === 40) {
      return [
        { x0: 0, y0: 2, x1: 100, y1: 14 },
        { x0: 0, y0: 26, x1: 100, y1: 38 },
      ];
    }
    return [{ x0: 0, y0: 0, x1: picture.width, y1: picture.height }];
  });
  vi.mocked(readLine).mockImplementation(async (_picture, box) => ({ text: box.y0 < 20 ? first : second, confidence: 0.95 }));
}

describe("readBooks: a spine that holds two books", () => {
  it.each([0, 10, 80, -100])("the same words written twice, one above the other, cut the spine in two (%i degrees)", async (degrees) => {
    stackedWords("ASTERIX", "ASTERIX");
    const books = await readBooks(fakePicture(400, 400), spineAt(degrees, 100, 40), models);
    expect(books).toHaveLength(2);
    // The two halves of the spine, in the spine's own axes: across it, from -20 to 0 and from 0 to 20.
    const quads = books.map((b) => b.spine.quad);
    const top = [pointOf(degrees, -50, -20), pointOf(degrees, 50, -20), pointOf(degrees, 50, 0), pointOf(degrees, -50, 0)];
    const bottom = [pointOf(degrees, -50, 0), pointOf(degrees, 50, 0), pointOf(degrees, 50, 20), pointOf(degrees, -50, 20)];
    expect(quads.some((q) => isQuad(q, top))).toBe(true);
    expect(quads.some((q) => isQuad(q, bottom))).toBe(true);
    expect(books.map((b) => b.lines.map((l) => l.text))).toEqual([["ASTERIX"], ["ASTERIX"]]);
  });

  it("a title on two lines with different words is not split", async () => {
    stackedWords("ASTERIX", "OBELIX");
    const spine = spineAt(0, 100, 40);
    const books = await readBooks(fakePicture(400, 400), spine, models);
    expect(books).toHaveLength(1);
    expect(books[0].spine).toBe(spine);
    expect(books[0].lines.map((l) => l.text)).toEqual(["ASTERIX", "OBELIX"]);
  });

  it("one long word repeated side by side on the same row is not split", async () => {
    vi.mocked(findLines).mockImplementation(async (picture) =>
      isTurned(picture)
        ? []
        : [
            { x0: 0, y0: 2, x1: 45, y1: 14 },
            { x0: 50, y0: 2, x1: 95, y1: 14 },
          ]
    );
    vi.mocked(readLine).mockResolvedValue({ text: "ABRACADABRA", confidence: 0.95 });
    const books = await readBooks(fakePicture(400, 400), spineAt(0, 100, 40), models);
    expect(books).toHaveLength(1);
  });
});

describe("spineResult", () => {
  it("drops the volume-only lines from the title", () => {
    expect(spineResult([line("Asterix"), line("Tome 3")])).toEqual({ title: "Asterix", volume: 3 });
  });

  it("a 'vol.' number beats a lone number, a lone number beats a number after a title, which beats a roman numeral", () => {
    expect(spineResult([line("Tintin", 30), line("3", 10), line("Vol. 5", 12)]).volume).toBe(5);
    expect(spineResult([line("Asterix 5", 30), line("12", 10)]).volume).toBe(12);
    expect(spineResult([line("Asterix 5", 30), line("IV", 10)]).volume).toBe(5);
    expect(spineResult([line("IV", 10)]).volume).toBe(4);
  });

  it("among numbers of the same kind, the tallest wins", () => {
    expect(spineResult([line("9", 10), line("4", 30)]).volume).toBe(4);
  });

  it("a 0 is no volume", () => {
    expect(spineResult([line("Blake"), line("0", 12)]).volume).toBeUndefined();
    expect(spineResult([line("Blake 0", 20)]).volume).toBeUndefined();
    expect(spineResult([line("vol. 0", 12), line("Blake", 20)]).volume).toBeUndefined();
  });
});

/**
 * Parity with read_shelf.py: spine_result on these lists, computed with ml/.venv/bin/python (read_shelf.spine_result).
 * Every case is a list of [text, height] in reading order.
 */
const PARITY: Array<{ lines: Array<[string, number]>; title: string; volume: number | null }> = [
  { lines: [["Asterix", 40], ["Tome 3", 20]], title: "Asterix", volume: 3 },
  { lines: [["Harry Potter", 30], ["7", 15]], title: "Harry Potter", volume: 7 },
  { lines: [["Tintin", 30], ["3", 10], ["Vol. 5", 12]], title: "Tintin", volume: 5 },
  { lines: [["Asterix 5", 30], ["12", 10]], title: "Asterix 5", volume: 12 },
  { lines: [["Asterix 5", 30], ["IV", 10]], title: "Asterix 5 IV", volume: 5 },
  { lines: [["IV", 10]], title: "IV", volume: 4 },
  { lines: [["Blake", 20], ["0", 12]], title: "Blake", volume: null },
  { lines: [["Blake 0", 20]], title: "Blake 0", volume: null },
  { lines: [["vol. 0", 12], ["Blake", 20]], title: "Blake", volume: null },
  { lines: [["Thorgal", 25], ["9", 10], ["4", 30]], title: "Thorgal", volume: 4 },
  { lines: [["Le Petit Prince", 25], ["Tome II", 10]], title: "Le Petit Prince Tome II", volume: 2 },
  { lines: [["L'Ile", 20], ["#12", 10]], title: "L'Ile", volume: 12 },
  { lines: [["Ma Vie Tome XI", 20]], title: "Ma Vie Tome XI", volume: null },
  { lines: [["Titeuf", 30], ["Tome 1", 10], ["Tome 2", 10]], title: "Titeuf", volume: 2 },
  { lines: [["Blake et Mortimer", 25], ["T.12", 10], ["12 ", 8]], title: "Blake et Mortimer 12 ", volume: 12 },
];

describe("spineResult matches read_shelf.spine_result", () => {
  it.each(PARITY)("$lines -> $title, $volume", ({ lines, title, volume }) => {
    const result = spineResult(lines.map(([text, h]) => line(text, h)));
    expect(result).toEqual({ title, volume: volume ?? undefined });
  });
});

describe("withMargin", () => {
  it("adds 15 % of the thickness and 2 % of the length around a standing spine", () => {
    const { quad, score } = withMargin({ quad: [[100, 100], [200, 100], [200, 1100], [100, 1100]], score: 0.9 });
    const xs = quad.map(([x]) => x);
    const ys = quad.map(([, y]) => y);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map((n) => Math.round(n * 10) / 10)).toEqual([92.5, 207.5, 90, 1110]);
    expect(score).toBe(0.9);
  });
});

describe("spineImage: the picture kept with a book, at its size on the photo", () => {
  it("is as thick as the spine is on the photo, and as long as it is", () => {
    const out = spineImage(fakePicture(1000, 1000), spineAt(0, 300, 60), 0, pictureHeight(spineThickness(spineAt(0, 300, 60))));
    expect(out.width).toBe(300);
    expect(out.height).toBe(60);
  });

  it("is scaled down to the longest side allowed, its height with it", () => {
    const out = spineImage(fakePicture(4000, 4000), spineAt(0, 3000, 100), 0, 100, 1600);
    expect(out.width).toBe(1600);
    expect(out.height).toBe(53);
  });

  it("keeps the picture of the spine as tall as the spine, within the minimum and the maximum", () => {
    expect(pictureHeight(spineThickness(spineAt(0, 300, 20)))).toBe(44);
    expect(pictureHeight(spineThickness(spineAt(0, 300, 90)))).toBe(90);
    expect(pictureHeight(spineThickness(spineAt(0, 300, 400)))).toBe(160);
  });

  it("is turned the way its text runs, with its height and width exchanged", () => {
    const out = spineImage(fakePicture(1000, 1000), spineAt(0, 300, 60), 1, 60, 1600);
    expect(out.width).toBe(60);
    expect(out.height).toBe(300);
  });
});
