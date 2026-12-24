import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OcrWord } from "./shelfAnalysis";
import type { PixelImage, SpineBand } from "./spineDetection";
import type { SpinePreview } from "./shelfScanTypes";
import type { DetectedSpine } from "./shelfSearch";
import { booksOfSpine, chooseRotation, clearAxis, clearRotation, findRotation, isClear, readShelf, usualThickness, type OrientationScore } from "./shelfReader";

// The reader works on real pixels, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 20000 });

const tesseract = vi.hoisted(() => ({ createWorker: vi.fn() }));
vi.mock("tesseract.js", () => ({ createWorker: tesseract.createWorker }));

vi.mock("./image", () => ({
  // A 1000 x 800 photo: the orientation passes are 1000 wide (0 and 180) or 800 wide (90 and 270).
  photoToCanvas: vi.fn(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1000;
    canvas.height = 800;
    return canvas;
  }),
}));

vi.mock("./spineCut", () => ({
  // Each band is cut to a width that tells the reader which band it is: 300 for the first, 340 for the last.
  cutSpinePixels: vi.fn((_photo: unknown, band: SpineBand, height: number) => {
    const width = 300 + Math.round(band.top[0] / 200) * 10;
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }),
}));

vi.mock("./spineDetection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./spineDetection")>()),
  // Five spines on the small copy, from top to bottom: 0-200, 200-400, 400-600, 600-800, 800-999.
  findSpines: () =>
    [0, 200, 400, 600, 800].map((top, i) => ({ x0: 0, x1: 800, top: [top, top], bottom: [i === 4 ? 999 : top + 200, i === 4 ? 999 : top + 200] }) as SpineBand),
  // Unclear lines: the text has to tell how the spines lie.
  findWindow: () => ({ x0: 0, x1: 800, score: 0 }),
  refineBands: (_image: PixelImage, bands: SpineBand[]) => bands,
}));

/** A word as Tesseract reports it. */
const fakeWord = (text: string, confidence: number, x: number) => ({ text, confidence, bbox: { x0: x, y0: 10, x1: x + 50, y1: 30 } });
/** A word as the reader keeps it. */
const word = (text: string, confidence: number, x: number): OcrWord => ({ text, confidence, box: { x0: x, y0: 10, x1: x + 50, y1: 30 } });

/** What the fake OCR reads, by the width of the canvas it is given. */
function wordsFor(width: number) {
  if (width === 800) return Array.from({ length: 10 }, (_, i) => fakeWord("ALPHABET", 90, i * 70));
  const titles: Record<number, string> = { 300: "JEREMIAH STRIKE", 320: "JEREMIAH STRIKE", 330: "JEREMIAH STRIKE", 340: "JEREMIAN STRIKE" };
  const text = titles[width];
  return text ? text.split(" ").map((w, i) => fakeWord(w, 95, i * 60)) : [];
}

let blank = false;
let hang = false;
/** Ends the calls that hang. */
const letGo: Array<() => void> = [];
let recognitionError: Error | null = null;
let workers: ReturnType<typeof fakeWorker>[] = [];

function fakeWorker() {
  return {
    recognize: vi.fn(async (canvas: HTMLCanvasElement) => {
      if (recognitionError) throw recognitionError;
      if (hang) await new Promise<void>((resolve) => letGo.push(resolve));
      const words = blank ? [] : wordsFor(canvas.width);
      return { data: { blocks: [{ paragraphs: [{ lines: [{ words }] }] }] } };
    }),
    setParameters: vi.fn(async () => undefined),
    terminate: vi.fn(async () => undefined),
  };
}

class FakeImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  constructor(data: Uint8ClampedArray, width: number, height: number) {
    this.data = data;
    this.width = width;
    this.height = height;
  }
}

const fakeContext = {
  imageSmoothingQuality: "low",
  translate: () => undefined,
  rotate: () => undefined,
  transform: () => undefined,
  drawImage: () => undefined,
  putImageData: () => undefined,
  getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
};

const originalGetContext = HTMLCanvasElement.prototype.getContext;
const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;

beforeAll(() => {
  vi.stubGlobal("ImageData", FakeImageData);
  HTMLCanvasElement.prototype.getContext = (() => fakeContext) as unknown as typeof originalGetContext;
  HTMLCanvasElement.prototype.toDataURL = () => "data:image/jpeg;base64,AA";
  Object.defineProperty(navigator, "hardwareConcurrency", { value: 8, configurable: true });
});

afterAll(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  HTMLCanvasElement.prototype.toDataURL = originalToDataURL;
  vi.unstubAllGlobals();
});

beforeEach(() => {
  blank = false;
  hang = false;
  recognitionError = null;
  workers = [];
  tesseract.createWorker.mockReset();
  tesseract.createWorker.mockImplementation(async () => {
    const worker = fakeWorker();
    workers.push(worker);
    return worker;
  });
});

const events = (signal?: AbortSignal) => ({ signal, onSpines: vi.fn(), onReading: vi.fn(), onRead: vi.fn() });
const allTerminated = () => workers.length > 0 && workers.every((worker) => worker.terminate.mock.calls.length === 1);

describe("isClear", () => {
  // Three words: a reading scores 20, above the lead of 15 that one direction needs over the other.
  const title = (confidence: number, second = confidence) => [word("JEREMIAH", confidence, 0), word("STRIKE", second, 60), word("VOLUME", second, 120)];

  it("is clear when a title is read with confidence and leads", () => {
    expect(isClear([title(95)], [])).toBe(true);
  });

  it("is not clear when the title is read with doubt", () => {
    expect(isClear([title(70)], [])).toBe(false);
  });

  it("is not clear when the other direction reads nearly as well", () => {
    expect(isClear([title(95)], [title(95)])).toBe(false);
  });

  it("is clear with one reading at 90 or more", () => {
    expect(isClear([title(90)], [])).toBe(true);
  });

  it("needs two readings to agree on a word read at 80 to 89", () => {
    const a = [word("JEREMIAH", 85, 0), word("STRIKE", 95, 60), word("VOLUME", 95, 120)];
    const b = [word("JEREMIAH", 82, 0), word("STRIKE", 95, 60), word("VOLUME", 95, 120)];
    expect(isClear([a], [])).toBe(false);
    expect(isClear([a, b], [])).toBe(true);
  });
});

const pass = (rotation: OrientationScore["rotation"], score: number, confident: number): OrientationScore => ({ rotation, score, confident });

describe("clearRotation and chooseRotation", () => {
  it("is clear when the best pass has 8 confident words and 3 times the score of the others", () => {
    const passes = [pass(0, 0, 0), pass(90, 90, 9), pass(270, 10, 1), pass(180, 0, 0)];
    expect(clearRotation(passes)).toBe(90);
    expect(chooseRotation(passes)).toBe(90);
  });

  it("is not clear at 2 times the score", () => {
    expect(clearRotation([pass(0, 20, 9), pass(90, 40, 9), pass(270, 0, 0)])).toBeNull();
  });

  it("is not clear with fewer than 8 confident words", () => {
    expect(clearRotation([pass(0, 0, 0), pass(90, 90, 7)])).toBeNull();
  });

  it("falls back to the best pass when no pass is clear", () => {
    expect(chooseRotation([pass(0, 20, 9), pass(90, 40, 9), pass(270, 0, 0)])).toBe(90);
  });

  it("returns 0 when no text is found", () => {
    expect(chooseRotation([pass(0, 0, 0), pass(90, 0, 0), pass(270, 0, 0), pass(180, 0, 0)])).toBe(0);
  });
});

describe("booksOfSpine", () => {
  it("reports a spine with a title as a reliable book, whatever its thickness", () => {
    expect(booksOfSpine(["JEREMIAH STRIKE"], 10)).toEqual([{ title: "JEREMIAH STRIKE", reliable: true }]);
  });

  it("drops the stray text next to a title", () => {
    expect(booksOfSpine(["JEREMIAH STRIKE", "ab"], 100)).toEqual([{ title: "JEREMIAH STRIKE", reliable: true }]);
  });

  it("reports an untitled spine as a book when it is as thick as the usual one", () => {
    expect(booksOfSpine([""], 200, 200)).toEqual([{ title: "", reliable: true }]);
    expect(booksOfSpine([""], 110, 200)).toEqual([{ title: "", reliable: true }]);
  });

  it("drops an untitled spine that is too thin or too thick to be a book", () => {
    expect(booksOfSpine([""], 90, 200)).toEqual([]);
    expect(booksOfSpine([""], 600, 200)).toEqual([]);
    expect(booksOfSpine([""], 200, undefined)).toEqual([]);
  });

  it("keeps a word of 5+ letters as the title of an untitled book", () => {
    expect(booksOfSpine(["Hermann"], 200, 200)).toEqual([{ title: "Hermann", reliable: true }]);
  });
});

describe("usualThickness", () => {
  it("is the middle thickness, or undefined without titled spines", () => {
    expect(usualThickness([300, 100, 200])).toBe(200);
    expect(usualThickness([])).toBeUndefined();
  });
});

describe("readShelf", () => {
  it("reports the spines at once, titles while the other spines are read, untitled spines at the end", async () => {
    const reader = events();
    await expect(readShelf(new Blob(["photo"]), reader)).resolves.toBeUndefined();

    expect(reader.onSpines).toHaveBeenCalledTimes(1);
    const [previews] = reader.onSpines.mock.calls[0] as [SpinePreview[]];
    expect(previews).toHaveLength(5);
    const ids = previews.map((preview) => preview.id);
    expect(new Set(ids).size).toBe(5);
    expect(previews.every((preview) => preview.image?.startsWith("data:image/jpeg"))).toBe(true);
    expect(reader.onSpines.mock.invocationCallOrder[0]).toBeLessThan(reader.onRead.mock.invocationCallOrder[0]);
    expect(reader.onReading).toHaveBeenCalledTimes(5);

    const reads = reader.onRead.mock.calls as Array<[string, DetectedSpine[]]>;
    const firstReport = (id: string) => reads.findIndex(([reported]) => reported === id);
    // The untitled spine (second one) is only decided once every spine is read.
    for (const id of [ids[0], ids[2], ids[3], ids[4]]) expect(firstReport(id)).toBeLessThan(firstReport(ids[1]));
    expect(reads[firstReport(ids[1])][1]).toMatchObject([{ title: "", reliable: true }]);
    expect(reads.filter(([id]) => id === ids[0])).toHaveLength(1);

    // The misspelt title is repaired with the spelling of its neighbours, and sent again.
    const again = reads.filter(([id]) => id === ids[4]);
    expect(again).toHaveLength(2);
    expect(again[0][1]).toMatchObject([{ title: "JEREMIAN STRIKE" }]);
    expect(again[1][1]).toMatchObject([{ title: "JEREMIAH STRIKE" }]);

    expect(workers).toHaveLength(4);
    expect(allTerminated()).toBe(true);
  });

  it("reports an empty list when nothing is found", async () => {
    blank = true;
    const reader = events();
    await readShelf(new Blob(["photo"]), reader);
    expect(reader.onSpines).toHaveBeenCalledTimes(1);
    expect(reader.onSpines).toHaveBeenCalledWith([]);
    expect(reader.onRead).not.toHaveBeenCalled();
    expect(allTerminated()).toBe(true);
  });

  it("rejects with AbortError when already aborted, without starting workers", async () => {
    const controller = new AbortController();
    controller.abort();
    const reader = events(controller.signal);
    const error = await readShelf(new Blob(["photo"]), reader).catch((e: unknown) => e);
    expect((error as Error).name).toBe("AbortError");
    expect(tesseract.createWorker).not.toHaveBeenCalled();
  });

  it("stops at once on abort: AbortError, nothing reported, workers terminated after their current call", async () => {
    hang = true;
    const controller = new AbortController();
    const reader = events(controller.signal);
    const run = readShelf(new Blob(["photo"]), reader);
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    const error = await run.catch((e: unknown) => e);
    expect((error as Error).name).toBe("AbortError");
    for (const end of letGo) end();
    await vi.waitFor(() => expect(allTerminated()).toBe(true));
    expect(reader.onSpines).not.toHaveBeenCalled();
    expect(reader.onRead).not.toHaveBeenCalled();
  });

  it("terminates every worker, even those still being created, when a read fails", async () => {
    recognitionError = new Error("boom");
    const reader = events();
    await expect(readShelf(new Blob(["photo"]), reader)).rejects.toThrow("boom");
    await vi.waitFor(() => expect(allTerminated()).toBe(true));
    expect(reader.onRead).not.toHaveBeenCalled();
  });
});

describe("clearAxis", () => {
  it("tells a pile from books standing up, and says when it cannot", () => {
    expect(clearAxis(5.3, 0.9)).toBe(0);
    expect(clearAxis(0.7, 5)).toBe(90);
    expect(clearAxis(3, 2.5)).toBeNull();
    expect(clearAxis(0.4, 0)).toBeNull();
  });
});

describe("findRotation", () => {
  it("returns the way the text runs, with two workers that are then stopped", async () => {
    // Text only on the photo turned by 90 (800 wide): the answer is 90.
    await expect(findRotation(new Blob(["photo"]))).resolves.toBe(90);
    expect(workers).toHaveLength(2);
    expect(allTerminated()).toBe(true);
  });

  it("returns 0 when no text is found", async () => {
    blank = true;
    await expect(findRotation(new Blob(["photo"]))).resolves.toBe(0);
    expect(allTerminated()).toBe(true);
  });
});
