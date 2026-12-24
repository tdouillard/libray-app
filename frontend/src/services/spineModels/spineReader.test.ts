import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSpine, spineResult, type Line } from "./spineReader";
import { findLines, readLine } from "./textReader";
import type { Matrix, Picture, Pixels, SpineBox, SpineModels } from "./types";

vi.mock("./textReader", () => ({ findLines: vi.fn(), readLine: vi.fn() }));

const unused = async () => {
  throw new Error("the readers are mocked");
};
const models: SpineModels = { spineDetector: unused, textDetector: unused, textReader: unused, dict: [] };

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

/** A spine 100 x 20 whose long side runs at `degrees` (y down), centred on (200, 200). */
function spineAt(degrees: number): SpineBox {
  const a = (degrees * Math.PI) / 180;
  const d = [Math.cos(a), Math.sin(a)];
  const n = [-d[1], d[0]];
  const corner = (u: number, v: number): [number, number] => [200 + u * d[0] + v * n[0], 200 + u * d[1] + v * n[1]];
  return { quad: [corner(-50, -10), corner(50, -10), corner(50, 10), corner(-50, 10)], score: 0.9 };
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
