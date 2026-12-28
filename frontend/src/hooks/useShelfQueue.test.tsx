import { StrictMode, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { I18nProvider } from "../i18n/I18nContext";
import type { PhotoLook } from "../services/photoQuality";
import type { PhotoRef } from "../services/scanStore";
import type { DetectedSpine, ShelfMatch } from "../services/shelfSearch";
import type { DetectedResult } from "./useScanBatch";
import { useShelfQueue } from "./useShelfQueue";

const mocks = vi.hoisted(() => {
  const quick = vi.fn();
  const thorough = vi.fn();
  return {
    quick,
    thorough,
    createSearcher: vi.fn<(signal?: AbortSignal, gates?: unknown) => unknown>(() => ({ learn: vi.fn(), quick, thorough })),
    readDevice: vi.fn(),
    readAi: vi.fn(),
    inspect: vi.fn<(photo: unknown) => Promise<PhotoLook>>(),
    logTiming: vi.fn(),
  };
});

vi.mock("../services/shelfDeviceReader", () => ({ readShelfOnDevice: mocks.readDevice }));
vi.mock("../services/photoQuality", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/photoQuality")>()),
  inspectPhoto: mocks.inspect,
}));
// Without IndexedDB the photos are not kept: the queue works as it did before the store.
vi.mock("../services/scanStore", () => ({
  storeAvailable: () => false,
  savePhoto: async () => false,
  updatePhoto: async () => {},
  listPhotos: async () => [],
  readPhotoFile: async () => null,
  deletePhotos: async () => {},
}));
vi.mock("../services/shelfAi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/shelfAi")>()),
  readShelfWithAi: mocks.readAi,
}));
vi.mock("../services/shelfSearch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/shelfSearch")>()),
  createShelfSearcher: mocks.createSearcher,
}));
vi.mock("../services/scanTimings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/scanTimings")>()),
  logScanTiming: mocks.logTiming,
}));

const none: ShelfMatch = { confidence: "none", candidates: [] };
const sure: ShelfMatch = { confidence: "sure", candidates: [{ isbn: "9782344059487", title: "Sure", french: true, score: 1 }] };
const never = () => new Promise<never>(() => {});
const file = (name: string) => new File(["x"], name, { type: "image/jpeg" });
const nameOf = (photo: unknown) => (photo as File).name;

/** A promise the test settles by hand. */
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider>{children}</I18nProvider>;

function setup() {
  const addDetected = vi.fn<(spine: DetectedSpine, kind: string, match: ShelfMatch | null, photo: PhotoRef) => DetectedResult>(() => "added");
  const onIdle = vi.fn();
  const hook = renderHook(() => useShelfQueue({ owner: null, addDetected, onIdle }), { wrapper });
  return { ...hook, addDetected, onIdle };
}

describe("useShelfQueue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.quick.mockResolvedValue(none);
    mocks.thorough.mockResolvedValue(none);
    mocks.readDevice.mockResolvedValue(undefined);
    mocks.readAi.mockResolvedValue(undefined);
    mocks.inspect.mockResolvedValue({ blurry: false });
  });

  it("reads the next photo while the searches of the first one go on", async () => {
    mocks.quick.mockImplementation(never);
    mocks.readDevice.mockImplementation(async (_photo, events) => {
      events.onSpines([{ id: "a" }]);
      events.onRead("a", [{ title: "ONE" }]);
    });
    const { result, onIdle } = setup();

    act(() => result.current.enqueue([file("one.jpg"), file("two.jpg")], { kind: "Book", useAi: false }));

    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(2));
    expect(result.current.photos.map((photo) => photo.over)).toEqual([false, false]);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it("does not read the next photo while the first one is being read", async () => {
    const first = deferred();
    mocks.readDevice.mockImplementationOnce(() => first.promise);
    const { result } = setup();

    act(() => result.current.enqueue([file("one.jpg"), file("two.jpg")], { kind: "Book", useAi: false }));

    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    expect(result.current.photos[1]).toMatchObject({ queued: true, reading: false });
    await act(async () => first.resolve());
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(2));
    expect(nameOf(mocks.readDevice.mock.calls[1][0])).toBe("two.jpg");
  });

  it("ends a queued photo at once when it is stopped, and still reads the one after it", async () => {
    const first = deferred();
    mocks.readDevice.mockImplementationOnce(() => first.promise);
    const { result } = setup();

    act(() => result.current.enqueue([file("one.jpg"), file("two.jpg"), file("three.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));

    act(() => result.current.stop(result.current.photos[1].id));
    await waitFor(() => expect(result.current.photos[1].over).toBe(true));
    expect(result.current.photos[1].state.phase).toBe("stopped");

    await act(async () => first.resolve());
    await waitFor(() => expect(result.current.photos[2].over).toBe(true));
    expect(mocks.readDevice.mock.calls.map(([photo]) => nameOf(photo))).toEqual(["one.jpg", "three.jpg"]);
  });

  it("keeps the other photos when one is stopped", async () => {
    mocks.quick.mockImplementation((spine: DetectedSpine) => (spine.title === "A" ? never() : Promise.resolve(sure)));
    mocks.readDevice.mockImplementation(async (photo, events) => {
      events.onSpines([{ id: "x" }]);
      events.onRead("x", [{ title: nameOf(photo) === "a.jpg" ? "A" : "B" }]);
    });
    const { result, addDetected, onIdle } = setup();

    act(() => result.current.enqueue([file("a.jpg"), file("b.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(2));

    act(() => result.current.stop(result.current.photos[0].id));
    await waitFor(() => expect(result.current.photos[1].over).toBe(true));
    expect(result.current.photos[0]).toMatchObject({ over: true });
    expect(result.current.photos[0].state.phase).toBe("stopped");
    expect(addDetected).toHaveBeenCalledWith({ title: "B" }, "Book", sure, { id: result.current.photos[1].id, lot: 1, n: 2 });
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("reads the next photo when one fails, and says so with the failed one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.readDevice.mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined);
    const { result, onIdle } = setup();

    act(() => result.current.enqueue([file("one.jpg"), file("two.jpg")], { kind: "Book", useAi: false }));

    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));
    expect(mocks.readDevice).toHaveBeenCalledTimes(2);
    expect(result.current.photos[0]).toMatchObject({ over: true, error: "The photo could not be analysed: boom" });
    expect(result.current.photos[1].notice).toBe("No book title could be read. Try a sharper, better lit photo, closer to the shelf.");
  });

  it("adds the spines of a photo with the kind picked when it was taken", async () => {
    mocks.readDevice.mockImplementation(async (photo, events) => {
      const titles = nameOf(photo) === "one.jpg" ? ["ONE", "TWO"] : ["THREE"];
      events.onSpines(titles.map((_, i) => ({ id: `s${i}` })));
      titles.forEach((title, i) => events.onRead(`s${i}`, [{ title }]));
    });
    mocks.quick.mockResolvedValue(sure);
    const { result, addDetected } = setup();

    act(() => result.current.enqueue([file("one.jpg")], { kind: "BD", useAi: false }));
    act(() => result.current.enqueue([file("two.jpg")], { kind: "Manga", useAi: false }));

    await waitFor(() => expect(addDetected).toHaveBeenCalledTimes(3));
    expect(addDetected.mock.calls.map(([spine, kind]) => [spine.title, kind])).toEqual(
      expect.arrayContaining([
        ["ONE", "BD"],
        ["TWO", "BD"],
        ["THREE", "Manga"],
      ])
    );
  });

  it("stops every photo when the page is left, and sets nothing afterwards", async () => {
    const read = deferred();
    mocks.readDevice.mockImplementation(() => read.promise);
    const { result, unmount, onIdle } = setup();

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    const signal = mocks.readDevice.mock.calls[0][1].signal as AbortSignal;

    unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => read.resolve());
    expect(onIdle).not.toHaveBeenCalled();
  });

  it("reads each photo once under StrictMode", async () => {
    const strict = ({ children }: { children: ReactNode }) => (
      <StrictMode>
        <I18nProvider>{children}</I18nProvider>
      </StrictMode>
    );
    const onIdle = vi.fn();
    const { result } = renderHook(() => useShelfQueue({ owner: null, addDetected: () => "added", onIdle }), { wrapper: strict });

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));

    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));
    expect(mocks.readDevice).toHaveBeenCalledTimes(1);
  });

  it("gives every photo the same catalogue limits", async () => {
    const { result, onIdle } = setup();

    act(() => result.current.enqueue([file("one.jpg"), file("two.jpg")], { kind: "Book", useAi: false }));

    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));
    const gates = mocks.createSearcher.mock.calls.map(([, shared]) => shared);
    expect(gates).toHaveLength(2);
    expect(gates[0]).toBeDefined();
    expect(gates[1]).toBe(gates[0]);
  });

  it("starts the numbering again from the first photo once the batch is over", async () => {
    const { result, onIdle } = setup();

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));
    act(() => result.current.enqueue([file("two.jpg")], { kind: "Book", useAi: false }));

    expect(result.current.photos).toHaveLength(1);
    expect(result.current.photos[0]).toMatchObject({ n: 1, over: false });
    expect(result.current.totalOf(1)).toBe(1);
  });

  /** Titles of spines: the ones in `known` are in the catalogue, the others are not found. */
  const readTitles = (titles: string[]) =>
    mocks.readDevice.mockImplementation(async (_photo, events) => {
      events.onSpines(titles.map((_, i) => ({ id: `s${i}` })));
      titles.forEach((title, i) => events.onRead(`s${i}`, [{ title }]));
    });
  /** Only the titles in `known` are found; the others are added as not found. */
  const catalogue = (known: string[]) => {
    mocks.quick.mockImplementation(async (spine: DetectedSpine) => (known.includes(spine.title ?? "") ? sure : none));
    return (addDetected: ReturnType<typeof setup>["addDetected"]) =>
      addDetected.mockImplementation((_spine, _kind, match) => (match?.confidence === "sure" ? "added" : "unmatched"));
  };

  it("advises a blurry photo when fewer than half of its spines are read", async () => {
    mocks.inspect.mockResolvedValue({ blurry: true });
    readTitles(["ONE", "TWO", "THREE", "FOUR"]);
    const { result, addDetected, onIdle } = setup();
    catalogue(["ONE"])(addDetected);

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));

    await waitFor(() => expect(result.current.photos[0].advice).toBe("blurry"));
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("gives no advice when most of the spines are read, even on a blurry photo", async () => {
    mocks.inspect.mockResolvedValue({ blurry: true });
    readTitles(["ONE", "TWO", "THREE", "FOUR"]);
    const { result, addDetected, onIdle } = setup();
    catalogue(["ONE", "TWO", "THREE"])(addDetected);

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));

    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));
    expect(result.current.photos[0].over).toBe(true);
    expect(result.current.photos[0].advice).toBeUndefined();
  });

  it("advises too many books on a photo of 45 spines or more that are mostly not read", async () => {
    readTitles(Array.from({ length: 50 }, (_, i) => `BOOK ${i}`));
    const { result, addDetected, onIdle } = setup();
    catalogue([])(addDetected);

    act(() => result.current.enqueue([file("shelf.jpg")], { kind: "Book", useAi: false }));

    await waitFor(() => expect(result.current.photos[0].advice).toBe("tooMany"));
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("logs one timing row per finished photo, with its reader and its counts", async () => {
    mocks.readDevice.mockImplementation(async (_photo, events) => {
      events.onEngine?.("models");
      events.onSpines([{ id: "a" }, { id: "b" }]);
      events.onRead("a", [{ title: "ONE" }]);
      events.onRead("b", [{ title: "TWO" }]);
    });
    mocks.quick.mockResolvedValue(sure);
    const { result, onIdle } = setup();

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));

    expect(mocks.logTiming).toHaveBeenCalledTimes(1);
    expect(mocks.logTiming.mock.calls[0][0]).toMatchObject({
      kind: "photo",
      outcome: "done",
      engine: "models",
      photos: 1,
      spines: 2,
      books: 2,
      details: { statuses: { found: 2 } },
    });
    expect(mocks.logTiming.mock.calls[0][0].total_ms).toBeGreaterThanOrEqual(0);
  });

  it("names Claude as the reader when Claude read the photo", async () => {
    mocks.readAi.mockImplementation(async (_photo, events) => {
      events.onSpines([{ id: "a" }]);
      events.onRead("a", [{ title: "ONE" }]);
    });
    const { result, onIdle } = setup();

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: true }));
    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));

    expect(mocks.logTiming.mock.calls[0][0]).toMatchObject({ engine: "ai" });
  });

  it("logs a photo stopped during its reading as stopped, and a failed one as failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.readDevice.mockImplementationOnce(async (_photo, events) => {
      events.onSpines([{ id: "a" }]);
      await never();
    });
    const { result } = setup();
    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    act(() => result.current.stop(result.current.photos[0].id));
    await waitFor(() => expect(mocks.logTiming).toHaveBeenCalledTimes(1));
    expect(mocks.logTiming.mock.calls[0][0]).toMatchObject({ outcome: "stopped" });

    mocks.readDevice.mockRejectedValueOnce(new Error("boom"));
    const failing = setup();
    act(() => failing.result.current.enqueue([file("two.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(failing.onIdle).toHaveBeenCalledTimes(1));
    expect(mocks.logTiming.mock.calls[1][0]).toMatchObject({ outcome: "failed" });
  });

  it("logs nothing for a photo stopped while it waits for its turn", async () => {
    const first = deferred();
    mocks.readDevice.mockImplementationOnce(() => first.promise);
    const { result } = setup();

    act(() => result.current.enqueue([file("one.jpg"), file("two.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    act(() => result.current.stop(result.current.photos[1].id));
    await waitFor(() => expect(result.current.photos[1].over).toBe(true));
    await act(async () => first.resolve());
    await waitFor(() => expect(result.current.photos[0].over).toBe(true));
    await act(async () => {});

    expect(mocks.logTiming).toHaveBeenCalledTimes(1);
    expect(mocks.logTiming.mock.calls[0][0]).toMatchObject({ outcome: "done" });
  });

  it("listens to the page visibility while a photo is scanned, notes a hidden page, and then stops listening", async () => {
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      const { result, onIdle } = setup();
      act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));
      await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));

      const handler = added.mock.calls.find(([type]) => type === "visibilitychange")?.[1];
      expect(handler).toBeDefined();
      expect(removed).toHaveBeenCalledWith("visibilitychange", handler);
      expect(mocks.logTiming.mock.calls[0][0].details).toMatchObject({ hidden: true });
    } finally {
      delete (document as { visibilityState?: string }).visibilityState;
      added.mockRestore();
      removed.mockRestore();
    }
  });

  it("gives no advice to a photo that was stopped", async () => {
    mocks.inspect.mockResolvedValue({ blurry: true });
    mocks.readDevice.mockImplementation(async (_photo, events) => {
      events.onSpines([{ id: "a" }, { id: "b" }]);
      events.onRead("a", [{ title: "ONE" }]);
      await never();
    });
    const { result } = setup();

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    act(() => result.current.stop(result.current.photos[0].id));

    await waitFor(() => expect(result.current.photos[0].over).toBe(true));
    await act(async () => {});
    expect(result.current.photos[0].advice).toBeUndefined();
  });
});
