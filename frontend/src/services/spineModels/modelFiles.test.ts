import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureModels, MODEL_FILES, readModelFile } from "./modelFiles";

const url = (name: string) => `/models/${name}`;
const SIZE = 10;

let store: Map<string, Response>;
let cache: { match: ReturnType<typeof vi.fn>; put: ReturnType<typeof vi.fn> };
let names: string[];
let fetchMock: ReturnType<typeof vi.fn>;

/** A response of SIZE bytes, with its length in the header unless `length` says otherwise. */
const file = (length: string | null = String(SIZE), status = 200) =>
  new Response(new Uint8Array(SIZE), { status, headers: length === null ? {} : { "Content-Length": length } });

beforeEach(() => {
  store = new Map();
  names = [];
  cache = {
    match: vi.fn(async (request: string) => store.get(request)?.clone()),
    put: vi.fn(async (request: string, response: Response) => {
      store.set(request, response);
    }),
  };
  vi.stubGlobal("caches", {
    open: vi.fn(async () => cache),
    keys: vi.fn(async () => names),
    delete: vi.fn(async () => true),
  });
  fetchMock = vi.fn(async () => file());
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ensureModels", () => {
  it("downloads the missing files into the cache, and reports the percent to the end", async () => {
    const onPercent = vi.fn();
    await ensureModels(onPercent);
    expect(fetchMock).toHaveBeenCalledTimes(MODEL_FILES.length);
    expect(cache.put).toHaveBeenCalledTimes(MODEL_FILES.length);
    expect(onPercent).toHaveBeenLastCalledWith(100);
  });

  it("reports nothing and fetches nothing when the files are cached", async () => {
    for (const name of MODEL_FILES) store.set(url(name), file());
    const onPercent = vi.fn();
    await ensureModels(onPercent);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onPercent).not.toHaveBeenCalled();
  });

  it("skips the percent when one length is unknown, but still caches the files", async () => {
    fetchMock.mockImplementation(async () => file(null));
    const onPercent = vi.fn();
    await ensureModels(onPercent);
    expect(onPercent).not.toHaveBeenCalled();
    expect(cache.put).toHaveBeenCalledTimes(MODEL_FILES.length);
  });

  it("fails on a response that is not ok, and never caches it", async () => {
    fetchMock.mockImplementation(async () => file(String(SIZE), 404));
    await expect(ensureModels()).rejects.toThrow("(404)");
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("is not an error when the cache cannot be written: the files are fetched later", async () => {
    cache.put.mockRejectedValue(new DOMException("quota", "QuotaExceededError"));
    await expect(ensureModels()).resolves.toBeUndefined();
  });

  it("deletes the caches of the older versions of the models only", async () => {
    names = ["shelf-models-v1", "other-cache", "shelf-models-v3", "shelf-models-v4"];
    await ensureModels();
    expect(caches.delete).toHaveBeenCalledWith("shelf-models-v1");
    expect(caches.delete).toHaveBeenCalledWith("shelf-models-v3");
    expect(caches.delete).not.toHaveBeenCalledWith("shelf-models-v4");
    expect(caches.delete).not.toHaveBeenCalledWith("other-cache");
  });

  it("does nothing without the Cache API", async () => {
    vi.stubGlobal("caches", undefined);
    await ensureModels(vi.fn());
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("readModelFile", () => {
  it("reads the file from the cache when it is there", async () => {
    store.set(url("text-reader.dict.json"), file());
    const bytes = await readModelFile("text-reader.dict.json");
    expect(bytes.byteLength).toBe(SIZE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches the file when it is not cached", async () => {
    await readModelFile("spine-detector.onnx");
    expect(fetchMock).toHaveBeenCalledWith(url("spine-detector.onnx"));
  });
});
