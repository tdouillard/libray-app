import type { DetectedSpine } from "../shelfSearch";
import type { WorkerReply } from "./shelf.worker";

/** What the models worker needs from the browser. */
export function modelsSupported(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof createImageBitmap !== "undefined" &&
    typeof WebAssembly !== "undefined"
  );
}

interface Job {
  onProgress?: (done: number, total: number) => void;
  resolve: (spines: DetectedSpine[]) => void;
  reject: (error: Error) => void;
}

let worker: Worker | undefined;
let current: Job | undefined;
/** One photo at a time: the worker reads one and the next waits for it. */
let queue: Promise<unknown> = Promise.resolve();

/** Stops a worker and forgets it, so that the next photo starts a fresh one. */
function retire(broken: Worker): void {
  broken.terminate();
  if (worker === broken) worker = undefined;
}

function start(): Worker {
  const created = new Worker(new URL("./shelf.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = (event: MessageEvent<WorkerReply>) => {
    const job = current;
    if (!job) return;
    const reply = event.data;
    if (reply.type === "progress") {
      job.onProgress?.(reply.done, reply.total);
      return;
    }
    current = undefined;
    if (reply.type === "done") {
      job.resolve(reply.spines);
      return;
    }
    // A failed run can leave the models in a bad state: the next photo gets a new worker.
    retire(created);
    job.reject(new Error(reply.message));
  };
  created.onerror = (event: ErrorEvent) => {
    const job = current;
    current = undefined;
    retire(created);
    job?.reject(new Error(event.message || "The shelf reader stopped"));
  };
  return created;
}

function send(photo: Blob, onProgress?: (done: number, total: number) => void): Promise<DetectedSpine[]> {
  return new Promise((resolve, reject) => {
    const active = worker ?? (worker = start());
    current = { onProgress, resolve, reject };
    active.postMessage({ photo });
  });
}

/** Reads the spines of a shelf photo with the models, in a worker that stays up for the next photos. */
export function readShelfWithModels(photo: Blob, onProgress?: (done: number, total: number) => void): Promise<DetectedSpine[]> {
  const job = queue.then(() => send(photo, onProgress));
  queue = job.catch(() => undefined);
  return job;
}
