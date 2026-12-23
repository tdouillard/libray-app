import { describe, expect, it } from "vitest";
import type { Box, OcrWord } from "./shelfAnalysis";
import { contrastGray, mergeReadings, repairSpellings, splitBooks, wordsToText } from "./spineReading";

const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });
const word = (text: string, confidence: number, at: Box): OcrWord => ({ text, confidence, box: at });

describe("mergeReadings", () => {
  it("keeps the word two readings agree on over one more confident different reading", () => {
    const place = box(0, 0, 100, 20);
    const merged = mergeReadings([
      [word("JEREMIAH", 70, place)],
      [word("JEREMIAH", 65, place)],
      [word("JEREMIAN", 90, place)],
    ]);
    expect(merged.map((w) => w.text)).toEqual(["JEREMIAH"]);
  });

  it("keeps words at different places from different readings", () => {
    const merged = mergeReadings([
      [word("DUNE", 80, box(0, 0, 60, 20))],
      [word("FRANK", 80, box(100, 0, 180, 20))],
    ]);
    expect(merged.map((w) => w.text).sort()).toEqual(["DUNE", "FRANK"]);
  });

  it("drops low-confidence noise", () => {
    const merged = mergeReadings([
      [
        word("PLOUF", 20, box(0, 0, 60, 20)),
        word("||", 95, box(0, 30, 10, 40)),
        word("12", 50, box(0, 45, 20, 60)),
        word("DUNE", 85, box(0, 65, 60, 85)),
      ],
    ]);
    expect(merged.map((w) => w.text)).toEqual(["DUNE"]);
  });
});

describe("wordsToText", () => {
  it("reads the words from left to right", () => {
    const text = wordsToText([
      word("B", 90, box(100, 0, 140, 20)),
      word("A", 90, box(0, 0, 40, 20)),
      word("C", 90, box(200, 0, 240, 20)),
    ]);
    expect(text).toBe("A B C");
  });

  it("reads a two-line spine line by line", () => {
    const text = wordsToText([
      word("LES", 90, box(0, 0, 60, 20)),
      word("MISERABLES", 90, box(70, 0, 190, 20)),
      word("TOME", 90, box(0, 25, 50, 45)),
      word("2", 90, box(60, 25, 70, 45)),
    ]);
    expect(text).toBe("LES MISERABLES TOME 2");
  });
});

describe("repairSpellings", () => {
  it("repairs a misread series name and leaves rare unrelated words alone", () => {
    const texts = ["HERMANN JEREMIAH 13", "JEREMIAH 14", "JEREMIAH 15", "JEREMIAN 38 KURDY"];
    expect(repairSpellings(texts)).toEqual(["HERMANN JEREMIAH 13", "JEREMIAH 14", "JEREMIAH 15", "JEREMIAH 38 KURDY"]);
  });
});

describe("contrastGray", () => {
  it("separates two colours of equal brightness but different hue", () => {
    // Both colours have the same mean (93) and the same maximum (200) channel value.
    const red = [200, 40, 40, 255];
    const blue = [40, 40, 200, 255];
    const rgba = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < 100; i += 1) rgba.set(i < 50 ? red : blue, i * 4);
    const gray = contrastGray(rgba, 100);
    expect(gray[0]).toBeGreaterThan(240);
    expect(gray[99]).toBeLessThan(15);
  });
});

describe("splitBooks", () => {
  const album = (title: string, y: number) => [word(title, 80, box(3, y, 5, y + 0.3)), word("JEREMIAH", 80, box(8, y, 9.5, y + 0.3))];

  it("separates two albums when the series is printed twice, one above the other", () => {
    expect(splitBooks([...album("DELTA", 0.1), ...album("BOOMERANG", 0.6)]).sort()).toEqual(["BOOMERANG JEREMIAH", "DELTA JEREMIAH"]);
  });
  it("keeps a title printed on two lines in one piece", () => {
    const words = [word("BETWEEN", 80, box(0, 0.1, 2, 0.4)), word("CHALK", 80, box(2.2, 0.1, 4, 0.4)), word("AND", 80, box(0.5, 0.6, 1, 0.9))];
    expect(splitBooks(words)).toHaveLength(1);
  });
});
