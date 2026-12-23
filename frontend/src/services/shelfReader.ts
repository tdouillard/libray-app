import type { Worker } from "tesseract.js";
import {
  analyseShelf,
  normToken,
  orientationScore,
  parseSpineLine,
  prepareGray,
  wordsToLines,
  type Box,
  type GrayImage,
  type OcrOptions,
  type OcrWord,
  type ShelfEngine,
} from "./shelfAnalysis";
import { photoToCanvas, type Rotation } from "./image";
import { looksLikeTitle, type DetectedSpine } from "./shelfSearch";
import { bandsBetween, extendBands, findEdges, printedShare, withBorders, type PixelImage, type SpineBand } from "./spineDetection";
import { contrastGray, mergeReadings, repairSpellings, splitBooks, wordsToText } from "./spineReading";

/**
 * Shelf photo reader, Tesseract.js flavour: free, runs entirely in the browser (the photo never leaves
 * the device). The spines are separated first (spineDetection.ts), then each one is read several times
 * (spineReading.ts). When that finds nothing, shelfAnalysis.ts looks for a series with a repeated logo.
 */

/** Whole photo, to find which way the text runs. */
const MAX_SIDE = 1920;
/** The spines are cut out of a larger copy: small print is lost otherwise. */
const SPINE_MAX_SIDE = 3200;
/** Edges between books are long: a small copy is enough, and fast. */
const EDGE_MAX_SIDE = 1000;
const MIN_EDGE_SCORE = 0.84;
/** Thinnest spine, in pixels of the small copy. */
const MIN_SPINE = 9;
/** Less print than this along a band: the shelf, or the wall behind it. */
const MIN_PRINTED = 0.06;
/** Tesseract needs a lot of memory per worker: phones cope with a few. */
const MAX_WORKERS = 4;
/** Fewer titles than this: the separation of the spines failed. */
const MIN_TITLES = 2;
const ROTATIONS: Rotation[] = [0, 270, 90, 180];

type PageSegMode = Parameters<Worker["setParameters"]>[0]["tessedit_pageseg_mode"];

function toWords(data: Awaited<ReturnType<Worker["recognize"]>>["data"]): OcrWord[] {
  return (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((paragraph) =>
      paragraph.lines.flatMap((line) => line.words.map((w) => ({ text: w.text, confidence: w.confidence, box: w.bbox })))
    )
  );
}

function createEngine(canvas: HTMLCanvasElement, worker: Worker): ShelfEngine {
  let current = "";
  const setup = async ({ psm, digits }: OcrOptions) => {
    const key = `${psm}|${digits ? "d" : ""}`;
    if (key === current) return;
    await worker.setParameters({
      tessedit_pageseg_mode: psm as PageSegMode,
      tessedit_char_whitelist: digits ? "0123456789" : "",
    });
    current = key;
  };

  return {
    width: canvas.width,
    height: canvas.height,

    gray(maxSide): GrayImage {
      const scale = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
      const small = document.createElement("canvas");
      small.width = Math.round(canvas.width * scale);
      small.height = Math.round(canvas.height * scale);
      const ctx = small.getContext("2d")!;
      ctx.drawImage(canvas, 0, 0, small.width, small.height);
      const { data } = ctx.getImageData(0, 0, small.width, small.height);
      const gray = new Uint8ClampedArray(small.width * small.height);
      for (let i = 0; i < gray.length; i += 1) gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
      return { width: small.width, height: small.height, scale, data: gray };
    },

    async ocr(box: Box, options: OcrOptions): Promise<OcrWord[]> {
      await setup(options);
      const width = Math.max(1, Math.round((box.x1 - box.x0) * options.scale));
      const height = Math.max(1, Math.round((box.y1 - box.y0) * options.scale));
      const region = document.createElement("canvas");
      region.width = width;
      region.height = height;
      const ctx = region.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(canvas, box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0, 0, 0, width, height);
      const image = ctx.getImageData(0, 0, width, height);
      const gray = prepareGray(image.data, width * height, 4, options.prep);
      for (let i = 0; i < gray.length; i += 1) image.data.set([gray[i], gray[i], gray[i], 255], i * 4);
      ctx.putImageData(image, 0, 0);

      const { data } = await worker.recognize(region, {}, { blocks: true });
      const words = toWords(data).map((word) => ({
        ...word,
        box: {
          x0: box.x0 + word.box.x0 / options.scale,
          y0: box.y0 + word.box.y0 / options.scale,
          x1: box.x0 + word.box.x1 / options.scale,
          y1: box.y0 + word.box.y1 / options.scale,
        },
      }));
      return words;
    },
  };
}

/** Runs `task` on every item, one item per worker at a time. Results keep the order of the items. */
async function onWorkers<T, R>(workers: Worker[], items: T[], task: (worker: Worker, item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  const waiting = items.map((item, index) => ({ item, index }));
  await Promise.all(
    workers.map(async (worker) => {
      for (let next = waiting.shift(); next; next = waiting.shift()) results[next.index] = await task(worker, next.item);
    })
  );
  return results;
}

type Turn = 0 | 90 | 180 | 270;

/** Cuts a spine out of the photo, straightened, `height` pixels high (before the turn). */
function cutSpine(photo: HTMLCanvasElement, band: SpineBand, height: number, turn: Turn): HTMLCanvasElement {
  const length = band.x1 - band.x0;
  const middle = [(band.top[0] + band.bottom[0]) / 2, (band.top[1] + band.bottom[1]) / 2];
  const slope = (middle[1] - middle[0]) / length;
  const thickness = Math.max(band.bottom[0] - band.top[0], band.bottom[1] - band.top[1]) * 1.04;
  const from = Math.max(0, band.x0 - 0.02 * length);
  const to = Math.min(photo.width, band.x1 + 0.02 * length);
  const scale = height / thickness;

  const canvas = document.createElement("canvas");
  const width = Math.max(1, Math.round((to - from) * scale));
  const sideways = turn === 90 || turn === 270;
  canvas.width = sideways ? height : width;
  canvas.height = sideways ? width : height;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.translate(-width / 2, -height / 2);
  // Vertical shear: follows the slope of the spine without rotating the letters.
  const top = middle[0] + (from - band.x0) * slope - thickness / 2;
  ctx.transform(scale, -slope * scale, 0, scale, -from * scale, (from * slope - top) * scale);
  ctx.drawImage(photo, 0, 0);
  return canvas;
}

interface SpineRead {
  height: number;
  psm: "6" | "11";
  colour: boolean;
}
/** The combination that reads the most: large and small, as a block and as scattered words. */
const SPINE_READS: SpineRead[] = [
  { height: 90, psm: "11", colour: true },
  { height: 64, psm: "6", colour: false },
  { height: 64, psm: "11", colour: false },
  { height: 90, psm: "6", colour: true },
];
/** Short lines printed across a thick spine. */
const ACROSS_READ: SpineRead = { height: 200, psm: "11", colour: false };

async function readSpine(worker: Worker, photo: HTMLCanvasElement, band: SpineBand, options: SpineRead, turn: Turn): Promise<OcrWord[]> {
  const canvas = cutSpine(photo, band, options.height, turn);
  const ctx = canvas.getContext("2d")!;
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = canvas.width * canvas.height;
  const gray = options.colour ? contrastGray(image.data, pixels) : prepareGray(image.data, pixels, 4, "grey");
  for (let i = 0; i < pixels; i += 1) image.data.fill(gray[i], i * 4, i * 4 + 3);
  ctx.putImageData(image, 0, 0);
  await worker.setParameters({ tessedit_pageseg_mode: options.psm as PageSegMode, tessedit_char_whitelist: "" });
  const { data } = await worker.recognize(canvas, {}, { blocks: true });
  // Same coordinates for every reading, whatever its size.
  const s = 1 / options.height;
  return toWords(data).map((w) => ({ ...w, box: { x0: w.box.x0 * s, y0: w.box.y0 * s, x1: w.box.x1 * s, y1: w.box.y1 * s } }));
}

/** Reads one spine the right way up: books on the same shelf can be printed in opposite directions. */
async function readBand(worker: Worker, photo: HTMLCanvasElement, band: SpineBand): Promise<{ texts: string[]; turn: Turn }> {
  const readings: Record<"0" | "180", OcrWord[][]> = { 0: [], 180: [] };
  const score = (turn: 0 | 180) => readings[turn].reduce((sum, words) => sum + orientationScore(words), 0);
  for (const options of SPINE_READS) {
    for (const turn of [0, 180] as const) {
      // Clearly readable one way: no need to keep trying the other.
      if (score(turn) + 15 < score(turn === 0 ? 180 : 0)) continue;
      readings[turn].push(await readSpine(worker, photo, band, options, turn));
    }
  }
  const turn = score(180) > score(0) ? 180 : 0;
  const words = mergeReadings(readings[turn]);
  const texts = splitBooks(words);
  if (texts.some(looksLikeTitle)) return { texts, turn };

  let best = { texts, turn: turn as Turn, score: score(turn) };
  for (const across of [90, 270] as const) {
    const found = await readSpine(worker, photo, band, ACROSS_READ, across);
    if (orientationScore(found) > Math.max(10, best.score)) {
      best = { texts: [wordsToText(mergeReadings([found]))], turn: across, score: orientationScore(found) };
    }
  }
  return best;
}

/** Where along the spines the text is: the edges between books are searched there. */
function textRange(words: OcrWord[], width: number): [number, number] {
  const sure = words.filter((w) => w.confidence >= 50 && normToken(w.text).length >= 3);
  if (sure.length >= 6) {
    const starts = sure.map((w) => w.box.x0).sort((a, b) => a - b);
    const ends = sure.map((w) => w.box.x1).sort((a, b) => a - b);
    const range: [number, number] = [starts[Math.floor(starts.length * 0.1)], ends[Math.floor(ends.length * 0.9)]];
    if (range[1] - range[0] >= width * 0.3) return range;
  }
  return [width * 0.2, width * 0.8];
}

/** Separates the spines and reads them one by one. */
async function readSpines(
  file: Blob,
  rotation: Rotation,
  range: [number, number],
  workers: Worker[],
  onProgress?: (done: number, total: number) => void
): Promise<DetectedSpine[]> {
  const photo = await photoToCanvas(file, SPINE_MAX_SIDE, rotation);
  const small = await photoToCanvas(file, EDGE_MAX_SIDE, rotation);
  const { data } = small.getContext("2d")!.getImageData(0, 0, small.width, small.height);
  const [x0, x1] = range.map((share) => Math.round(share * (small.width - 1)));
  const image: PixelImage = { width: small.width, height: small.height, data, stride: 4 };
  const edges = findEdges(image, x0, x1, MIN_SPINE, MIN_EDGE_SCORE);
  const up = photo.width / small.width;
  const printed = bandsBetween(withBorders(edges, small.height), x0, x1, MIN_SPINE).filter((band) => printedShare(image, band) >= MIN_PRINTED);
  const bands = extendBands(image, printed).map((band) => ({
    x0: band.x0 * up,
    x1: band.x1 * up,
    top: band.top.map((y) => y * up) as [number, number],
    bottom: band.bottom.map((y) => y * up) as [number, number],
  }));

  let done = 0;
  onProgress?.(0, bands.length);
  const read = await onWorkers(workers, bands, async (worker, band) => {
    const result = await readBand(worker, photo, band);
    done += 1;
    onProgress?.(done, bands.length);
    return result;
  });
  const books = read.flatMap(({ texts, turn }, i) => texts.map((text) => ({ text, turn, band: bands[i] })));
  const texts = repairSpellings(books.map((book) => book.text));
  const thickness = (band: SpineBand) => (band.bottom[0] + band.bottom[1] - band.top[0] - band.top[1]) / 2;
  const titled = books.filter((_, i) => looksLikeTitle(texts[i])).map((book) => thickness(book.band)).sort((a, b) => a - b);
  if (titled.length === 0) return [];
  const usual = titled[Math.floor(titled.length / 2)];

  return books.flatMap(({ band, turn }, i) => {
    // Something is printed on it and it is as thick as the other books: a book too, even if it could not be read.
    const isBook = thickness(band) >= 0.5 * usual && thickness(band) <= 2.5 * usual;
    if (!looksLikeTitle(texts[i]) && !isBook) return [];
    // A stray syllable is no title: better an empty field under the photo of the spine.
    const title = looksLikeTitle(texts[i]) || /\p{L}{5,}/u.test(texts[i]) ? texts[i] : "";
    return [{ title, reliable: isBook, image: cutSpine(photo, band, 44, turn).toDataURL("image/jpeg", 0.6) }];
  });
}

export async function readShelf(file: Blob, onProgress?: (done: number, total: number) => void): Promise<DetectedSpine[]> {
  const { createWorker } = await import("tesseract.js");
  // Language data is downloaded on first use, then cached by the browser. French first: most titles are.
  const count = Math.min(MAX_WORKERS, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
  const workers: Worker[] = [];
  try {
    for (let i = 0; i < count; i += 1) workers.push(await createWorker(["fra", "eng"]));

    // Which way does the text run? Read the whole photo in every orientation.
    const passes = await onWorkers(workers, ROTATIONS, async (worker, rotation) => {
      const engine = createEngine(await photoToCanvas(file, MAX_SIDE, rotation), worker);
      const words = await engine.ocr({ x0: 0, y0: 0, x1: engine.width, y1: engine.height }, { psm: "11", prep: "grey", scale: 1 });
      return { rotation, engine, words, score: orientationScore(words) };
    });
    const best = passes.reduce((a, b) => (b.score > a.score ? b : a));
    if (best.score === 0) return [];

    const range = textRange(best.words, best.engine.width).map((x) => x / best.engine.width) as [number, number];
    const found = await readSpines(file, best.rotation, range, workers, onProgress);
    if (found.filter((spine) => looksLikeTitle(spine.title)).length >= MIN_TITLES) return found;

    const analysis = await analyseShelf(best.engine, best.words, onProgress);
    if (analysis && analysis.spines.length > 0) return analysis.spines;

    // No repeated pattern either: every readable line is a candidate title.
    const seen = new Set<string>();
    const spines: DetectedSpine[] = [];
    for (const line of wordsToLines(best.words.filter((w) => w.confidence >= 30))) {
      const spine = parseSpineLine(line);
      const key = spine && `${spine.title.toLowerCase()}|${spine.volume ?? ""}`;
      if (!spine || !key || seen.has(key)) continue;
      seen.add(key);
      spines.push(spine);
    }
    return spines;
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}
