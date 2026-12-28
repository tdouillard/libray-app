import { booksOfSpine, usualThickness } from "../shelfReader";
import { looksLikeTitle, type DetectedSpine } from "../shelfSearch";
import type { ShelfReadEvents, ShelfReader } from "../shelfScanTypes";
import { noteStep } from "../breadcrumbs";
import { uprightPhoto } from "../image";
import { MAX_PHOTO_SIDE } from "./canvasPicture";
import { ensureModels } from "./modelFiles";
import type { WorkerReply, WorkerRequest } from "./shelf.worker";
import type { SpineBox } from "./types";

/** What the models reader needs from the browser. */
export function modelsSupported(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof createImageBitmap !== "undefined" &&
    typeof WebAssembly !== "undefined"
  );
}

/** Workers that read the spines: one on a phone with little memory, up to four on a big one. */
export function poolSize(memory: number | undefined, cores: number): number {
  if (memory !== undefined && memory < 4) return 1;
  if (memory !== undefined && memory >= 8 && cores >= 8) return 4;
  // Safari does not tell the memory, and closes a page that takes too much of it.
  return Math.min(memory === undefined ? 2 : 3, Math.max(1, Math.floor(cores / 2)));
}

/** How long the workers wait for the next photo before they are stopped, to free the memory of the phone. */
const IDLE_MS = 60_000;

/**
 * Photos read by one pool before its workers are restarted. The WebAssembly memory of a worker only grows, so a long
 * scan on an iPad ends with the page closed: a fresh pool every few photos gives that memory back. The value is a guess,
 * not measured: tune it on the device.
 */
const PHOTOS_PER_POOL = 6;

interface Slot {
  worker: Worker;
  /** The request in flight: its answer, or the error that stopped the worker, settles it. */
  pending?: { resolve: (reply: WorkerReply) => void; reject: (error: Error) => void };
  /** Failed or crashed: never given work again. */
  broken: boolean;
}

interface Spine {
  id: string;
  box: SpineBox;
  thickness: number;
  /** Small picture of the spine as it stands. */
  image: string;
}

let pool: Slot[] = [];
/** One photo at a time: the workers read one and the next waits for it. */
let queue: Promise<unknown> = Promise.resolve();
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let scans = 0;
/** Photos read by the current pool: see PHOTOS_PER_POOL. */
let photosInPool = 0;
/** True while a photo is read: the warm-up then leaves the pool to the scan. */
let scanning = false;
/** Bumped when the workers are stopped: a warm-up that was waiting for the models then starts no worker. */
let epoch = 0;

const abortError = () => new DOMException("The shelf scan was stopped", "AbortError");

/** The error of the worker, with its own name and stack: they say more than those of the page (see errorLogs.ts). */
function workerError({ message, name, stack, step }: Extract<WorkerReply, { type: "error" }>): Error {
  const error = Object.assign(new Error(message), { workerStep: step });
  if (name) error.name = name;
  if (stack) error.stack = stack;
  return error;
}

function spawn(): Slot {
  const worker = new Worker(new URL("./shelf.worker.ts", import.meta.url), { type: "module" });
  const slot: Slot = { worker, broken: false };
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const pending = slot.pending;
    slot.pending = undefined;
    if (event.data.type === "error") {
      // A failed run can leave the models in a bad state: this worker is not given work again.
      slot.broken = true;
      pending?.reject(workerError(event.data));
    } else {
      pending?.resolve(event.data);
    }
  };
  worker.onerror = (event: ErrorEvent) => {
    const pending = slot.pending;
    slot.pending = undefined;
    slot.broken = true;
    pending?.reject(
      Object.assign(new Error(event.message || "The shelf reader stopped"), { workerStep: `crash ${event.filename ?? ""}:${event.lineno ?? ""}:${event.colno ?? ""}` })
    );
  };
  return slot;
}

const live = (): Slot[] => pool.filter((slot) => !slot.broken);

/**
 * Starts a worker. Asked to warm up, it builds its networks at once: they are read from the cache while the photo is
 * taken, or while the other workers find the spines, instead of after the first spine is sent.
 */
function addWorker(warm: boolean): Slot {
  const slot = spawn();
  pool.push(slot);
  if (warm) slot.worker.postMessage({ type: "warm" } satisfies WorkerRequest);
  return slot;
}

/** Adds workers up to `size`. A worker that cannot start is not a failure of the scan: the others read the spines. */
function growTo(size: number): void {
  while (live().length < size) {
    try {
      addWorker(true);
    } catch {
      return;
    }
  }
}

function retire(slot: Slot): void {
  slot.broken = true;
  slot.worker.terminate();
  pool = pool.filter((other) => other !== slot);
}

function stopWorkers(): void {
  epoch += 1;
  photosInPool = 0;
  for (const slot of pool) slot.worker.terminate();
  pool = [];
}

/** Stops the workers after IDLE_MS without a photo. */
function armIdle(): void {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(stopWorkers, IDLE_MS);
}

/** Workers for a scan: one on a phone with little memory, see poolSize. */
const sizeOfPool = () => poolSize((navigator as { deviceMemory?: number }).deviceMemory, navigator.hardwareConcurrency ?? 1);

/**
 * Gets the reader ready before the photo is taken: the models are downloaded, then the workers start and build their
 * networks. Nothing is reported, and a failure costs nothing: a scan starts the workers as it would have. Idle workers
 * stop after IDLE_MS, as after a scan. Nothing is done while a photo is read (the scan takes the pool) or when the
 * device cannot run the networks.
 */
export function warmReaders(): void {
  if (!modelsSupported()) return;
  const started = epoch;
  ensureModels().then(
    () => {
      if (scanning || started !== epoch) return;
      growTo(sizeOfPool());
      armIdle();
    },
    () => undefined
  );
}

function send(slot: Slot, message: WorkerRequest): Promise<WorkerReply> {
  return new Promise((resolve, reject) => {
    slot.pending = { resolve, reject };
    slot.worker.postMessage(message);
  });
}

/** Sends a request and checks the kind of answer that comes back. */
async function ask<T extends WorkerReply["type"]>(slot: Slot, message: WorkerRequest, type: T): Promise<Extract<WorkerReply, { type: T }>> {
  const reply = await send(slot, message);
  if (reply.type !== type) throw new Error(`Unexpected answer of the shelf reader: ${reply.type}`);
  return reply as Extract<WorkerReply, { type: T }>;
}

/** The short side of the spine on the photo: the thickness of the book. */
function thicknessOf({ quad: [p0, p1, p2] }: SpineBox): number {
  return Math.min(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), Math.hypot(p2[0] - p1[0], p2[1] - p1[1]));
}

/** Rejects with AbortError as soon as the signal is aborted, whatever the job is doing. */
function untilAborted<T>(job: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    job.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * Reads a shelf photo with the models. Streams like shelfReader.ts: the spines first, then each spine as its
 * books are read. Rejects with AbortError when stopped, after terminating the workers at once.
 */
export const readShelfWithModels: ShelfReader = (photo, events) => {
  const { signal } = events;
  const job = queue.then(() => readOnce(photo, events));
  queue = job.catch(() => undefined);
  return signal ? untilAborted(job, signal) : job;
};

async function readOnce(photo: Blob, events: ShelfReadEvents): Promise<void> {
  const { signal } = events;
  if (signal?.aborted) throw abortError();
  clearTimeout(idleTimer);
  // Checked before the photo starts, never during it: the photo then keeps the workers it began with.
  if (photosInPool >= PHOTOS_PER_POOL) stopWorkers();
  photosInPool += 1;
  let onAbort = () => {};
  const stopped = new Promise<never>((_, reject) => {
    onAbort = () => {
      stopWorkers();
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  scanning = true;
  try {
    await Promise.race([detectAndRead(photo, events), stopped]);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    scanning = false;
    armIdle();
  }
}

async function detectAndRead(original: Blob, events: ShelfReadEvents): Promise<void> {
  const { signal } = events;
  // Nothing is reported after an abort, not even by a step that was already running.
  const say = (send: () => void) => {
    if (!signal?.aborted) send();
  };
  const scan = ++scans;
  const size = sizeOfPool();

  const started = epoch;
  noteStep("models.download");
  await ensureModels((percent) => say(() => events.onStage?.({ step: "download", percent })));
  // Stopped while the models were downloaded: no worker starts for a scan that is over.
  if (started !== epoch) return;
  say(() => events.onStage?.({ step: "search" }));
  const photo = await uprightPhoto(original, MAX_PHOTO_SIDE);
  if (started !== epoch) return;

  noteStep("models.detect");
  try {
    // One worker finds the spines, and it reads them once found: it is not warmed up (the others are, see growTo).
    // A pool warmed up before the photo leaves it as it is.
    if (live().length === 0) addWorker(false);
    const detector = live()[0];
    const detection = ask(detector, { type: "detect", scan, photo }, "spines").catch((error: Error) => {
      retire(detector);
      throw error;
    });
    growTo(size);
    const { boxes, previews, photo: reduced } = await detection;

    noteStep("models.read");
    const spines: Spine[] = boxes.map((box, index) => ({ id: crypto.randomUUID(), box, thickness: thicknessOf(box), image: previews[index] }));
    say(() => events.onSpines(spines.map(({ id, image }) => ({ id, image }))));
    if (spines.length > 0) await readSpines(reduced ?? photo, scan, spines, events, say);
  } finally {
    // The decoded photos are freed: the workers stay up for the next photo.
    for (const slot of live()) if (!slot.pending) slot.worker.postMessage({ type: "release" });
  }
}

/**
 * Reads the spines with the live workers: each one takes the next spine when it is free. A worker that fails hands
 * its spine to another; the scan fails only when no worker is left. Then the spines without a title are decided.
 */
function readSpines(photo: Blob, scan: number, spines: Spine[], events: ShelfReadEvents, say: (send: () => void) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const waiting = [...spines];
    const titled: Spine[] = [];
    const unclear: { spine: Spine; found: DetectedSpine[] }[] = [];
    let inFlight = 0;
    let finished = false;

    const settle = (spine: Spine, found: DetectedSpine[]) => {
      const kept = found.filter((book) => looksLikeTitle(book.title));
      if (kept.length > 0) {
        titled.push(spine);
        say(() => events.onRead(spine.id, kept));
      } else {
        unclear.push({ spine, found });
        say(() => events.onUnclear?.(spine.id));
      }
    };

    /**
     * Once every spine is read: a spine with no title is a book when it is as thick as the usual titled spines,
     * as in shelfReader.ts. Otherwise it is reported with no books.
     */
    const decide = () => {
      const usual = usualThickness(titled.map((spine) => spine.thickness));
      for (const { spine, found } of unclear) {
        // Not a single letter: a shelf board or the wall more often than a book.
        if (!found.some((book) => /[\p{L}\p{N}]/u.test(book.title))) {
          say(() => events.onRead(spine.id, []));
          continue;
        }
        const decided = booksOfSpine(
          found.map((book) => book.title),
          spine.thickness,
          usual
        );
        // Same count of books as read: each keeps its own volume and picture.
        say(() => events.onRead(spine.id, decided.map((book, index) => ({ ...found[index], title: book.title, reliable: true }))));
      }
    };

    const pump = (): void => {
      if (finished) return;
      for (const slot of live()) {
        if (waiting.length === 0) break;
        if (slot.pending) continue;
        const spine = waiting.shift()!;
        inFlight += 1;
        say(() => events.onReading?.(spine.id));
        ask(slot, { type: "read", scan, photo, box: spine.box }, "books").then(
          (reply) => {
            inFlight -= 1;
            settle(spine, reply.books);
            pump();
          },
          (error: Error) => {
            inFlight -= 1;
            retire(slot);
            waiting.unshift(spine);
            pump();
            if (inFlight === 0 && live().length === 0 && !finished) {
              finished = true;
              reject(error);
            }
          }
        );
      }
      if (waiting.length === 0 && inFlight === 0 && !finished) {
        finished = true;
        decide();
        resolve();
      }
    };
    pump();
  });
}
