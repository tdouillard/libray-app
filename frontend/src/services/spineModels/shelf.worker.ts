/**
 * Shelf reader worker: runs the three networks (spine detector, text detector, text reader) with onnxruntime-web, off
 * the main thread, on the processor (WASM). The photo never leaves the device. No WebGPU: every spine has another size,
 * which it handles badly, and its engine is twice as big to download.
 * The page (index.ts) sends it one request at a time: find the spines, then read one spine.
 */
// The "node" resolution of tsc ignores package exports: this loads the ambient declaration of the wasm entry.
/// <reference types="onnxruntime-web" />
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import type { DetectedSpine } from "../shelfSearch";
import { canvasPicture, reducePhoto } from "./canvasPicture";
import { DICTIONARY, readModelFile, SPINE_DETECTOR, TEXT_DETECTOR, TEXT_READER } from "./modelFiles";
import { detectSpines } from "./spineDetector";
import { PICTURE_MAX_LONG, PICTURE_QUALITY, pictureHeight } from "../spinePicture";
import { readBooks, readingTurn, spineImage, spineResult, spineThickness, withMargin, type Line } from "./spineReader";
import type { Picture, Pixels, ReadingModels, RunModel, SpineBox, Tensor } from "./types";

/**
 * The page asks: `release` frees the photo of the scan in progress and gets no answer. `warm` builds the text networks
 * ahead of the first spine and gets no answer either: a failure is seen again by the read that needs them.
 */
export type WorkerRequest =
  | { type: "detect"; scan: number; photo: Blob }
  | { type: "read"; scan: number; photo: Blob; box: SpineBox }
  | { type: "release" }
  | { type: "warm" };

export type WorkerReply =
  /** `photo`: the photo made smaller, when it was huge. The boxes are on it, and the spines are read on it. */
  | { type: "spines"; boxes: SpineBox[]; previews: string[]; photo?: Blob }
  | { type: "books"; books: DetectedSpine[] }
  /** `step`: what the worker was doing. */
  | { type: "error"; message: string; name?: string; stack?: string; step?: string };

/** Height and JPEG quality of the spine pictures sent with the list of spines: small, the phone is slow. */
const PREVIEW_HEIGHT = 72;
const PREVIEW_QUALITY = 0.7;
/** Confidence that makes a line trustworthy enough to call the spine reliable. */
const RELIABLE_CONF = 0.9;

// GitHub Pages cannot send the headers that threads need: one thread, and the wasm served from our own origin.
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: wasmUrl };
ort.env.logLevel = "error";

const createSession = async (file: string) =>
  ort.InferenceSession.create(await readModelFile(file), { executionProviders: ["wasm"], logSeverityLevel: 3 });

function runner(session: ort.InferenceSession): RunModel {
  const input = session.inputNames[0];
  const output = session.outputNames[0];
  return async ({ data, dims }: Tensor): Promise<Tensor> => {
    const result = await session.run({ [input]: new ort.Tensor("float32", data, dims) });
    const out = result[output];
    return { data: out.data as Float32Array, dims: out.dims };
  };
}

async function build(): Promise<ReadingModels> {
  const [textDetector, textReader, dict] = await Promise.all([
    createSession(TEXT_DETECTOR),
    createSession(TEXT_READER),
    readModelFile(DICTIONARY),
  ]);
  return {
    textDetector: runner(textDetector),
    textReader: runner(textReader),
    dict: JSON.parse(new TextDecoder().decode(dict)) as string[],
  };
}

let models: Promise<ReadingModels> | undefined;
/** Sessions are built once; a failed build is tried again next time. */
function readingModels(): Promise<ReadingModels> {
  models ??= build().catch((error: unknown) => {
    models = undefined;
    throw error;
  });
  return models;
}

/** Finds the spines. The network is let go right after: it is used once per photo and takes the most memory. */
async function findSpines(picture: Picture): Promise<SpineBox[]> {
  const session = await createSession(SPINE_DETECTOR);
  try {
    return await detectSpines(picture, runner(session));
  } finally {
    await session.release();
  }
}

async function toDataUrl(pixels: Pixels, quality: number): Promise<string> {
  const canvas = new OffscreenCanvas(pixels.width, pixels.height);
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

const letters = (text: string) => text.match(/\p{L}/gu)?.length ?? 0;

async function describe(picture: Picture, spine: SpineBox, lines: Line[]): Promise<DetectedSpine> {
  const { title, volume } = spineResult(lines);
  const reliable = lines.some((l) => l.conf >= RELIABLE_CONF && letters(l.text) >= 4);
  // The picture of the book: its size on the photo, see spinePicture.ts.
  const image = await toDataUrl(spineImage(picture, spine, readingTurn(lines), pictureHeight(spineThickness(spine)), PICTURE_MAX_LONG), PICTURE_QUALITY);
  return { title, ...(volume !== undefined ? { volume } : {}), image, reliable };
}

/** The spines of the photo, with a small picture of each one as it stands (turn 0). */
async function detect(picture: Picture): Promise<{ boxes: SpineBox[]; previews: string[] }> {
  const boxes = await findSpines(picture);
  const previews: string[] = [];
  for (const box of boxes) previews.push(await toDataUrl(spineImage(picture, box, 0, PREVIEW_HEIGHT), PREVIEW_QUALITY));
  return { boxes, previews };
}

/** The books on one spine: one per book, usually one; two thin books can look like one spine. */
async function read(picture: Picture, box: SpineBox): Promise<DetectedSpine[]> {
  const found = await readBooks(picture, withMargin(box), await readingModels());
  return Promise.all(found.map(({ spine, lines }) => describe(picture, spine, lines)));
}

/** Older Safari refuses the option with a TypeError. The page has then turned the photo upright (uprightPhoto). */
const decode = (photo: Blob) =>
  createImageBitmap(photo, { imageOrientation: "from-image" }).catch((error: unknown) => {
    if (error instanceof TypeError) return createImageBitmap(photo);
    throw error;
  });

/** The photo of the scan in progress, decoded once: every spine is cut from it. */
let decoded: { scan: number; bitmap: ImageBitmap; picture: Picture; reduced?: Blob } | undefined;
async function pictureOf(scan: number, photo: Blob, reduce = false): Promise<Picture> {
  if (decoded?.scan !== scan) {
    decoded?.bitmap.close();
    decoded = undefined;
    let bitmap = await decode(photo);
    const reduced = reduce ? await reducePhoto(bitmap) : undefined;
    if (reduced) {
      bitmap.close();
      bitmap = await createImageBitmap(reduced);
    }
    decoded = { scan, bitmap, picture: canvasPicture(bitmap), reduced };
  }
  return decoded.picture;
}

/** What the worker is doing, sent with an error: Safari often gives an error without a stack. */
let step = "";

const reply = (message: WorkerReply) => self.postMessage(message);

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  if (message.type === "release") {
    decoded?.bitmap.close();
    decoded = undefined;
    return;
  }
  if (message.type === "warm") {
    await readingModels().catch(() => undefined);
    return;
  }
  try {
    if (message.type === "detect") {
      step = "detect.decode";
      const picture = await pictureOf(message.scan, message.photo, true);
      step = "detect.spines";
      const { boxes, previews } = await detect(picture);
      reply({ type: "spines", boxes, previews, photo: decoded?.reduced });
    } else {
      step = "read.decode";
      const picture = await pictureOf(message.scan, message.photo);
      step = "read.spine";
      reply({ type: "books", books: await read(picture, message.box) });
    }
  } catch (error) {
    const { name, message: text, stack } = error instanceof Error ? error : new Error(String(error));
    reply({ type: "error", message: text, name, stack, step });
  }
};
