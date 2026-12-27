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

  describe("the storage is too small for all the spine pictures", () => {
    const picture = (chars: number) => `data:image/jpeg;base64,${"A".repeat(chars)}`;
    const pictured = (list: ScannedBook[], chars: number) => list.map((b) => ({ ...b, spineImage: picture(chars) }));
    /** The storage takes at most this many characters: a write above it fails, as a full storage does. */
    const storageOf = (chars: number) => {
      const real = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
        if (value.length > chars) throw new DOMException("quota", "QuotaExceededError");
        real.call(this, key, value);
      });
    };
    const stored = (batch: { main: ScannedBook[]; rescan: ScannedBook[] }, pictures: number) =>
      JSON.stringify({ version: 1, userId: null, savedAt: NOW, ...toDraft(batch, pictures) }).length;

    it("keeps as many spine pictures as fit, the main list first, and every book", () => {
      const batch = { main: pictured(many(6, "m"), 2000), rescan: pictured(many(4, "r"), 2000) };
      const limit = 7000;
      storageOf(limit);
      writeDraft(batch, null, NOW);

      const kept = readDraft(null, NOW);
      const books = [...(kept?.main ?? []), ...(kept?.rescan ?? [])];
      expect(books.map((b) => b.id)).toEqual([...batch.main, ...batch.rescan].map((b) => b.id));
      const count = books.filter((b) => b.spineImage).length;
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThan(books.length);
      // The pictures are those of the first books: the main list before the rescan list.
      expect(books.slice(0, count).every((b) => b.spineImage)).toBe(true);
      expect(books.slice(count).some((b) => b.spineImage)).toBe(false);
      // One picture more would not fit.
      expect(stored(batch, count + 1)).toBeGreaterThan(limit);
      expect(localStorage.getItem(DRAFT_KEY)?.length).toBeLessThanOrEqual(limit);
    });

    it("drops the pictures only when not even one of them fits, and keeps the books", () => {
      const batch = { main: pictured(many(3, "m"), 20000), rescan: [] };
      storageOf(5000);
      writeDraft(batch, null, NOW);
      const kept = readDraft(null, NOW);
      expect(kept?.main.map((b) => b.id)).toEqual(["m0", "m1", "m2"]);
      expect(kept?.main.some((b) => b.spineImage)).toBe(false);
    });

    it("keeps the pictures of a big batch, when the storage takes most of them", () => {
      const batch = { main: pictured(many(1200, "m"), 5000), rescan: [] };
      storageOf(5 * 1024 * 1024);
      writeDraft(batch, null, NOW);
      const kept = readDraft(null, NOW);
      expect(kept?.main).toHaveLength(1200);
      const count = kept?.main.filter((b) => b.spineImage).length ?? 0;
      expect(count).toBeGreaterThan(900);
      expect(count).toBeLessThan(1200);
    });

    it("keeps all the pictures of a batch that fits", () => {
      const batch = { main: pictured(many(20, "m"), 3000), rescan: [] };
      writeDraft(batch, null, NOW);
      expect(readDraft(null, NOW)?.main.every((b) => b.spineImage)).toBe(true);
    });
  });

  it("keeps the first pictures of the batch when asked for a number of them, the books all", () => {
    const batch = { main: [book("a"), book("b")], rescan: [book("c")] };
    const kept = toDraft(batch, 2);
    expect(kept.main.map((b) => b.spineImage !== undefined)).toEqual([true, true]);
    expect(kept.rescan[0].spineImage).toBeUndefined();
    expect(kept.rescan).toHaveLength(1);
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
