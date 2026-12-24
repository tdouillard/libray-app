/**
 * Shelf reader worker: runs the four models (spine detector, text detector and reader) with onnxruntime-web, off
 * the main thread. WebGPU when the browser gives an adapter, WASM otherwise. The photo never leaves the device.
 */
// The "node" resolution of tsc ignores package exports: this loads the ambient declaration of the webgpu entry.
/// <reference types="onnxruntime-web" />
import * as ort from "onnxruntime-web/webgpu";
// The webgpu entry only works with the "asyncify" binary (it also runs the plain WASM backend).
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";
import type { DetectedSpine } from "../shelfSearch";
import { canvasPicture } from "./canvasPicture";
import { detectSpines } from "./spineDetector";
import { readingTurn, readSpine, spineImage, spineResult, type Line } from "./spineReader";
import type { Picture, Pixels, RunModel, SpineBox, SpineModels, Tensor } from "./types";

export type Backend = "webgpu" | "wasm";

export type WorkerReply =
  | { type: "progress"; done: number; total: number }
  | { type: "done"; spines: DetectedSpine[]; backend: Backend }
  | { type: "error"; message: string };

const CACHE = "shelf-models-v1";
/** Height of the spine picture kept with each spine, as in shelfReader.ts. */
const IMAGE_HEIGHT = 44;
/** Confidence that makes a line trustworthy enough to call the spine reliable. */
const RELIABLE_CONF = 0.9;

// GitHub Pages cannot send the headers that threads need: one thread, and the wasm served from our own origin.
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: wasmUrl };
ort.env.logLevel = "error";

const MODELS_DIR = `${import.meta.env.BASE_URL}models/`;

/** Downloads a file once: the Cache API keeps it for the next visits, plain fetch when there is no cache. */
async function download(name: string): Promise<ArrayBuffer> {
  const url = MODELS_DIR + name;
  if (typeof caches === "undefined") return (await fetchResponse(url)).arrayBuffer();
  const cache = await caches.open(CACHE);
  const hit = await cache.match(url);
  if (hit) return hit.arrayBuffer();
  const response = await fetchResponse(url);
  await cache.put(url, response.clone());
  return response.arrayBuffer();
}

async function fetchResponse(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Cannot load ${url} (${response.status})`);
  return response;
}

interface ModelFiles {
  spineDetector: ArrayBuffer;
  textDetector: ArrayBuffer;
  textReader: ArrayBuffer;
  dict: string[];
}

let files: Promise<ModelFiles> | undefined;
/** Downloaded once for the whole life of the worker; a failed download is tried again next time. */
function loadFiles(): Promise<ModelFiles> {
  files ??= (async () => {
    const [spineDetector, textDetector, textReader, dict] = await Promise.all([
      download("spine-detector.onnx"),
      download("text-detector.onnx"),
      download("text-reader.onnx"),
      download("text-reader.dict.json"),
    ]);
    return { spineDetector, textDetector, textReader, dict: JSON.parse(new TextDecoder().decode(dict)) as string[] };
  })().catch((error: unknown) => {
    files = undefined;
    throw error;
  });
  return files;
}

function runner(session: ort.InferenceSession): RunModel {
  const input = session.inputNames[0];
  const output = session.outputNames[0];
  return async ({ data, dims }: Tensor): Promise<Tensor> => {
    const result = await session.run({ [input]: new ort.Tensor("float32", data, dims) });
    const out = result[output];
    return { data: out.data as Float32Array, dims: out.dims };
  };
}

async function build(backend: Backend): Promise<SpineModels> {
  const loaded = await loadFiles();
  const create = (bytes: ArrayBuffer) => ort.InferenceSession.create(bytes, { executionProviders: [backend], logSeverityLevel: 3 });
  const [spineDetector, textDetector, textReader] = await Promise.all([
    create(loaded.spineDetector),
    create(loaded.textDetector),
    create(loaded.textReader),
  ]);
  return {
    spineDetector: runner(spineDetector),
    textDetector: runner(textDetector),
    textReader: runner(textReader),
    dict: loaded.dict,
  };
}

const models = new Map<Backend, Promise<SpineModels>>();
/** Sessions are built once per backend; a failed build is tried again next time. */
function modelsFor(backend: Backend): Promise<SpineModels> {
  let found = models.get(backend);
  if (!found) {
    found = build(backend).catch((error: unknown) => {
      models.delete(backend);
      throw error;
    });
    models.set(backend, found);
  }
  return found;
}

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  try {
    return gpu !== undefined && Boolean(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

/** Set once a WebGPU run has worked (true), or has failed so that the wasm is used from now on (false). */
let webGpuWorks: boolean | undefined;

async function toDataUrl(pixels: Pixels): Promise<string> {
  const canvas = new OffscreenCanvas(pixels.width, pixels.height);
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.6 });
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
  const image = await toDataUrl(spineImage(picture, spine, readingTurn(lines), IMAGE_HEIGHT));
  return { title, ...(volume !== undefined ? { volume } : {}), image, reliable };
}

async function readAll(picture: Picture, backend: Backend, reply: (message: WorkerReply) => void): Promise<DetectedSpine[]> {
  const spineModels = await modelsFor(backend);
  const spines = await detectSpines(picture, spineModels.spineDetector);
  reply({ type: "progress", done: 0, total: spines.length });
  const result: DetectedSpine[] = [];
  for (const [index, spine] of spines.entries()) {
    const lines = await readSpine(picture, spine, spineModels);
    result.push(await describe(picture, spine, lines));
    reply({ type: "progress", done: index + 1, total: spines.length });
  }
  return result;
}

async function readPhoto(photo: Blob, reply: (message: WorkerReply) => void): Promise<{ spines: DetectedSpine[]; backend: Backend }> {
  const bitmap = await createImageBitmap(photo, { imageOrientation: "from-image" });
  try {
    const picture = canvasPicture(bitmap);
    if (webGpuWorks !== false && (await hasWebGpu())) {
      try {
        const spines = await readAll(picture, "webgpu", reply);
        webGpuWorks = true;
        return { spines, backend: "webgpu" };
      } catch (error) {
        // A WebGPU failure after a good run is a real error; before it, the wasm is the way out.
        if (webGpuWorks) throw error;
        console.warn("WebGPU failed, using WASM", error);
        webGpuWorks = false;
      }
    }
    return { spines: await readAll(picture, "wasm", reply), backend: "wasm" };
  } finally {
    bitmap.close();
  }
}

const reply = (message: WorkerReply) => self.postMessage(message);

self.onmessage = async (event: MessageEvent<{ photo: Blob }>) => {
  try {
    const { spines, backend } = await readPhoto(event.data.photo, reply);
    console.info(`Shelf photo read with ${backend}`);
    reply({ type: "done", spines, backend });
  } catch (error) {
    reply({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
};
