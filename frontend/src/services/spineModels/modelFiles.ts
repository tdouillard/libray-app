/**
 * The model files of the shelf reader and the cache that keeps them on the device. Used by the page (download
 * and progress) and by the workers (reading). Bump the cache version when the models change.
 */
export const MODEL_CACHE = "shelf-models-v2";
export const SPINE_DETECTOR = "spines.onnx";
export const TEXT_DETECTOR = "text-detector.onnx";
export const TEXT_READER = "text-reader.onnx";
export const DICTIONARY = "text-reader.dict.json";
export const MODEL_FILES = [SPINE_DETECTOR, TEXT_DETECTOR, TEXT_READER, DICTIONARY];

const modelUrl = (name: string) => `${import.meta.env.BASE_URL}models/${name}`;

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** Older versions of the models are of no use any more: their caches go, to free the space. */
async function dropOldCaches(): Promise<void> {
  try {
    for (const name of await caches.keys()) {
      if (name.startsWith("shelf-models-") && name !== MODEL_CACHE) await caches.delete(name);
    }
  } catch {
    // Nothing to free: the new cache still works.
  }
}

/** A model file: from the cache when it is there, from the network otherwise (no cache: always the network). */
export async function readModelFile(name: string): Promise<ArrayBuffer> {
  const url = modelUrl(name);
  if (typeof caches !== "undefined") {
    try {
      const hit = await (await caches.open(MODEL_CACHE)).match(url);
      if (hit) return hit.arrayBuffer();
    } catch {
      // A broken cache is not an error: the file is fetched.
    }
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Cannot load ${url} (${response.status})`);
  return response.arrayBuffer();
}

/**
 * Puts the missing model files in the cache before the workers read them, and reports the download as a percent
 * of all the bytes. The percent waits until every file size is known, so it is skipped when a length is missing.
 * Nothing is reported when the files are cached. A cache that cannot be written is not an error: the workers then
 * fetch the files themselves. Never caches a response that is not ok.
 */
async function downloadModels(onPercent: (percent: number) => void): Promise<void> {
  if (typeof caches === "undefined") return;
  let cache: Cache;
  try {
    cache = await caches.open(MODEL_CACHE);
  } catch {
    return;
  }
  await dropOldCaches();

  const missing: string[] = [];
  for (const name of MODEL_FILES) {
    const hit = await cache.match(modelUrl(name)).catch(() => undefined);
    if (!hit) missing.push(name);
  }
  if (missing.length === 0) return;

  const sizes = missing.map(() => 0);
  const known = missing.map(() => false);
  const received = missing.map(() => 0);
  const report = () => {
    if (!known.every(Boolean)) return;
    const total = sum(sizes);
    // The length is the size before any transfer encoding: the bytes read can be more, never more than all.
    if (total > 0) onPercent(Math.min(100, Math.floor((100 * sum(received)) / total)));
  };

  await Promise.all(
    missing.map(async (name, index) => {
      const response = await fetch(modelUrl(name));
      if (!response.ok) throw new Error(`Cannot load ${name} (${response.status})`);
      const length = Number(response.headers.get("Content-Length"));
      if (length > 0) {
        sizes[index] = length;
        known[index] = true;
      }

      const chunks: Uint8Array<ArrayBuffer>[] = [];
      const reader = response.body?.getReader();
      if (reader) {
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          chunks.push(chunk.value as Uint8Array<ArrayBuffer>);
          received[index] += chunk.value.byteLength;
          report();
        }
      } else {
        const bytes = new Uint8Array(await response.arrayBuffer());
        chunks.push(bytes);
        received[index] = bytes.byteLength;
      }

      try {
        await cache.put(modelUrl(name), new Response(new Blob(chunks)));
      } catch {
        // Private mode or a full quota: the workers fetch this file themselves.
      }
    })
  );
}

let download: Promise<void> | undefined;
let percent: number | undefined;
const listeners = new Set<(percent: number) => void>();

/** Makes sure the model files are on the device. Shared: a scan that starts during a download follows that one. */
export function ensureModels(onPercent?: (percent: number) => void): Promise<void> {
  if (onPercent) {
    listeners.add(onPercent);
    if (download && percent !== undefined) onPercent(percent);
  }
  download ??= downloadModels((value) => {
    if (value === percent) return;
    percent = value;
    for (const listener of listeners) listener(value);
  }).finally(() => {
    download = undefined;
    percent = undefined;
    listeners.clear();
  });
  return download;
}
