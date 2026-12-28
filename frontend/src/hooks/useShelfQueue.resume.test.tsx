import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { I18nProvider } from "../i18n/I18nContext";
import type { BookKind } from "../types";
import type { PhotoLook } from "../services/photoQuality";
import type { PhotoRef, ScanPhoto } from "../services/scanStore";
import type { DetectedSpine, ShelfMatch } from "../services/shelfSearch";
import type { DetectedResult } from "./useScanBatch";
import { useShelfQueue } from "./useShelfQueue";

const mocks = vi.hoisted(() => {
  /** The store, in memory: what IndexedDB keeps across a reload. A new mount of the page reads it back. */
  const photos = new Map<string, { photo: ScanPhoto; file: File | null }>();
  /** What was written to the store, in order: thumbs, the books, and the statuses. */
  const log: string[] = [];
  const quick = vi.fn();
  const thorough = vi.fn();
  return {
    photos,
    log,
    refuse: false,
    quick,
    thorough,
    createSearcher: vi.fn<(signal?: AbortSignal, gates?: unknown) => unknown>(() => ({ learn: vi.fn(), quick, thorough })),
    readDevice: vi.fn(),
    readAi: vi.fn(),
    inspect: vi.fn<(photo: unknown) => Promise<PhotoLook>>(),
    logTiming: vi.fn(),
    savePhoto: vi.fn(async (_owner: string | null, photo: ScanPhoto, file: File) => {
      if (mocks.refuse) return false;
      photos.set(photo.id, { photo: { ...photo }, file });
      return true;
    }),
    updatePhoto: vi.fn(async (id: string, change: Partial<Pick<ScanPhoto, "status" | "thumb">>) => {
      if (change.thumb) log.push("thumb");
      if (change.status) log.push(change.status);
      const kept = photos.get(id);
      if (kept) kept.photo = { ...kept.photo, ...change };
    }),
    listPhotos: vi.fn(async () =>
      [...photos.values()].map(({ photo }) => ({ ...photo })).sort((a, b) => a.lot - b.lot || a.n - b.n)
    ),
    readPhotoFile: vi.fn(async (id: string) => photos.get(id)?.file ?? null),
    deletePhotos: vi.fn(async (ids: string[]) => {
      for (const id of ids) photos.delete(id);
    }),
  };
});

vi.mock("../services/shelfDeviceReader", () => ({ readShelfOnDevice: mocks.readDevice }));
vi.mock("../services/photoQuality", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/photoQuality")>()),
  inspectPhoto: mocks.inspect,
}));
vi.mock("../services/scanStore", () => ({
  storeAvailable: () => true,
  savePhoto: mocks.savePhoto,
  updatePhoto: mocks.updatePhoto,
  listPhotos: mocks.listPhotos,
  readPhotoFile: mocks.readPhotoFile,
  deletePhotos: mocks.deletePhotos,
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

/** A photo that an earlier visit of the page kept in the store. */
function seed(
  id: string,
  lot: number,
  n: number,
  status: ScanPhoto["status"],
  kind: BookKind = "Book",
  name = `${id}.jpg`,
  picture: File | null = file(name)
) {
  mocks.photos.set(id, { photo: { id, lot, n, name, kind, status, addedAt: 0 }, file: picture });
}

const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider>{children}</I18nProvider>;

function setup({ usedPhotos = () => [] }: { usedPhotos?: () => PhotoRef[] } = {}) {
  const addDetected = vi.fn<(spine: DetectedSpine, kind: string, match: ShelfMatch | null, photo: PhotoRef) => DetectedResult>(() => "added");
  const onIdle = vi.fn();
  const beforeDone = vi.fn(() => {
    mocks.log.push("books");
  });
  const hook = renderHook(() => useShelfQueue({ owner: "me", addDetected, onIdle, beforeDone, usedPhotos }), { wrapper });
  return { ...hook, addDetected, onIdle, beforeDone };
}

describe("useShelfQueue, kept photos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.photos.clear();
    mocks.log.length = 0;
    mocks.refuse = false;
    mocks.quick.mockResolvedValue(none);
    mocks.thorough.mockResolvedValue(none);
    mocks.readDevice.mockResolvedValue(undefined);
    mocks.readAi.mockResolvedValue(undefined);
    mocks.inspect.mockResolvedValue({ blurry: false });
  });

  it("keeps a photo as pending while it is read, then done, with its thumb, and writes the books before the done", async () => {
    mocks.inspect.mockResolvedValue({ blurry: false, thumb: "data:image/jpeg;base64,thumb" });
    const read = deferred();
    mocks.readDevice.mockImplementationOnce(() => read.promise);
    const { result, onIdle, beforeDone } = setup();

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    const id = result.current.kept[0].id;
    expect(mocks.photos.get(id)?.photo).toMatchObject({ status: "pending", lot: 1, n: 1 });
    expect(result.current.kept[0]).toMatchObject({ id, lot: 1, n: 1, status: "pending" });

    await act(async () => read.resolve());
    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));
    expect(mocks.photos.get(id)?.photo.status).toBe("done");
    expect(mocks.photos.get(id)?.photo.thumb).toBe("data:image/jpeg;base64,thumb");
    expect(result.current.kept[0]).toMatchObject({ status: "done", thumb: "data:image/jpeg;base64,thumb" });
    expect(beforeDone).toHaveBeenCalledTimes(1);
    expect(mocks.log).toEqual(["thumb", "books", "done"]);
  });

  it("leaves the photos pending when the page is left, and writes nothing", async () => {
    const read = deferred();
    mocks.readDevice.mockImplementationOnce(() => read.promise);
    const { result, unmount, onIdle, beforeDone } = setup();

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    const id = result.current.kept[0].id;

    unmount();
    await act(async () => read.resolve());
    expect(mocks.photos.get(id)?.photo.status).toBe("pending");
    expect(mocks.log).toEqual([]);
    expect(beforeDone).not.toHaveBeenCalled();
    expect(onIdle).not.toHaveBeenCalled();
  });

  it("lists the stored photos on mount, and starts none of them", async () => {
    seed("p1", 2, 3, "stopped", "BD");
    seed("p2", 2, 4, "pending", "Manga");
    const { result } = setup();

    await waitFor(() => expect(result.current.kept).toHaveLength(2));
    expect(result.current.kept.map((photo) => [photo.id, photo.lot, photo.n, photo.kind, photo.status])).toEqual([
      ["p1", 2, 3, "BD", "stopped"],
      ["p2", 2, 4, "Manga", "pending"],
    ]);
    expect(result.current.photos).toEqual([]);
    expect(result.current.busy).toBe(false);
    expect(mocks.readDevice).not.toHaveBeenCalled();
  });

  it("resumes the photos with their lot, number and kind, and marks them done once read", async () => {
    seed("p1", 2, 3, "stopped", "BD", "one.jpg");
    seed("p2", 2, 4, "pending", "Manga", "two.jpg");
    mocks.readDevice.mockImplementation(async (photo, events) => {
      events.onSpines([{ id: "x" }]);
      events.onRead("x", [{ title: nameOf(photo) }]);
    });
    const { result, addDetected, onIdle } = setup();
    await waitFor(() => expect(result.current.kept).toHaveLength(2));

    act(() => result.current.resume(["p1", "p2"], { useAi: false }));
    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));

    expect(addDetected.mock.calls.map(([spine, kind, , photo]) => ({ title: spine.title, kind, ...photo }))).toEqual(
      expect.arrayContaining([
        { title: "one.jpg", kind: "BD", id: "p1", lot: 2, n: 3 },
        { title: "two.jpg", kind: "Manga", id: "p2", lot: 2, n: 4 },
      ])
    );
    expect(result.current.photos.map((photo) => [photo.id, photo.lot, photo.n])).toEqual([
      ["p1", 2, 3],
      ["p2", 2, 4],
    ]);
    expect(mocks.photos.get("p1")?.photo.status).toBe("done");
    expect(mocks.photos.get("p2")?.photo.status).toBe("done");
    expect(onIdle.mock.calls[0][1]).toBe(2);
  });

  it("reads the files one at a time, each when its turn comes", async () => {
    seed("p1", 1, 1, "pending", "Book", "one.jpg");
    seed("p2", 1, 2, "pending", "Book", "two.jpg");
    seed("p3", 1, 3, "pending", "Book", "three.jpg");
    const first = deferred();
    const second = deferred();
    mocks.readDevice.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    const { result, onIdle } = setup();
    await waitFor(() => expect(result.current.kept).toHaveLength(3));
    const loaded = () => mocks.readPhotoFile.mock.calls.map(([id]) => id);

    act(() => result.current.resume(["p1", "p2", "p3"], { useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    expect(loaded()).toEqual(["p1"]);

    await act(async () => first.resolve());
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(2));
    expect(loaded()).toEqual(["p1", "p2"]);

    await act(async () => second.resolve());
    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));
    expect(loaded()).toEqual(["p1", "p2", "p3"]);
  });

  it("ends a stored photo whose file is gone as failed, with the message for a missing photo", async () => {
    seed("p1", 1, 1, "pending", "Book", "one.jpg", null);
    const { result, onIdle, beforeDone } = setup();
    await waitFor(() => expect(result.current.kept).toHaveLength(1));

    act(() => result.current.resume(["p1"], { useAi: false }));
    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));

    expect(mocks.readDevice).not.toHaveBeenCalled();
    expect(result.current.photos[0]).toMatchObject({ over: true, error: "This photo is no longer on this device." });
    expect(mocks.photos.get("p1")?.photo.status).toBe("failed");
    expect(beforeDone).toHaveBeenCalledTimes(1);
    // The resume itself wrote the pending status first.
    expect(mocks.log).toEqual(["pending", "books", "failed"]);
  });

  it("records a user stop as stopped, after the books are written", async () => {
    mocks.readDevice.mockImplementationOnce(() => never());
    const { result, beforeDone } = setup();

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    const id = result.current.kept[0].id;

    act(() => result.current.stop(id));
    await waitFor(() => expect(mocks.photos.get(id)?.photo.status).toBe("stopped"));
    expect(result.current.kept[0].status).toBe("stopped");
    expect(beforeDone).toHaveBeenCalledTimes(1);
    expect(mocks.log).toEqual(["books", "stopped"]);
  });

  it("starts a new lot after the stored lots and the lots of the books, even when the list is still loading", async () => {
    seed("p1", 3, 1, "done");
    seed("p2", 3, 2, "done");
    const { result, onIdle } = setup({ usedPhotos: () => [{ id: "gone", lot: 5, n: 1 }] });

    // Picked before the list of the store has answered: the numbering waits for it.
    act(() => result.current.enqueue([file("one.jpg"), file("two.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));

    expect(result.current.kept.filter((photo) => photo.lot === 6).map((photo) => photo.n)).toEqual([1, 2]);
    expect(result.current.totalOf(6)).toBe(2);
    expect(result.current.totalOf(3)).toBe(2);
  });

  it("does not give the number of a removed photo to another one while its books still show it", async () => {
    const first = deferred();
    mocks.readDevice.mockImplementationOnce(() => first.promise);
    let books: PhotoRef[] = [];
    const { result } = setup({ usedPhotos: () => books });
    await act(async () => {});
    act(() => result.current.enqueue([file("one.jpg"), file("two.jpg")], { kind: "Book", useAi: false }));
    const second = result.current.kept[1];
    books = [{ id: second.id, lot: 1, n: 2 }];
    act(() => result.current.stop(second.id));
    await waitFor(() => expect(result.current.photos[1].over).toBe(true));
    act(() => result.current.forget([second.id]));

    act(() => result.current.enqueue([file("three.jpg")], { kind: "Book", useAi: false }));
    expect(result.current.kept.map((photo) => [photo.lot, photo.n])).toEqual([[1, 1], [1, 3]]);
    await act(async () => first.resolve());
  });

  it("numbers the first lot from 1, a photo picked while busy joins its lot, and the next batch starts a new one", async () => {
    const first = deferred();
    mocks.readDevice.mockImplementationOnce(() => first.promise);
    const { result, onIdle } = setup();
    await act(async () => {});

    act(() => result.current.enqueue([file("one.jpg")], { kind: "Book", useAi: false }));
    await act(async () => {});
    expect(mocks.readDevice).toHaveBeenCalledTimes(1);
    act(() => result.current.enqueue([file("two.jpg")], { kind: "Book", useAi: false }));
    expect(result.current.kept.map((photo) => [photo.lot, photo.n])).toEqual([
      [1, 1],
      [1, 2],
    ]);
    expect(result.current.totalOf(1)).toBe(2);

    await act(async () => first.resolve());
    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));
    act(() => result.current.enqueue([file("three.jpg")], { kind: "Book", useAi: false }));
    expect(result.current.kept.find((photo) => photo.name === "three.jpg")).toMatchObject({ lot: 2, n: 1 });
    await act(async () => {});
  });

  it("keeps a photo the store refuses in memory: notKept is set, and loadFile still answers", async () => {
    mocks.refuse = true;
    const picked = file("one.jpg");
    const { result, onIdle } = setup();
    await act(async () => {});

    act(() => result.current.enqueue([picked], { kind: "Book", useAi: false }));
    await waitFor(() => expect(result.current.notKept).toBe(true));
    await waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));

    expect(mocks.photos.size).toBe(0);
    const id = result.current.kept[0].id;
    await expect(result.current.loadFile(id)).resolves.toBe(picked);
  });

  it("loads the file of a stored photo from the store, and nothing for an unknown id", async () => {
    seed("p1", 1, 1, "done", "Book", "one.jpg");
    const { result } = setup();
    await waitFor(() => expect(result.current.kept).toHaveLength(1));

    expect((await result.current.loadFile("p1"))?.name).toBe("one.jpg");
    await expect(result.current.loadFile("nope")).resolves.toBeNull();
  });

  it("resume ignores the unknown photos and the ones already being scanned", async () => {
    seed("p1", 1, 1, "pending");
    const running = deferred();
    mocks.readDevice.mockImplementationOnce(() => running.promise);
    const { result } = setup();
    await waitFor(() => expect(result.current.kept).toHaveLength(1));

    act(() => result.current.resume(["p1", "p1", "nope"], { useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    act(() => result.current.resume(["p1"], { useAi: false }));

    expect(result.current.photos).toHaveLength(1);
    expect(mocks.listPhotos).toHaveBeenCalledTimes(1);
    expect(mocks.readPhotoFile).toHaveBeenCalledTimes(1);
  });

  it("forgets the photos not being scanned, from the list, the panels and the store", async () => {
    seed("p1", 1, 1, "done");
    seed("p2", 1, 2, "pending");
    const running = deferred();
    mocks.readDevice.mockImplementationOnce(() => running.promise);
    const { result } = setup();
    await waitFor(() => expect(result.current.kept).toHaveLength(2));

    act(() => result.current.enqueue([file("three.jpg")], { kind: "Book", useAi: false }));
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    const scanning = result.current.kept.find((photo) => photo.name === "three.jpg")!.id;

    act(() => result.current.forget([scanning, "p1"]));

    expect(result.current.kept.map((photo) => photo.id).sort()).toEqual([scanning, "p2"].sort());
    expect(result.current.photos.map((photo) => photo.id)).toEqual([scanning]);
    expect(mocks.deletePhotos).toHaveBeenCalledWith(["p1"]);
    expect(mocks.photos.has("p1")).toBe(false);
    expect(mocks.photos.has(scanning)).toBe(true);
  });
});
