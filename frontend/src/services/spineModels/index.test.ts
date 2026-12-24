import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DetectedSpine } from "../shelfSearch";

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

const SPINE: DetectedSpine = { title: "Asterix", volume: 3, image: "data:image/jpeg;base64,", reliable: true };
const photo = (name: string) => new Blob([name], { type: "image/jpeg" });
/** Lets the queue start the next job. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

let readShelfWithModels: typeof import("./index").readShelfWithModels;
let modelsSupported: typeof import("./index").modelsSupported;

beforeEach(async () => {
  vi.resetModules();
  FakeWorker.created = [];
  vi.stubGlobal("Worker", FakeWorker);
  ({ readShelfWithModels, modelsSupported } = await import("./index"));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readShelfWithModels", () => {
  it("starts one worker and keeps it for the next photo", async () => {
    const first = readShelfWithModels(photo("a"));
    await tick();
    FakeWorker.created[0].reply({ type: "done", spines: [SPINE], backend: "wasm" });
    expect(await first).toEqual([SPINE]);

    const second = readShelfWithModels(photo("b"));
    await tick();
    FakeWorker.created[0].reply({ type: "done", spines: [], backend: "webgpu" });
    expect(await second).toEqual([]);

    expect(FakeWorker.created).toHaveLength(1);
    expect(FakeWorker.created[0].messages).toEqual([{ photo: expect.any(Blob) }, { photo: expect.any(Blob) }]);
  });

  it("reports the progress of the photo it is reading", async () => {
    const onProgress = vi.fn();
    const job = readShelfWithModels(photo("a"), onProgress);
    await tick();
    const worker = FakeWorker.created[0];
    worker.reply({ type: "progress", done: 0, total: 2 });
    worker.reply({ type: "progress", done: 1, total: 2 });
    worker.reply({ type: "done", spines: [SPINE], backend: "wasm" });
    await job;
    expect(onProgress.mock.calls).toEqual([
      [0, 2],
      [1, 2],
    ]);
  });

  it("handles one photo at a time: the next is sent once the previous is done", async () => {
    const first = readShelfWithModels(photo("a"));
    const second = readShelfWithModels(photo("b"));
    await tick();
    const worker = FakeWorker.created[0];
    expect(worker.messages).toHaveLength(1);

    worker.reply({ type: "done", spines: [], backend: "wasm" });
    await first;
    await tick();
    expect(worker.messages).toHaveLength(2);

    worker.reply({ type: "done", spines: [SPINE], backend: "wasm" });
    expect(await second).toEqual([SPINE]);
  });

  it("rejects on a worker crash, drops the worker, and the next photo gets a new one", async () => {
    const crashed = readShelfWithModels(photo("a"));
    await tick();
    FakeWorker.created[0].crash("boom");
    await expect(crashed).rejects.toThrow("boom");
    expect(FakeWorker.created[0].terminated).toBe(true);

    const next = readShelfWithModels(photo("b"));
    await tick();
    expect(FakeWorker.created).toHaveLength(2);
    FakeWorker.created[1].reply({ type: "done", spines: [SPINE], backend: "wasm" });
    expect(await next).toEqual([SPINE]);
  });

  it("rejects on an error reply, drops the worker, and the queue carries on", async () => {
    const failed = readShelfWithModels(photo("a"));
    const next = readShelfWithModels(photo("b"));
    await tick();
    FakeWorker.created[0].reply({ type: "error", message: "no model" });
    await expect(failed).rejects.toThrow("no model");
    expect(FakeWorker.created[0].terminated).toBe(true);

    await tick();
    expect(FakeWorker.created).toHaveLength(2);
    FakeWorker.created[1].reply({ type: "done", spines: [SPINE], backend: "wasm" });
    expect(await next).toEqual([SPINE]);
  });
});

describe("modelsSupported", () => {
  it("needs Worker, OffscreenCanvas, createImageBitmap and WebAssembly", () => {
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("createImageBitmap", () => undefined);
    expect(modelsSupported()).toBe(true);

    vi.unstubAllGlobals();
    vi.stubGlobal("Worker", undefined);
    expect(modelsSupported()).toBe(false);
  });
});
