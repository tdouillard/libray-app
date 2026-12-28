import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DetectedSpine } from "../shelfSearch";
import type { ShelfReadEvents } from "../shelfScanTypes";
import type { SpineBox } from "./types";

type Listener<T> = ((event: T) => void) | null;

/** A worker that only records what it is sent, and lets the test send back replies or crash. */
class FakeWorker {
  static created: FakeWorker[] = [];
  messages: unknown[] = [];
  terminated = false;
  onmessage: Listener<{ data: unknown }> = null;
  onerror: Listener<{ message: string }> = null;

  constructor() {
    FakeWorker.created.push(this);
  }
  postMessage(message: unknown) {
    this.messages.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  reply(data: unknown) {
    this.onmessage?.({ data });
  }
  crash(message: string) {
    this.onerror?.({ message });
  }
}

const ensureModels = vi.hoisted(() => vi.fn<(onPercent?: (percent: number) => void, signal?: AbortSignal) => Promise<void>>(async () => {}));
vi.mock("./modelFiles", () => ({ ensureModels }));

/** A spine whose short side is `thickness` pixels tall, starting at x. */
const box = (x: number, thickness = 10): SpineBox => ({
  quad: [
    [x, 0],
    [x + 300, 0],
    [x + 300, thickness],
    [x, thickness],
  ],
  score: 1,
});
const book = (title: string, extra: Partial<DetectedSpine> = {}): DetectedSpine => ({ title, reliable: true, image: "img", ...extra });
const photo = (name: string) => new Blob([name], { type: "image/jpeg" });

/** Waits until the check holds: the reader works in steps that go through promises. */
const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true));

/** What a worker was asked to do, without the warm-up requests. */
const jobs = (worker: FakeWorker) => worker.messages.filter((message) => (message as { type: string }).type !== "warm");

/** Records every call of the events, in order, as one line each. */
function recorder() {
  const log: string[] = [];
  const events: ShelfReadEvents = {
    onStage: (stage) => log.push(`stage:${stage.step}${stage.step === "download" ? `:${stage.percent}` : ""}`),
    onSpines: (spines) => log.push(`spines:${spines.map((s) => s.id).join(",")}`),
    onReading: (id) => log.push(`reading:${id}`),
    onUnclear: (id) => log.push(`unclear:${id}`),
    onRead: (id, books) => log.push(`read:${id}:${books.map((b) => b.title).join("|")}`),
  };
  return { log, events };
}

let readShelfWithModels: typeof import("./index").readShelfWithModels;
let modelsSupported: typeof import("./index").modelsSupported;
let poolSize: typeof import("./index").poolSize;
let warmReaders: typeof import("./index").warmReaders;

beforeEach(async () => {
  vi.resetModules();
  FakeWorker.created = [];
  ensureModels.mockClear();
  ensureModels.mockImplementation(async () => {});
  vi.stubGlobal("Worker", FakeWorker);
  // Two cores: one worker, so the first tests follow a single worker.
  vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
  ({ readShelfWithModels, modelsSupported, poolSize, warmReaders } = await import("./index"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("readShelfWithModels", () => {
  it("reports the spines first, then each spine as it is read, and the untitled ones at the end", async () => {
    const { log, events } = recorder();
    const job = readShelfWithModels(photo("a"), events);
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    expect(detector.messages[0]).toEqual({ type: "detect", scan: 1, photo: expect.any(Blob) });

    // Spine A: a title. Spine B: no title, and too thick to be a book once the usual thickness is known.
    detector.reply({ type: "spines", boxes: [box(0), box(100, 100)], previews: ["data:a", "data:b"] });
    await until(() => detector.messages.length === 2);
    const [idA, idB] = log.filter((line) => line.startsWith("spines:"))[0].slice("spines:".length).split(",");
    expect(log).toEqual(["stage:search", `spines:${idA},${idB}`, `reading:${idA}`]);

    detector.reply({ type: "books", books: [book("Asterix le Gaulois", { volume: 3 })] });
    await until(() => detector.messages.length === 3);
    detector.reply({ type: "books", books: [book("")] });
    await job;

    expect(log).toEqual([
      "stage:search",
      `spines:${idA},${idB}`,
      `reading:${idA}`,
      `read:${idA}:Asterix le Gaulois`,
      `reading:${idB}`,
      `unclear:${idB}`,
      `read:${idB}:`,
    ]);
  });

  it("reads the spines on the smaller photo when the detector made one", async () => {
    const { events } = recorder();
    const smaller = photo("smaller");
    const job = readShelfWithModels(photo("huge"), events);
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    detector.reply({ type: "spines", boxes: [box(0)], previews: ["a"], photo: smaller });
    await until(() => detector.messages.length === 2);
    expect((detector.messages[1] as { photo: Blob }).photo).toBe(smaller);
    detector.reply({ type: "books", books: [book("Asterix le Gaulois")] });
    await job;
  });

  it("asks for the title of a spine with a few letters, and forgets a box with none (a shelf board)", async () => {
    const { events } = recorder();
    const onRead = vi.fn();
    const job = readShelfWithModels(photo("a"), { ...events, onRead });
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    // The same thickness for all: only the letters make the difference.
    detector.reply({ type: "spines", boxes: [box(0), box(20), box(40)], previews: ["a", "b", "c"] });
    for (const [index, title] of ["Asterix le Gaulois", "ab", ""].entries()) {
      await until(() => detector.messages.length === index + 2);
      detector.reply({ type: "books", books: [book(title)] });
    }
    await job;
    expect(onRead.mock.calls.map(([, books]) => books.map((b: DetectedSpine) => b.title))).toEqual([["Asterix le Gaulois"], [""], []]);
  });

  it("keeps the volume and the picture of each book, and drops the books without a title", async () => {
    const { events } = recorder();
    const onRead = vi.fn();
    const job = readShelfWithModels(photo("a"), { ...events, onRead });
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    detector.reply({ type: "spines", boxes: [box(0)], previews: ["data:a"] });
    await until(() => detector.messages.length === 2);
    detector.reply({ type: "books", books: [book("Asterix le Gaulois", { volume: 3, image: "turned" }), book("ok")] });
    await job;
    expect(onRead).toHaveBeenCalledWith(expect.any(String), [book("Asterix le Gaulois", { volume: 3, image: "turned" })]);
  });

  it("sends the photo to the detector, then releases it once the scan is over", async () => {
    const { events } = recorder();
    const job = readShelfWithModels(photo("a"), events);
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    detector.reply({ type: "spines", boxes: [], previews: [] });
    await job;
    expect(detector.messages).toEqual([{ type: "detect", scan: 1, photo: expect.any(Blob) }, { type: "release" }]);
  });

  it("starts no extra worker until the detection is under way, then shares the spines between them", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 6 });
    const { events } = recorder();
    const job = readShelfWithModels(photo("a"), events);
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    // Detection started: now the pool grows to three workers.
    expect(FakeWorker.created).toHaveLength(3);

    detector.reply({ type: "spines", boxes: [box(0), box(100), box(200), box(300)], previews: ["a", "b", "c", "d"] });
    const [, second, third] = FakeWorker.created;
    await until(() => jobs(second).length === 1 && jobs(third).length === 1);
    expect(detector.messages[1]).toMatchObject({ type: "read", box: box(0) });
    expect(jobs(second)[0]).toMatchObject({ type: "read", box: box(100) });
    expect(jobs(third)[0]).toMatchObject({ type: "read", box: box(200) });

    // The first worker to answer takes the spine left over.
    second.reply({ type: "books", books: [book("Goetz")] });
    await until(() => jobs(second).length === 2);
    expect(jobs(second)[1]).toMatchObject({ type: "read", box: box(300) });

    detector.reply({ type: "books", books: [book("A")] });
    third.reply({ type: "books", books: [book("C")] });
    second.reply({ type: "books", books: [book("D")] });
    await job;
    expect(FakeWorker.created.every((worker) => !worker.terminated)).toBe(true);
  });

  it("hands the spine of an extra worker that fails to another one, and the scan goes on", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 6 });
    const { log, events } = recorder();
    const job = readShelfWithModels(photo("a"), events);
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    detector.reply({ type: "spines", boxes: [box(0), box(100), box(200)], previews: ["a", "b", "c"] });
    const [, second, third] = FakeWorker.created;
    await until(() => jobs(second).length === 1 && jobs(third).length === 1);

    third.crash("out of memory");
    await until(() => third.terminated);
    detector.reply({ type: "books", books: [book("Asterix le Gaulois")] });
    second.reply({ type: "books", books: [book("Goetz Fane")] });
    await until(() => detector.messages.length === 3);
    expect(detector.messages[2]).toMatchObject({ type: "read", box: box(200) });
    detector.reply({ type: "books", books: [book("Fane")] });
    await job;

    expect(log.filter((line) => line.startsWith("read:"))).toHaveLength(3);
  });

  it("fails the scan when the detector fails, so that the device reader can take over", async () => {
    const { log, events } = recorder();
    const job = readShelfWithModels(photo("a"), events);
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    detector.reply({ type: "error", message: "no model" });
    await expect(job).rejects.toThrow("no model");
    expect(detector.terminated).toBe(true);
    expect(log).toEqual(["stage:search"]);
  });

  it("fails when the last worker of a scan fails in the middle of it", async () => {
    const { events } = recorder();
    const job = readShelfWithModels(photo("a"), events);
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    detector.reply({ type: "spines", boxes: [box(0)], previews: ["a"] });
    await until(() => detector.messages.length === 2);
    detector.crash("boom");
    await expect(job).rejects.toThrow("boom");
  });

  it("stops at once on abort: rejects with AbortError, terminates the workers and reports nothing more", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 6 });
    const { log, events } = recorder();
    const controller = new AbortController();
    const job = readShelfWithModels(photo("a"), { ...events, signal: controller.signal });
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    detector.reply({ type: "spines", boxes: [box(0), box(100)], previews: ["a", "b"] });
    await until(() => FakeWorker.created.length === 3);
    const before = log.length;

    controller.abort();
    const error = await job.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe("AbortError");
    expect(FakeWorker.created.every((worker) => worker.terminated)).toBe(true);

    // Late answers of the terminated workers are not reported.
    detector.reply({ type: "books", books: [book("Asterix")] });
    expect(log).toHaveLength(before);
  });

  it("rejects with AbortError at once when stopped before it starts", async () => {
    const controller = new AbortController();
    controller.abort();
    const { events } = recorder();
    await expect(readShelfWithModels(photo("a"), { ...events, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(FakeWorker.created).toHaveLength(0);
  });

  it("forwards the download of the models as a percent, then the search", async () => {
    ensureModels.mockImplementation(async (onPercent?: (percent: number) => void) => {
      onPercent?.(42);
    });
    const { log, events } = recorder();
    const job = readShelfWithModels(photo("a"), events);
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    detector.reply({ type: "spines", boxes: [], previews: [] });
    await job;
    expect(log).toEqual(["stage:download:42", "stage:search", "spines:"]);
  });

  it("stops the workers 60 seconds after the last scan, to free the phone's memory", async () => {
    vi.useFakeTimers();
    const { events } = recorder();
    const job = readShelfWithModels(photo("a"), events);
    const detector = await waitForWorker();
    await until(() => detector.messages.length === 1);
    detector.reply({ type: "spines", boxes: [], previews: [] });
    await job;

    vi.advanceTimersByTime(59_999);
    expect(detector.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(detector.terminated).toBe(true);
  });
});

describe("pool of four", () => {
  it("starts four workers for a scan on a big device", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 8 });
    const { events } = recorder();
    const job = readShelfWithModels(photo("a"), events);
    const detector = await waitForWorker();
    await until(() => jobs(detector).length === 1);
    expect(FakeWorker.created).toHaveLength(4);
    detector.reply({ type: "spines", boxes: [], previews: [] });
    await job;
  });
});

describe("restart of the pool", () => {
  it("shares the workers between the first six photos of a row", async () => {
    const detectors: FakeWorker[] = [];
    for (let scan = 1; scan <= 6; scan += 1) detectors.push(await readEmptyPhoto(scan));
    expect(new Set(detectors).size).toBe(1);
    expect(FakeWorker.created).toHaveLength(1);
    expect(detectors[0].terminated).toBe(false);
  });

  it("gives the seventh photo of a row new workers, and terminates the old ones", async () => {
    const detectors: FakeWorker[] = [];
    for (let scan = 1; scan <= 6; scan += 1) detectors.push(await readEmptyPhoto(scan));

    const seventh = await readEmptyPhoto(7);
    expect(seventh).not.toBe(detectors[0]);
    expect(detectors[0].terminated).toBe(true);
    expect(seventh.terminated).toBe(false);
    expect(FakeWorker.created).toHaveLength(2);
  });

  it("counts the photos queued together the same way", async () => {
    const { events } = recorder();
    const queued = Array.from({ length: 7 }, (_, index) => readShelfWithModels(photo(`photo ${index + 1}`), events));
    const detectors: FakeWorker[] = [];
    for (let scan = 1; scan <= 7; scan += 1) {
      await until(() => detectorOf(scan) !== undefined);
      const detector = detectorOf(scan)!;
      detectors.push(detector);
      detector.reply({ type: "spines", boxes: [], previews: [] });
    }
    await Promise.all(queued);

    expect(new Set(detectors.slice(0, 6)).size).toBe(1);
    expect(detectors[6]).not.toBe(detectors[0]);
    expect(detectors[0].terminated).toBe(true);
    expect(FakeWorker.created).toHaveLength(2);
  });

  it("starts the count again when a scan is stopped", async () => {
    await readEmptyPhoto(1);
    await readEmptyPhoto(2);
    const controller = new AbortController();
    const { events } = recorder();
    const stopped = readShelfWithModels(photo("photo 3"), { ...events, signal: controller.signal });
    await until(() => detectorOf(3) !== undefined);
    const old = detectorOf(3)!;
    controller.abort();
    await expect(stopped).rejects.toMatchObject({ name: "AbortError" });
    expect(old.terminated).toBe(true);

    // Photos 4 to 9 share the new workers: without the reset, photo 7 would start new ones.
    const detectors: FakeWorker[] = [];
    for (let scan = 4; scan <= 9; scan += 1) detectors.push(await readEmptyPhoto(scan));
    expect(new Set(detectors).size).toBe(1);
    expect(detectors[0]).not.toBe(old);
    expect(FakeWorker.created).toHaveLength(2);
  });

  it("starts the count again after the idle timeout", async () => {
    vi.useFakeTimers();
    for (let scan = 1; scan <= 5; scan += 1) await readEmptyPhoto(scan);
    vi.advanceTimersByTime(60_000);
    expect(FakeWorker.created[0].terminated).toBe(true);

    // Photos 6 to 11 share the new workers: without the reset, photo 7 would start new ones.
    const detectors: FakeWorker[] = [];
    for (let scan = 6; scan <= 11; scan += 1) detectors.push(await readEmptyPhoto(scan));
    expect(new Set(detectors).size).toBe(1);
    expect(detectors[0]).not.toBe(FakeWorker.created[0]);
    expect(FakeWorker.created).toHaveLength(2);
  });
});

describe("warmReaders", () => {
  beforeEach(() => {
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("createImageBitmap", () => undefined);
  });

  /** A download the test finishes by hand: every call waits for the same gate. */
  function gate(): () => void {
    let open!: () => void;
    const done = new Promise<void>((resolve) => (open = resolve));
    ensureModels.mockImplementation(() => done);
    return open;
  }

  it("starts the pool and builds the networks once the models are downloaded, and not before", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 6 });
    const open = gate();
    warmReaders();
    await Promise.resolve();
    expect(FakeWorker.created).toHaveLength(0);

    open();
    await until(() => FakeWorker.created.length === 3);
    for (const worker of FakeWorker.created) expect(worker.messages).toEqual([{ type: "warm" }]);
  });

  it("leaves the warmed pool to the scan: no worker is started twice", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 6 });
    warmReaders();
    await until(() => FakeWorker.created.length === 3);

    const { log, events } = recorder();
    const job = readShelfWithModels(photo("a"), events);
    const detector = await waitForWorker();
    await until(() => jobs(detector).length === 1);
    detector.reply({ type: "spines", boxes: [box(0)], previews: ["a"] });
    await until(() => jobs(detector).length === 2);
    detector.reply({ type: "books", books: [book("Asterix le Gaulois")] });
    await job;
    expect(FakeWorker.created).toHaveLength(3);
    expect(log.some((line) => line.startsWith("read:") && line.endsWith(":Asterix le Gaulois"))).toBe(true);
  });

  it("stops the warmed workers after 60 seconds when no photo comes", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
    warmReaders();
    // Lets the download (already done) and the warm-up run, without moving the clock.
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(FakeWorker.created).toHaveLength(1);

    vi.advanceTimersByTime(59_999);
    expect(FakeWorker.created[0].terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(FakeWorker.created[0].terminated).toBe(true);
  });

  it("does nothing on a device that cannot run the networks", async () => {
    vi.stubGlobal("Worker", undefined);
    warmReaders();
    await Promise.resolve();
    expect(ensureModels).not.toHaveBeenCalled();
  });

  it("starts no worker when the scan is stopped while the models download", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 6 });
    const open = gate();
    warmReaders();
    const controller = new AbortController();
    const { events } = recorder();
    const job = readShelfWithModels(photo("a"), { ...events, signal: controller.signal });
    await until(() => ensureModels.mock.calls.length === 2);

    controller.abort();
    await expect(job).rejects.toMatchObject({ name: "AbortError" });
    open();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(FakeWorker.created).toHaveLength(0);
  });

  it("terminates the warmed workers when a scan is stopped, and starts no more", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, deviceMemory: 6 });
    warmReaders();
    await until(() => FakeWorker.created.length === 3);

    const controller = new AbortController();
    const { events } = recorder();
    const job = readShelfWithModels(photo("a"), { ...events, signal: controller.signal });
    await until(() => jobs(FakeWorker.created[0]).length === 1);
    controller.abort();
    await expect(job).rejects.toMatchObject({ name: "AbortError" });
    expect(FakeWorker.created.every((worker) => worker.terminated)).toBe(true);
    expect(FakeWorker.created).toHaveLength(3);
  });
});

describe("poolSize", () => {
  it("keeps one worker with little memory", () => {
    expect(poolSize(2, 8)).toBe(1);
    expect(poolSize(2, 16)).toBe(1);
  });

  it("uses half the cores, between one and three", () => {
    expect(poolSize(undefined, 2)).toBe(1);
    expect(poolSize(undefined, 4)).toBe(2);
    expect(poolSize(6, 16)).toBe(3);
  });

  it("uses four workers on a device with 8 GB and at least 8 cores", () => {
    expect(poolSize(8, 8)).toBe(4);
    expect(poolSize(8, 16)).toBe(4);
    expect(poolSize(8, 6)).toBe(3);
  });

  it("stops at two when the browser hides the memory (Safari)", () => {
    expect(poolSize(undefined, 8)).toBe(2);
  });
});

describe("modelsSupported", () => {
  it("needs Worker, OffscreenCanvas, createImageBitmap and WebAssembly", () => {
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("createImageBitmap", () => undefined);
    expect(modelsSupported()).toBe(true);

    vi.unstubAllGlobals();
    vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
    vi.stubGlobal("Worker", undefined);
    expect(modelsSupported()).toBe(false);
  });
});

/** The first worker the scan starts (the detector). */
async function waitForWorker(): Promise<FakeWorker> {
  await until(() => FakeWorker.created.length >= 1);
  return FakeWorker.created[0];
}

/** The worker that was sent the detection of the scan `scan` (scans are numbered from 1 in each test). */
function detectorOf(scan: number): FakeWorker | undefined {
  return FakeWorker.created.find((worker) =>
    worker.messages.some((message) => (message as { type: string; scan?: number }).type === "detect" && (message as { scan: number }).scan === scan)
  );
}

/** Reads a photo with no spine on it, to the end of its scan, and returns the worker that detected it. */
async function readEmptyPhoto(scan: number): Promise<FakeWorker> {
  const { events } = recorder();
  const job = readShelfWithModels(photo(`photo ${scan}`), events);
  await until(() => detectorOf(scan) !== undefined);
  const detector = detectorOf(scan)!;
  detector.reply({ type: "spines", boxes: [], previews: [] });
  await job;
  return detector;
}
