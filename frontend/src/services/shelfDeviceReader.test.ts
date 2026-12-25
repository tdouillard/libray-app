import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ShelfReadEvents } from "./shelfScanTypes";

const mocks = vi.hoisted(() => ({
  supported: vi.fn(),
  models: vi.fn(),
  tesseract: vi.fn(),
}));
vi.mock("./spineModels", () => ({ modelsSupported: mocks.supported, readShelfWithModels: mocks.models }));
vi.mock("./shelfReader", () => ({ readShelf: mocks.tesseract }));

import { readShelfOnDevice } from "./shelfDeviceReader";

const photo = new Blob(["photo"]);

/** Events that record what the reader reports. */
function events(signal?: AbortSignal) {
  return { signal, onSpines: vi.fn(), onRead: vi.fn(), onUnclear: vi.fn() };
}

beforeEach(() => {
  mocks.supported.mockReset().mockReturnValue(true);
  mocks.models.mockReset();
  mocks.tesseract.mockReset().mockResolvedValue(undefined);
});

describe("readShelfOnDevice", () => {
  it("reads with Tesseract when the models cannot run here", async () => {
    mocks.supported.mockReturnValue(false);
    const reader = events();
    await readShelfOnDevice(photo, reader);
    expect(mocks.models).not.toHaveBeenCalled();
    expect(mocks.tesseract).toHaveBeenCalledWith(photo, reader);
  });

  it("keeps the models' answer when they read the books", async () => {
    mocks.models.mockImplementation(async (_photo: Blob, streamed: ShelfReadEvents) => {
      streamed.onSpines([{ id: "a" }]);
      streamed.onRead("a", [{ title: "Asterix le Gaulois" }]);
    });
    const reader = events();
    await readShelfOnDevice(photo, reader);
    expect(reader.onRead).toHaveBeenCalledWith("a", [{ title: "Asterix le Gaulois" }]);
    expect(mocks.tesseract).not.toHaveBeenCalled();
  });

  it("hands the photo to Tesseract when the models fail before any book is read", async () => {
    mocks.models.mockImplementation(async (_photo: Blob, streamed: ShelfReadEvents) => {
      streamed.onSpines([{ id: "a" }]);
      throw new Error("no model");
    });
    const reader = events();
    await readShelfOnDevice(photo, reader);
    expect(mocks.tesseract).toHaveBeenCalledWith(photo, reader);
  });

  it("hands the photo to Tesseract when the models find no spine", async () => {
    mocks.models.mockImplementation(async (_photo: Blob, streamed: ShelfReadEvents) => {
      streamed.onSpines([]);
    });
    const reader = events();
    await readShelfOnDevice(photo, reader);
    expect(mocks.tesseract).toHaveBeenCalledWith(photo, reader);
  });

  it("passes on a failure once a book is out: the reader does not mix two readings", async () => {
    mocks.models.mockImplementation(async (_photo: Blob, streamed: ShelfReadEvents) => {
      streamed.onSpines([{ id: "a" }, { id: "b" }]);
      streamed.onRead("a", [{ title: "Goetz Fane" }]);
      throw new Error("boom");
    });
    await expect(readShelfOnDevice(photo, events())).rejects.toThrow("boom");
    expect(mocks.tesseract).not.toHaveBeenCalled();
  });

  it("says which reader it starts: the models, then Tesseract when they fall back", async () => {
    mocks.models.mockImplementation(async (_photo: Blob, streamed: ShelfReadEvents) => {
      streamed.onSpines([{ id: "a" }]);
      streamed.onRead("a", [{ title: "Asterix le Gaulois" }]);
    });
    const reader = { ...events(), onEngine: vi.fn() };
    await readShelfOnDevice(photo, reader);
    expect(reader.onEngine.mock.calls).toEqual([["models"]]);

    mocks.models.mockImplementation(async (_photo: Blob, streamed: ShelfReadEvents) => {
      streamed.onSpines([]);
    });
    const fallback = { ...events(), onEngine: vi.fn() };
    await readShelfOnDevice(photo, fallback);
    expect(fallback.onEngine.mock.calls).toEqual([["models"], ["tesseract"]]);
  });

  it("says Tesseract when the models cannot run here", async () => {
    mocks.supported.mockReturnValue(false);
    const reader = { ...events(), onEngine: vi.fn() };
    await readShelfOnDevice(photo, reader);
    expect(reader.onEngine.mock.calls).toEqual([["tesseract"]]);
  });

  it("passes on the abort without reading again", async () => {
    const controller = new AbortController();
    mocks.models.mockImplementation(async () => {
      controller.abort();
      throw new DOMException("stopped", "AbortError");
    });
    const error = await readShelfOnDevice(photo, events(controller.signal)).catch((e: unknown) => e);
    expect((error as DOMException).name).toBe("AbortError");
    expect(mocks.tesseract).not.toHaveBeenCalled();
  });
});
