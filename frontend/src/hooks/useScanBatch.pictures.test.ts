import { createElement, StrictMode, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { DRAFT_KEY } from "../services/batchDraft";
import type { PhotoRef } from "../services/scanStore";
import type { DetectedSpine, ShelfMatch } from "../services/shelfMatchTypes";
import { useScanBatch, type ScannedBook } from "./useScanBatch";

const lookupMock = vi.fn();
vi.mock("../services/bookLookup", () => ({ lookupBookReport: (isbn: string) => lookupMock(isbn) }));
vi.mock("../services/scanTimings", () => ({ logScanTiming: vi.fn() }));
vi.mock("../services/scanLogs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/scanLogs")>()),
  logScanFailure: vi.fn(),
}));

/** The store, in memory: the pictures by entry id, and what was asked of it. */
const store = vi.hoisted(() => ({
  spines: new Map<string, string>(),
  /** The pictures the store refuses to keep. */
  refuse: new Set<string>(),
  /** The ids of each save asked for. */
  saves: [] as string[][],
  reads: 0,
  /** When set, the saves wait: they run when released. */
  hold: false,
  held: [] as Array<() => void>,
}));
vi.mock("../services/scanStore", () => ({
  storeAvailable: () => true,
  saveSpines: (_owner: string | null, spines: Array<{ id: string; image: string }>) =>
    new Promise<string[]>((resolve) => {
      const run = () => {
        store.saves.push(spines.map((s) => s.id));
        const kept = spines.filter((s) => !store.refuse.has(s.image));
        for (const s of kept) store.spines.set(s.id, s.image);
        resolve(kept.map((s) => s.id));
      };
      if (store.hold) store.held.push(run);
      else run();
    }),
  readSpines: async () => {
    store.reads += 1;
    return new Map(store.spines);
  },
  deleteSpines: async (ids: string[]) => {
    for (const id of ids) store.spines.delete(id);
  },
}));

const ISBN_A = "9782344059487";
const ISBN_B = "9780306406157";
const ISBN_C = "9780132350884";
const PHOTO: PhotoRef = { id: "photo-1", lot: 1, n: 1 };
const OTHER_PHOTO: PhotoRef = { id: "photo-2", lot: 1, n: 2 };
const strict = ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children);

/** A spine read from a shelf photo, with no match: it waits for the user. */
const spine = (title: string, image: string): DetectedSpine => ({ title, reliable: true, image });

/** A shelf entry as the page keeps it, with no ISBN lookup to make. */
const shelfBook = (id: string, title: string, over: Partial<ScannedBook> = {}): ScannedBook => ({
  id,
  isbn: "",
  kind: "BD",
  status: "notFound",
  owned: false,
  confirmed: false,
  title,
  detected: title,
  source: "shelf",
  photo: PHOTO,
  ...over,
});

/** A draft as the page writes it; the fields a test needs to change are passed in. */
const draftOf = (over: Record<string, unknown>) =>
  JSON.stringify({ version: 1, userId: "u1", savedAt: Date.now(), main: [], rescan: [], ...over });

/** Lets the answers of the store and of the lookups come in. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const savedDraft = () => JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null");

describe("useScanBatch: the pictures in the store", () => {
  beforeEach(() => {
    localStorage.clear();
    store.spines.clear();
    store.refuse.clear();
    store.saves.length = 0;
    store.reads = 0;
    store.hold = false;
    store.held.length = 0;
    lookupMock.mockReset();
    lookupMock.mockResolvedValue({ result: { title: "Goetz", author: "Fane" }, trace: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the pictures in memory, and leaves them out of the draft once the store has them", async () => {
    store.refuse.add("img-refused");
    const { result } = renderHook(() => useScanBatch([], "u1"));
    act(() => {
      result.current.addDetected(spine("Goetz", "img-kept"), "BD", null, PHOTO);
      result.current.addDetected(spine("Fane", "img-refused"), "BD", null, PHOTO);
    });
    await settle();
    act(() => result.current.flush());

    expect(result.current.rescan.map((b) => b.spineImage)).toEqual(["img-refused", "img-kept"]);
    expect(savedDraft().rescan.map((b: ScannedBook) => [b.title, b.spineImage])).toEqual([
      ["Fane", "img-refused"],
      ["Goetz", undefined],
    ]);
  });

  it("sends each picture once, and does not send a refused one again on each change", async () => {
    store.refuse.add("img-refused");
    const { result } = renderHook(() => useScanBatch([], "u1"));
    act(() => {
      result.current.addDetected(spine("Goetz", "img-kept"), "BD", null, PHOTO);
      result.current.addDetected(spine("Fane", "img-refused"), "BD", null, PHOTO);
    });
    await settle();
    // Each change of the batch is a commit: none of them sends the pictures again.
    act(() => {
      result.current.setAllKinds("Book");
      result.current.setAllKinds("BD");
      result.current.setAllKinds("Book");
    });
    await settle();

    const keptId = result.current.rescan.find((b) => b.title === "Goetz")!.id;
    const refusedId = result.current.rescan.find((b) => b.title === "Fane")!.id;
    expect(store.saves.flat().filter((id) => id === keptId)).toHaveLength(1);
    expect(store.saves.flat().filter((id) => id === refusedId)).toHaveLength(1);
  });

  it("writes the draft light once the store has answered, even when nothing else changed", async () => {
    const { result } = renderHook(() => useScanBatch([], "u1"));
    act(() => {
      result.current.addDetected(spine("Goetz", "img-A"), "BD", null, PHOTO);
    });
    // The draft is written before the store answers: the picture is still in it.
    act(() => result.current.flush());
    expect(savedDraft().rescan[0].spineImage).toBe("img-A");

    await settle();
    act(() => result.current.flush());
    expect(savedDraft().rescan[0].spineImage).toBeUndefined();
  });

  it("brings the pictures back after a reload, without writing the draft", async () => {
    const first = renderHook(() => useScanBatch([], "u1"));
    act(() => {
      first.result.current.addDetected(spine("Goetz", "img-A"), "BD", null, PHOTO);
    });
    await settle();
    act(() => first.result.current.flush());
    first.unmount();
    expect(savedDraft().rescan[0].spineImage).toBeUndefined();

    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const sends = store.saves.length;
    const second = renderHook(() => useScanBatch([], "u1"));
    expect(second.result.current.rescan[0].spineImage).toBeUndefined();
    await settle();
    expect(second.result.current.rescan[0]).toMatchObject({ spineImage: "img-A", photo: PHOTO });
    expect(store.saves.length).toBe(sends);
    expect(setItem).not.toHaveBeenCalled();
    second.unmount();
  });

  it("restores the pictures the store kept for a draft, and writes nothing for it", async () => {
    store.spines.set("old-1", "img-old");
    localStorage.setItem(DRAFT_KEY, draftOf({ rescan: [shelfBook("old-1", "Goetz", { status: "found", isbn: ISBN_A })] }));
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { result } = renderHook(() => useScanBatch([], "u1"));
    await settle();
    expect(result.current.rescan[0].spineImage).toBe("img-old");
    expect(setItem).not.toHaveBeenCalled();
  });

  it("migrates the pictures of an old draft to the store, and leaves them out of the draft", async () => {
    localStorage.setItem(DRAFT_KEY, draftOf({ rescan: [shelfBook("old-2", "Goetz", { spineImage: "img-old" })] }));
    const { result } = renderHook(() => useScanBatch([], "u1"));
    expect(result.current.rescan[0].spineImage).toBe("img-old");
    await settle();

    expect(store.spines.get("old-2")).toBe("img-old");
    act(() => result.current.flush());
    expect(savedDraft().rescan[0].spineImage).toBeUndefined();
  });

  it("reads the store once, even under StrictMode", async () => {
    renderHook(() => useScanBatch([], "u1"), { wrapper: strict });
    await settle();
    expect(store.reads).toBe(1);
  });

  it("removes a picture with its entry, and saves it again when the removal is undone", async () => {
    const { result } = renderHook(() => useScanBatch([], "u1"));
    act(() => {
      result.current.addDetected(spine("Goetz", "img-A"), "BD", null, PHOTO);
    });
    await settle();
    const id = result.current.rescan[0].id;

    let undo = () => {};
    act(() => {
      undo = result.current.remove(id);
    });
    act(() => result.current.flush());
    expect(store.spines.has(id)).toBe(false);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();

    act(() => undo());
    await settle();
    expect(store.spines.get(id)).toBe("img-A");
    act(() => result.current.flush());
    expect(savedDraft().rescan[0].spineImage).toBeUndefined();
    expect(result.current.rescan[0].spineImage).toBe("img-A");
  });

  it("does not leave the picture of an entry that left while it was being saved", async () => {
    store.hold = true;
    const { result } = renderHook(() => useScanBatch([], "u1"));
    act(() => {
      result.current.addDetected(spine("Goetz", "img-A"), "BD", null, PHOTO);
    });
    const id = result.current.rescan[0].id;
    act(() => {
      result.current.remove(id);
    });
    store.hold = false;
    act(() => store.held.splice(0).forEach((run) => run()));
    await settle();
    expect(store.spines.has(id)).toBe(false);
  });

  it("deletes every picture on clearAll", async () => {
    const { result } = renderHook(() => useScanBatch([], "u1"));
    act(() => {
      result.current.addDetected(spine("Goetz", "img-A"), "BD", null, PHOTO);
      result.current.addDetected(spine("Fane", "img-B"), "BD", null, PHOTO);
    });
    await settle();
    expect(store.spines.size).toBe(2);
    act(() => result.current.clearAll());
    await settle();
    expect(store.spines.size).toBe(0);
  });

  it("deletes the picture of a restored entry removed before the store answers, and keeps the others", async () => {
    store.spines.set("x", "img-x");
    store.spines.set("other-tab", "img-other");
    localStorage.setItem(DRAFT_KEY, draftOf({ rescan: [shelfBook("x", "Goetz", { status: "found", isbn: ISBN_A })] }));
    const { result } = renderHook(() => useScanBatch([], "u1"));
    act(() => {
      result.current.remove("x");
    });
    await settle();
    expect(store.spines.has("x")).toBe(false);
    expect(store.spines.get("other-tab")).toBe("img-other");
  });

  it("keeps the photo on each entry addDetected creates, and through a change of book", async () => {
    const sure: ShelfMatch = { confidence: "sure", candidates: [{ isbn: ISBN_B, title: "Goetz", french: true, score: 1 }] };
    const likely: ShelfMatch = { confidence: "likely", candidates: [{ isbn: ISBN_C, title: "Clean", french: true, score: 1 }] };
    const unsure: ShelfMatch = { confidence: "unsure", candidates: [{ isbn: ISBN_A, title: "Fane", french: true, score: 1 }] };
    const { result } = renderHook(() => useScanBatch([], "u1"));
    act(() => {
      expect(result.current.addDetected(spine("Goetz", "img-1"), "BD", sure, OTHER_PHOTO)).toBe("added");
      expect(result.current.addDetected(spine("Clean", "img-2"), "BD", likely, OTHER_PHOTO)).toBe("likely");
      expect(result.current.addDetected(spine("Fane", "img-3"), "BD", unsure, OTHER_PHOTO)).toBe("choose");
      expect(result.current.addDetected(spine("Strike", "img-4"), "BD", null, PHOTO)).toBe("unmatched");
    });
    const all = [...result.current.main, ...result.current.rescan];
    expect(all.map((b) => [b.detected, b.photo])).toEqual([
      ["Fane", OTHER_PHOTO],
      ["Clean", OTHER_PHOTO],
      ["Goetz", OTHER_PHOTO],
      ["Strike", PHOTO],
    ]);

    const strike = all.find((b) => b.detected === "Strike")!;
    act(() => {
      result.current.replaceBook(strike.id, ISBN_A);
    });
    await settle();
    // A bare ISBN given to a rescan entry validates it: it moves to the top of the review list, the photo kept.
    expect(result.current.rescan.find((b) => b.id === strike.id)).toBeUndefined();
    expect(result.current.main[0]).toMatchObject({ id: strike.id, isbn: ISBN_A, photo: PHOTO, confirmed: true });
  });

  it("drops the unread entries of a photo, before it is read again", async () => {
    const { result } = renderHook(() => useScanBatch([], "u1"));
    act(() => {
      result.current.addDetected(spine("Goetz", "img-1"), "BD", null, PHOTO);
      result.current.addDetected(spine("", "img-2"), "BD", null, PHOTO);
      result.current.addDetected(spine("Fane", "img-3"), "BD", null, OTHER_PHOTO);
    });
    await settle();
    expect(result.current.rescan.map((b) => b.detected)).toEqual(["Fane", "", "Goetz"]);

    act(() => result.current.dropUnread(PHOTO.id));
    expect(result.current.rescan.map((b) => b.detected)).toEqual(["Fane", "Goetz"]);

    // The picture of the dropped entry leaves the store with it.
    act(() => result.current.flush());
    expect([...store.spines.values()].sort()).toEqual(["img-1", "img-3"]);
  });
});
