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
import { t } from "../i18n";
import { noteStep } from "./breadcrumbs";
import { photoToCanvas, type Rotation } from "./image";
import { PICTURE_MAX_LONG, PICTURE_QUALITY, pictureHeight } from "./spinePicture";
import { looksLikeTitle, type DetectedSpine } from "./shelfSearch";
import { findSpines, findWindow, refineBands, type PixelImage, type SpineBand, type SpineWindow } from "./spineDetection";
import { cutSpinePixels } from "./spineCut";
import { contrastGray, mergeReadings, repairSpellings, splitBooks, wordsToText } from "./spineReading";
import type { ShelfReadEvents, ShelfReader } from "./shelfScanTypes";

/**
 * Shelf photo reader, Tesseract.js flavour: free, runs entirely in the browser (the photo never leaves
 * the device). The spines are separated first (spineDetection.ts), then each one is read several times
 * (spineReading.ts). When that finds nothing, shelfAnalysis.ts looks for a series with a repeated logo.
 * Results are streamed through `events`: the spines as soon as they are found, each book as soon as it is read.
 */

/** The photo is decoded once at this size: the spines are cut out of it. */
const SPINE_MAX_SIDE = 3200;
/** Which way the text runs: a smaller copy is enough, and faster. */
const ORIENT_SIDE = 1400;
/** Edges between books are long: a small copy is enough, and fast. */
const EDGE_MAX_SIDE = 1000;
/** Thinnest spine, in pixels of the small copy. */
const MIN_SPINE = 9;
/** Less print than this along a band: the shelf, or the wall behind it. */
const MIN_PRINTED = 0.06;
/** Tesseract needs a lot of memory per worker: phones cope with a few. */
const MAX_WORKERS = 4;
/** Fewer titles than this: the separation of the spines failed. */
const MIN_TITLES = 2;
/** Preview of a spine, shown while it is read. Small, so that the list stays light. */
const PREVIEW_HEIGHT = 72;
const PREVIEW_MAX_SIDE = 900;
const PREVIEW_QUALITY = 0.7;
/** A clear winner of the orientation: this many confident words, and this many times every other pass. */
const CLEAR_WORDS = 8;
const CLEAR_RATIO = 3;
/** One direction must lead the other by this score to count as the way the text runs: two short words. */
const CLEAR_LEAD = 8;
/** Still nothing after this many settings: a blank or illegible spine, more readings would not help. */
const SETTINGS_BEFORE_GIVING_UP = 2;
/** Titles are printed across a spine only when it is thick for its length. */
const MAX_ACROSS_RATIO = 14;
/** Much thinner than the others: the shadow between two books, not a book. */
const MIN_THICKNESS_SHARE = 0.35;
/** The books must explain the photo this well turned one way, and this many times better than the other way. */
const CLEAR_AXIS_SCORE = 1;
const CLEAR_AXIS_RATIO = 2;

/** How long the first reader may take to come up: about 10 MB to download the first time, on a slow connection. */
const START_TIMEOUT_MS = 180_000;

type PageSegMode = Parameters<Worker["setParameters"]>[0]["tessedit_pageseg_mode"];

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

function lettersIn(text: string): number {
  return (text.match(/\p{L}/gu) ?? []).length;
}

function toWords(data: Awaited<ReturnType<Worker["recognize"]>>["data"]): OcrWord[] {
  return (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((paragraph) =>
      paragraph.lines.flatMap((line) => line.words.map((w) => ({ text: w.text, confidence: w.confidence, box: w.bbox })))
    )
  );
}

/* ------------------------------------------------------------------ canvases and workers */

/** Canvases made while reading. Freed as soon as they are used: phones have little memory. */
class Canvases {
  private live = new Set<HTMLCanvasElement>();

  create(width: number, height: number): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    return this.adopt(canvas);
  }

  adopt(canvas: HTMLCanvasElement): HTMLCanvasElement {
    this.live.add(canvas);
    return canvas;
  }

  free(canvas: HTMLCanvasElement): void {
    canvas.width = 0;
    canvas.height = 0;
    this.live.delete(canvas);
  }

  freeAll(): void {
    for (const canvas of this.live) this.free(canvas);
  }
}

/** Terminates a worker; never throws, the worker may be gone already. */
function stop(worker: Worker): Promise<void> {
  try {
    return Promise.resolve(worker.terminate()).then(
      () => undefined,
      () => undefined
    );
  } catch {
    return Promise.resolve();
  }
}

/**
 * Workers come up one by one; a task takes the first one that is free, in the order the tasks were asked for.
 * Closing terminates the idle workers. The ones still being created are stopped on arrival, and a busy one after its
 * current call: Tesseract throws an error nobody can catch when a worker disappears in the middle of a call.
 */
class WorkerPool {
  private free: Worker[] = [];
  private waiting: Array<{ resolve: (worker: Worker) => void; reject: (error: unknown) => void }> = [];
  private failure: { error: unknown } | null = null;
  private closing: Promise<void> | null = null;

  add(worker: Worker): void {
    if (this.closing) {
      void stop(worker);
      return;
    }
    this.release(worker);
  }

  fail(error: unknown): void {
    if (this.closing || this.failure) return;
    this.failure = { error };
    for (const waiter of this.waiting.splice(0)) waiter.reject(error);
  }

  take(): Promise<Worker> {
    if (this.closing) return Promise.reject(abortError());
    if (this.failure) return Promise.reject(this.failure.error);
    const worker = this.free.shift();
    if (worker) return Promise.resolve(worker);
    return new Promise((resolve, reject) => this.waiting.push({ resolve, reject }));
  }

  get closed(): boolean {
    return this.closing !== null;
  }

  release(worker: Worker): void {
    if (this.closing) {
      void stop(worker);
      return;
    }
    const next = this.waiting.shift();
    if (next) next.resolve(worker);
    else this.free.push(worker);
  }

  async run<T>(task: (worker: Worker) => Promise<T>): Promise<T> {
    const worker = await this.take();
    try {
      return await task(worker);
    } finally {
      this.release(worker);
    }
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closing = Promise.all(this.free.map(stop)).then(() => undefined);
    this.free = [];
    for (const waiter of this.waiting.splice(0)) waiter.reject(abortError());
    return this.closing;
  }
}

/** Starts the workers in parallel; each one joins the pool as soon as it is ready. */
function startWorkers(pool: WorkerPool, count: number): void {
  // Language data is downloaded on first use, then cached by the browser. French first: most titles are.
  // A download that hangs would leave the scan on "Reading" for ever.
  const timeout = setTimeout(() => pool.fail(new Error(t("scan.shelf.readerDownload"))), START_TIMEOUT_MS);
  import("tesseract.js")
    .then(({ createWorker }) =>
      Promise.all(
        Array.from({ length: count }, () =>
          createWorker(["fra", "eng"]).then((worker) => {
            clearTimeout(timeout);
            pool.add(worker);
          })
        )
      )
    )
    .catch((error: unknown) => {
      clearTimeout(timeout);
      pool.fail(error);
    });
}

const workerCount = () => Math.min(MAX_WORKERS, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)));

/** `work`, unless `signal` aborts first: then the workers are stopped and the promise rejects with AbortError. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined, onAbort: () => void): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      onAbort();
      reject(abortError());
    };
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort);
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/* ------------------------------------------------------------------ pixels */

/** A copy of `source`, turned by `rotation` like photoToCanvas does, and scaled down to `maxSide`. */
function turnedCopy(canvases: Canvases, source: HTMLCanvasElement, rotation: Rotation, maxSide: number): HTMLCanvasElement {
  const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
  const w = Math.round(source.width * scale);
  const h = Math.round(source.height * scale);
  const sideways = rotation === 90 || rotation === 270;
  const canvas = canvases.create(sideways ? h : w, sideways ? w : h);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(source, -w / 2, -h / 2, w, h);
  return canvas;
}

function pixelsOf(canvas: HTMLCanvasElement): PixelImage {
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height, data, stride: 4 };
}

/** Grey like the reader needs: coloured text is split along its main colour axis. */
const greyer = (colour: boolean) => (data: Uint8ClampedArray, pixels: number) =>
  colour ? contrastGray(data, pixels) : prepareGray(data, pixels, 4, "grey");

/** A spine cut out of the photo, straightened, `height` px high, with the text as printed (turn 0). */
function cutCanvas(
  canvases: Canvases,
  photo: PixelImage,
  band: SpineBand,
  height: number,
  grey?: (data: Uint8ClampedArray, pixels: number) => Uint8ClampedArray
): HTMLCanvasElement {
  const cut = cutSpinePixels(photo, band, height);
  if (grey) {
    const pixels = cut.width * cut.height;
    const values = grey(cut.data, pixels);
    for (let i = 0; i < pixels; i += 1) cut.data.fill(values[i], i * 4, i * 4 + 3);
  }
  const canvas = canvases.create(cut.width, cut.height);
  // cutSpinePixels allocates its buffer itself: it is never a SharedArrayBuffer.
  canvas.getContext("2d")!.putImageData(new ImageData(cut.data as Uint8ClampedArray<ArrayBuffer>, cut.width, cut.height), 0, 0);
  return canvas;
}

function previewOf(canvases: Canvases, photo: PixelImage, band: SpineBand): HTMLCanvasElement {
  const cut = cutCanvas(canvases, photo, band, PREVIEW_HEIGHT);
  if (Math.max(cut.width, cut.height) <= PREVIEW_MAX_SIDE) return cut;
  const small = turnedCopy(canvases, cut, 0, PREVIEW_MAX_SIDE);
  canvases.free(cut);
  return small;
}

const toJpeg = (canvas: HTMLCanvasElement, quality = PREVIEW_QUALITY) => canvas.toDataURL("image/jpeg", quality);

/** The picture kept with a book: the spine as big as it is on the photo (see spinePicture.ts), turned the way its text runs. */
function pictureUrl(canvases: Canvases, photo: PixelImage, band: SpineBand, rotation: Rotation): string {
  const cut = cutCanvas(canvases, photo, band, pictureHeight(thicknessOf(band)));
  const picture = turnedCopy(canvases, cut, rotation, PICTURE_MAX_LONG);
  canvases.free(cut);
  const url = toJpeg(picture, PICTURE_QUALITY);
  canvases.free(picture);
  return url;
}

/* ------------------------------------------------------------------ orientation */

/** What a whole-photo pass found with the photo turned one way. */
export interface OrientationScore {
  rotation: Rotation;
  score: number;
  /** Words of 4+ letters read with confidence. */
  confident: number;
}

interface Pass extends OrientationScore {
  canvas: HTMLCanvasElement;
  words: OcrWord[];
}

/** The rotation that clearly beats the others, or null: then the other orientations are not needed. */
export function clearRotation(passes: OrientationScore[]): Rotation | null {
  const best = passes.reduce((a, b) => (b.score > a.score ? b : a));
  if (best.confident < CLEAR_WORDS) return null;
  return passes.every((pass) => pass === best || best.score >= CLEAR_RATIO * pass.score) ? best.rotation : null;
}

/** The way the text runs: the clear winner, else the best pass. 0 when no text is found at all. */
export function chooseRotation(passes: OrientationScore[]): Rotation {
  const clear = clearRotation(passes);
  if (clear !== null) return clear;
  const best = passes.reduce((a, b) => (b.score > a.score ? b : a));
  return best.score > 0 ? best.rotation : 0;
}

/**
 * How the spines lie: 0 for a pile, 90 for books standing on a shelf, null when unclear. The lines between the books
 * tell it without reading anything. Books standing up are turned so that French spines (read upwards) are upright.
 */
export function clearAxis(flat: number, standing: number): 0 | 90 | null {
  const [best, other] = flat > standing ? [flat, standing] : [standing, flat];
  if (best < CLEAR_AXIS_SCORE || best < CLEAR_AXIS_RATIO * other) return null;
  return flat > standing ? 0 : 90;
}

interface Axis {
  rotation: 0 | 90 | null;
  /** Where the books stand, on the copy turned by `rotation` that the edges are searched on. */
  window?: SpineWindow;
}

function findAxis(canvases: Canvases, base: HTMLCanvasElement): Axis {
  const windowOf = (rotation: Rotation) => {
    const small = turnedCopy(canvases, base, rotation, EDGE_MAX_SIDE);
    const window = findWindow(pixelsOf(small), MIN_SPINE);
    canvases.free(small);
    return window;
  };
  const flat = windowOf(0);
  const standing = windowOf(90);
  const rotation = clearAxis(flat.score, standing.score);
  return { rotation, window: rotation === null ? undefined : rotation === 0 ? flat : standing };
}

/** Reads the photo the way up, sideways and upside down; upside down only when no side wins clearly. */
async function readPasses(pool: WorkerPool, canvases: Canvases, base: HTMLCanvasElement, axis: 0 | 90 | null): Promise<Pass[]> {
  const pass = (rotation: Rotation) =>
    pool.run(async (worker): Promise<Pass> => {
      const canvas = turnedCopy(canvases, base, rotation, ORIENT_SIDE);
      const engine = createEngine(canvas, worker);
      const words = await engine.ocr({ x0: 0, y0: 0, x1: engine.width, y1: engine.height }, { psm: "11", prep: "grey", scale: 1 });
      return { rotation, canvas, words, score: orientationScore(words), confident: confidentWords(words) };
    });
  if (axis !== null) return Promise.all([pass(axis), pass(axis === 0 ? 180 : 270)]);
  const passes: Pass[] = await Promise.all([pass(0), pass(90), pass(270)]);
  if (clearRotation(passes) === null) passes.push(await pass(180));
  return passes;
}

const confidentWords = (words: OcrWord[]) => words.filter((w) => w.confidence >= 60 && lettersIn(w.text) >= 4).length;

/* ------------------------------------------------------------------ OCR engine (whole photo, for analyseShelf) */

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
      small.width = 0;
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
      region.width = 0;
      return toWords(data).map((word) => ({
        ...word,
        box: {
          x0: box.x0 + word.box.x0 / options.scale,
          y0: box.y0 + word.box.y0 / options.scale,
          x1: box.x0 + word.box.x1 / options.scale,
          y1: box.y0 + word.box.y1 / options.scale,
        },
      }));
    },
  };
}

/* ------------------------------------------------------------------ reading one spine */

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

/** One reading of a spine, turned to `rotation`. The straightened, grey cut is kept per height in `cuts`. */
async function readSpine(
  worker: Worker,
  photo: PixelImage,
  band: SpineBand,
  options: SpineRead,
  rotation: Rotation,
  cuts: Map<string, HTMLCanvasElement>,
  canvases: Canvases
): Promise<OcrWord[]> {
  // Both directions share the same cut: it is only made once.
  const key = `${options.height}|${options.colour}`;
  let base = cuts.get(key);
  if (!base) {
    base = cutCanvas(canvases, photo, band, options.height, greyer(options.colour));
    cuts.set(key, base);
  }
  const canvas = rotation === 0 ? base : turnedCopy(canvases, base, rotation, Infinity);
  await worker.setParameters({ tessedit_pageseg_mode: options.psm as PageSegMode, tessedit_char_whitelist: "" });
  const { data } = await worker.recognize(canvas, {}, { blocks: true });
  if (canvas !== base) canvases.free(canvas);
  // Same coordinates for every reading, whatever its size.
  const s = 1 / options.height;
  return toWords(data).map((w) => ({ ...w, box: { x0: w.box.x0 * s, y0: w.box.y0 * s, x1: w.box.x1 * s, y1: w.box.y1 * s } }));
}

/** The words of a title are read with confidence, and agreed on by two readings (or one reads them very well). */
function sureTitle(text: string, readings: OcrWord[][]): boolean {
  return text
    .split(" ")
    .filter((part) => lettersIn(part) >= 4)
    .every((part) => {
      const key = normToken(part);
      const best = readings.map((words) => Math.max(0, ...words.filter((w) => normToken(w.text) === key).map((w) => w.confidence)));
      const top = Math.max(...best);
      return top >= 90 || (top >= 80 && best.filter((c) => c > 0).length >= 2);
    });
}

/**
 * Clearly readable: `winner` leads `loser` by CLEAR_LEAD and its title is read with confidence.
 * Then the other direction and the other settings are not read.
 */
export function isClear(winner: OcrWord[][], loser: OcrWord[][]): boolean {
  const total = (readings: OcrWord[][]) => readings.reduce((sum, words) => sum + orientationScore(words), 0);
  if (total(winner) < total(loser) + CLEAR_LEAD) return false;
  return splitBooks(mergeReadings(winner)).some((text) => looksLikeTitle(text) && sureTitle(text, winner));
}

/** Reads one spine the right way up: books on the same shelf can be printed in opposite directions. */
async function readBand(
  worker: Worker,
  photo: PixelImage,
  band: SpineBand,
  preferred: 0 | 180,
  canvases: Canvases,
  isStopped: () => boolean
): Promise<{ texts: string[]; turn: Rotation }> {
  const cuts = new Map<string, HTMLCanvasElement>();
  try {
    const other: 0 | 180 = preferred === 0 ? 180 : 0;
    const readings: Record<0 | 180, OcrWord[][]> = { 0: [], 180: [] };
    const score = (turn: 0 | 180) => readings[turn].reduce((sum, words) => sum + orientationScore(words), 0);
    // The direction that reads the most so far, and the other one.
    const isDone = () => {
      const lead = score(preferred) >= score(other) ? preferred : other;
      return isClear(readings[lead], readings[lead === preferred ? other : preferred]);
    };

    let done = false;
    for (const [i, options] of SPINE_READS.entries()) {
      if (i >= SETTINGS_BEFORE_GIVING_UP && score(0) + score(180) < CLEAR_LEAD) break;
      for (const turn of [preferred, other] as const) {
        // Clearly readable the other way: no need to read this direction.
        if (score(turn) + CLEAR_LEAD < score(turn === 0 ? 180 : 0)) continue;
        if (isStopped()) throw abortError();
        readings[turn].push(await readSpine(worker, photo, band, options, turn, cuts, canvases));
        if (isDone()) {
          done = true;
          break;
        }
      }
      if (done) break;
    }

    const turn = score(other) > score(preferred) ? other : preferred;
    const texts = splitBooks(mergeReadings(readings[turn]));
    if (texts.some(looksLikeTitle)) return { texts, turn };

    // Short lines printed across a thick spine: only when the usual directions found no title.
    if (band.x1 - band.x0 > MAX_ACROSS_RATIO * thicknessOf(band)) return { texts, turn };
    let best = { texts, turn: turn as Rotation, score: score(turn) };
    for (const across of [90, 270] as const) {
      if (isStopped()) throw abortError();
      const found = await readSpine(worker, photo, band, ACROSS_READ, across, cuts, canvases);
      if (orientationScore(found) > Math.max(10, best.score)) {
        best = { texts: [wordsToText(mergeReadings([found]))], turn: across, score: orientationScore(found) };
      }
    }
    return { texts: best.texts, turn: best.turn };
  } finally {
    for (const canvas of cuts.values()) canvases.free(canvas);
  }
}

/* ------------------------------------------------------------------ deciding what is a book */

/** Median thickness of the spines that have a title: the usual book on this shelf. */
export function usualThickness(thicknesses: number[]): number | undefined {
  if (thicknesses.length === 0) return undefined;
  const sorted = [...thicknesses].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * The books of one spine. A spine with a title is always a book. Without one, it is a book when it is as thick
 * as the usual titled spines (half to two and a half times): something is printed on it. Otherwise: not a book.
 */
export function booksOfSpine(texts: string[], thickness: number, usual?: number): DetectedSpine[] {
  const longWord = (text: string) => /\p{L}{5,}/u.test(text);
  if (texts.some(looksLikeTitle)) {
    return texts.filter((text) => looksLikeTitle(text) || longWord(text)).map((title) => ({ title, reliable: true }));
  }
  const isBook = usual !== undefined && thickness >= 0.5 * usual && thickness <= 2.5 * usual;
  if (!isBook) return [];
  // A stray syllable is no title: better an empty field under the photo of the spine.
  return texts.map((text) => ({ title: longWord(text) ? text : "", reliable: true }));
}

/* ------------------------------------------------------------------ the photo */

interface SpineState {
  id: string;
  band: SpineBand;
  thickness: number;
  preview: HTMLCanvasElement;
  /** Preview as sent with the list of spines (turn 0). */
  url: string;
  /** The image of the books: the preview turned the way the text runs. */
  image: string;
  texts: string[];
  /** The texts last sent for this spine: a second report is only needed when they change. */
  sent: string[] | null;
  /** The texts once the spellings are repaired. */
  final: string[];
}

const thicknessOf = (band: SpineBand) => (band.bottom[0] + band.bottom[1] - band.top[0] - band.top[1]) / 2;
const withImage = (spine: SpineState, books: DetectedSpine[]): DetectedSpine[] => books.map((book) => ({ ...book, image: spine.image }));
const sameTexts = (a: string[], b: string[]) => a.length === b.length && a.every((text, i) => text === b[i]);

/** The spines of the photo. They are found on a small copy, then fitted on the large photo. */
function findBands(canvases: Canvases, large: HTMLCanvasElement, known?: SpineWindow): { photo: PixelImage; bands: SpineBand[] } {
  const photo = pixelsOf(large);
  const small = turnedCopy(canvases, large, 0, EDGE_MAX_SIDE);
  const image = pixelsOf(small);
  canvases.free(small);
  const up = large.width / image.width;
  const found = findSpines(image, known ?? findWindow(image, MIN_SPINE), MIN_SPINE, MIN_PRINTED);
  const usual = usualThickness(found.map(thicknessOf)) ?? 0;
  const scaled = found.filter((band) => thicknessOf(band) >= MIN_THICKNESS_SHARE * usual).map((band) => ({
    x0: band.x0 * up,
    x1: band.x1 * up,
    top: band.top.map((y) => y * up) as [number, number],
    bottom: band.bottom.map((y) => y * up) as [number, number],
  }));
  return { photo, bands: refineBands(photo, scaled) };
}

/** Plain lines of the whole photo, or the spines of a series with a repeated logo: used when the spines were not found. */
async function fallbackSpines(pool: WorkerPool, pass: Pass): Promise<DetectedSpine[]> {
  const analysis = await pool.run((worker) => analyseShelf(createEngine(pass.canvas, worker), pass.words));
  if (analysis && analysis.spines.length > 0) return analysis.spines;

  // No repeated pattern either: every readable line is a candidate title.
  const seen = new Set<string>();
  const spines: DetectedSpine[] = [];
  for (const line of wordsToLines(pass.words.filter((w) => w.confidence >= 30))) {
    const spine = parseSpineLine(line);
    const key = spine && `${spine.title.toLowerCase()}|${spine.volume ?? ""}`;
    if (!spine || !key || seen.has(key)) continue;
    seen.add(key);
    spines.push(spine);
  }
  return spines;
}

async function readPhoto(file: Blob, events: ShelfReadEvents, pool: WorkerPool, canvases: Canvases): Promise<void> {
  const { signal } = events;
  const check = () => {
    if (signal?.aborted) throw abortError();
  };
  // Nothing is reported after an abort, not even by a read that was already running.
  const emit = (send: () => void) => {
    if (!signal?.aborted) send();
  };

  noteStep("tesseract.start");
  startWorkers(pool, workerCount());
  const base = canvases.adopt(await photoToCanvas(file, SPINE_MAX_SIDE, 0));
  check();
  noteStep("tesseract.axis");
  const { rotation: axis, window } = findAxis(canvases, base);
  // Only read to find the way up when the lines between the books do not tell.
  let passes = axis === null ? await readPasses(pool, canvases, base, null) : null;
  check();
  const rotation = axis ?? chooseRotation(passes!);
  if (passes?.every((pass) => pass.score === 0)) {
    emit(() => events.onSpines([]));
    return;
  }

  // Turned once, at the size the spines are cut from; the small copies are derived from it.
  noteStep("tesseract.bands");
  const large = rotation === 0 ? base : turnedCopy(canvases, base, rotation, SPINE_MAX_SIDE);
  const { photo, bands } = findBands(canvases, large, window);
  if (large !== base) canvases.free(large);

  noteStep("tesseract.previews");
  const spines: SpineState[] = bands.map((band) => {
    const preview = previewOf(canvases, photo, band);
    const url = toJpeg(preview);
    return { id: crypto.randomUUID(), band, thickness: thicknessOf(band), preview, url, image: url, texts: [], sent: null, final: [] };
  });
  emit(() => events.onSpines(spines.map(({ id, url }) => ({ id, image: url }))));

  noteStep("tesseract.read");
  // Photo order: the tasks are queued in that order, and the workers take them first come, first served.
  let preferred: 0 | 180 = 0;
  await Promise.all(
    spines.map((spine) =>
      pool.run(async (worker) => {
        check();
        emit(() => events.onReading?.(spine.id));
        const read = await readBand(worker, photo, spine.band, preferred, canvases, () => pool.closed);
        check();
        spine.texts = read.texts;
        spine.image = pictureUrl(canvases, photo, spine.band, read.turn);
        // The next spines start with the direction that just worked.
        if (read.turn === 0 || read.turn === 180) preferred = read.turn;
        // A title is reported at once; the others wait for the usual thickness of the titled spines.
        if (read.texts.some(looksLikeTitle)) {
          spine.sent = read.texts;
          emit(() => events.onRead(spine.id, withImage(spine, booksOfSpine(read.texts, spine.thickness))));
        } else {
          emit(() => events.onUnclear?.(spine.id));
        }
      })
    )
  );

  // Every spine is read: repair the spellings across the shelf, then decide the spines without a title.
  noteStep("tesseract.decide");
  const fixed = repairSpellings(spines.flatMap((spine) => spine.texts));
  let at = 0;
  for (const spine of spines) {
    spine.final = fixed.slice(at, at + spine.texts.length);
    at += spine.texts.length;
  }
  const usual = usualThickness(spines.filter((spine) => spine.final.some(looksLikeTitle)).map((spine) => spine.thickness));
  for (const spine of spines) {
    if (spine.sent && sameTexts(spine.sent, spine.final)) continue;
    spine.sent = spine.final;
    emit(() => events.onRead(spine.id, withImage(spine, booksOfSpine(spine.final, spine.thickness, usual))));
  }

  const books = spines.flatMap((spine) => withImage(spine, booksOfSpine(spine.final, spine.thickness, usual)));
  if (books.filter((book) => looksLikeTitle(book.title)).length >= MIN_TITLES) return;

  // Too few titles: the separation of the spines probably failed. Keep the first results unless the fallback finds more.
  noteStep("tesseract.fallback");
  passes ??= await readPasses(pool, canvases, base, axis);
  check();
  const way = chooseRotation(passes);
  const fallback = await fallbackSpines(pool, passes.find((pass) => pass.rotation === way) ?? passes[0]);
  check();
  if (fallback.length > 0) {
    const previews = fallback.map((spine) => ({ id: crypto.randomUUID(), image: spine.image }));
    emit(() => events.onSpines(previews));
    fallback.forEach((spine, i) => emit(() => events.onRead(previews[i].id, [spine])));
  } else if (books.length === 0) {
    emit(() => events.onSpines([]));
  }
}

/**
 * Reads a shelf photo on the device. Streams: the spines as soon as they are found, each book as soon as its
 * spine is read, the untitled spines and the repaired spellings at the end. Rejects with AbortError when stopped;
 * the workers are always terminated.
 */
export const readShelf: ShelfReader = async (photo, events) => {
  const { signal } = events;
  if (signal?.aborted) throw abortError();
  const pool = new WorkerPool();
  const canvases = new Canvases();
  try {
    await untilAborted(readPhoto(photo, events, pool, canvases), signal, () => void pool.close());
  } finally {
    await pool.close();
    canvases.freeAll();
  }
};

/**
 * The way the text on the photo runs (0, 90, 180 or 270), for the AI reader. Uses two workers at most, and
 * stops them. Returns 0 when no text is found.
 */
export async function findRotation(photo: Blob, signal?: AbortSignal): Promise<Rotation> {
  if (signal?.aborted) throw abortError();
  const pool = new WorkerPool();
  const canvases = new Canvases();
  const detect = async (): Promise<Rotation> => {
    startWorkers(pool, Math.min(2, workerCount()));
    const base = canvases.adopt(await photoToCanvas(photo, ORIENT_SIDE, 0));
    return chooseRotation(await readPasses(pool, canvases, base, findAxis(canvases, base).rotation));
  };
  try {
    return await untilAborted(detect(), signal, () => void pool.close());
  } finally {
    await pool.close();
    canvases.freeAll();
  }
}
