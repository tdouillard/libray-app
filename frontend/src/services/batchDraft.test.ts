import type { ScannedBook } from "../hooks/useScanBatch";
import { DRAFT_KEY, DRAFT_MAX_AGE_MS, DRAFT_MAX_BOOKS, readDraft, toDraft, writeDraft } from "./batchDraft";

const NOW = Date.UTC(2026, 11, 27);
const book = (id: string, over: Partial<ScannedBook> = {}): ScannedBook => ({
  id,
  isbn: "9782344059487",
  kind: "BD",
  status: "found",
  owned: false,
  confirmed: false,
  title: `Title ${id}`,
  spineImage: "data:image/jpeg;base64,AA",
  ...over,
});
const many = (count: number, prefix: string) => Array.from({ length: count }, (_, i) => book(`${prefix}${i}`));

describe("batchDraft", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes the batch and reads it back for the same account", () => {
    writeDraft({ main: [book("a")], rescan: [book("b")] }, "u1", NOW);
    const read = readDraft("u1", NOW);
    expect(read?.main.map((b) => b.id)).toEqual(["a"]);
    expect(read?.rescan.map((b) => b.id)).toEqual(["b"]);
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null")).toMatchObject({ version: 1, userId: "u1", savedAt: NOW });
  });

  it("keeps the spine pictures when they fit", () => {
    writeDraft({ main: [book("a")], rescan: [] }, null, NOW);
    expect(readDraft(null, NOW)?.main[0].spineImage).toBe("data:image/jpeg;base64,AA");
  });

  it("keeps the books without their pictures when the storage is too small for them", () => {
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (value.includes("data:image")) throw new DOMException("quota", "QuotaExceededError");
      real.call(this, key, value);
    });
    writeDraft({ main: [book("a")], rescan: [] }, null, NOW);
    const kept = readDraft(null, NOW);
    expect(kept?.main[0].title).toBe("Title a");
    expect(kept?.main[0].spineImage).toBeUndefined();
  });

  it("cuts a runaway list, the main list first", () => {
    const kept = toDraft({ main: many(DRAFT_MAX_BOOKS - 5, "m"), rescan: many(100, "r") });
    expect(kept.main).toHaveLength(DRAFT_MAX_BOOKS - 5);
    expect(kept.rescan).toHaveLength(5);
    expect(kept.rescan[0].id).toBe("r0");
  });

  it("deletes the draft of an empty batch", () => {
    writeDraft({ main: [book("a")], rescan: [] }, null, NOW);
    writeDraft({ main: [], rescan: [] }, null, NOW);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("does not read the draft of another account, and deletes it", () => {
    writeDraft({ main: [book("a")], rescan: [] }, "u1", NOW);
    expect(readDraft("u2", NOW)).toBeNull();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("does not read a draft that is too old, and deletes it", () => {
    writeDraft({ main: [book("a")], rescan: [] }, null, NOW);
    expect(readDraft(null, NOW + DRAFT_MAX_AGE_MS)).not.toBeNull();
    expect(readDraft(null, NOW + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("ignores broken JSON, a draft of another version, or lists that are not books", () => {
    const cases = [
      "{oops",
      "null",
      JSON.stringify({ version: 2, userId: null, savedAt: NOW, main: [], rescan: [] }),
      JSON.stringify({ version: 1, userId: null, savedAt: NOW, main: [{ nope: true }], rescan: [] }),
      JSON.stringify({ version: 1, userId: null, savedAt: "today", main: [], rescan: [] }),
    ];
    for (const raw of cases) {
      localStorage.setItem(DRAFT_KEY, raw);
      expect(readDraft(null, NOW)).toBeNull();
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    }
  });

  it("takes over the batch an earlier version left on the device, once", () => {
    localStorage.setItem("libray.scanBatch", JSON.stringify({ main: [book("old")], rescan: [] }));
    expect(readDraft("u1", NOW)?.main[0].id).toBe("old");
    expect(localStorage.getItem("libray.scanBatch")).toBeNull();
    // It now belongs to that account.
    expect(readDraft("u1", NOW)?.main[0].id).toBe("old");
    expect(readDraft("u2", NOW)).toBeNull();
  });

  it("removes the old draft when the new one cannot be written, so that no stale batch comes back", () => {
    writeDraft({ main: [book("a")], rescan: [] }, null, NOW);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    expect(() => writeDraft({ main: [book("b")], rescan: [] }, null, NOW)).not.toThrow();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("never throws when the storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(() => writeDraft({ main: [book("a")], rescan: [] }, null, NOW)).not.toThrow();
    expect(readDraft(null, NOW)).toBeNull();
  });
});
