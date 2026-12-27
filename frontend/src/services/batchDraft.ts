import type { ScannedBook } from "../hooks/useScanBatch";

/* The batch of a scan, kept on this device: leaving the page or reloading it loses nothing. Storage errors never throw. */

export const DRAFT_KEY = "library.scanBatch";
const DRAFT_VERSION = 1;
/** Far above a real batch: only keeps a runaway list out of the storage. */
export const DRAFT_MAX_BOOKS = 2000;
export const DRAFT_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
/** The key of the first drafts, which had no owner and no version: such a batch is taken over once, by whoever is signed in. */
const LEGACY_KEY = "libray.scanBatch";

export interface BatchDraft {
  main: ScannedBook[];
  rescan: ScannedBook[];
}

interface StoredDraft extends BatchDraft {
  version: number;
  /** The account the batch belongs to. A draft of another account is not restored. */
  userId: string | null;
  /** When it was last written, in ms since the epoch. Older than DRAFT_MAX_AGE_MS: not restored. */
  savedAt: number;
}

/**
 * What is kept of a batch: the main list first, at most DRAFT_MAX_BOOKS books. The spine pictures are most of its size:
 * only the first `pictures` of them (main list first) are kept, the books all are.
 */
export function toDraft(batch: BatchDraft, pictures = 0): BatchDraft {
  const main = batch.main.slice(0, DRAFT_MAX_BOOKS);
  const rescan = batch.rescan.slice(0, DRAFT_MAX_BOOKS - main.length);
  let left = pictures;
  const plain = (list: ScannedBook[]) =>
    list.map((book) => {
      if (!book.spineImage) return book;
      if (left > 0) {
        left -= 1;
        return book;
      }
      return { ...book, spineImage: undefined };
    });
  return { main: plain(main), rescan: plain(rescan) };
}

/** The fields the page cannot work without. Anything else is kept as it was saved. */
function isBook(value: unknown): value is ScannedBook {
  if (typeof value !== "object" || value === null) return false;
  const book = value as Partial<Record<"id" | "isbn" | "kind" | "status", unknown>>;
  return typeof book.id === "string" && typeof book.isbn === "string" && typeof book.kind === "string" && typeof book.status === "string";
}

const isBookList = (value: unknown): value is ScannedBook[] => Array.isArray(value) && value.every(isBook);

/** The stored draft, or null when it is broken or not from this version. */
function parseDraft(raw: string): StoredDraft | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const draft = data as Partial<Record<keyof StoredDraft, unknown>>;
  if (draft.version !== DRAFT_VERSION || typeof draft.savedAt !== "number" || !Number.isFinite(draft.savedAt)) return null;
  if (!isBookList(draft.main) || !isBookList(draft.rescan)) return null;
  return {
    version: DRAFT_VERSION,
    userId: typeof draft.userId === "string" ? draft.userId : null,
    savedAt: draft.savedAt,
    main: draft.main,
    rescan: draft.rescan,
  };
}

/**
 * Saves the batch. An empty batch deletes the draft; a draft that cannot be written is removed, so that no stale one is restored.
 * The books are always kept. When the storage is too small for all the spine pictures, the most of them that fit are kept
 * (found by bisection, the main list first): only when not even one fits, none is kept.
 */
export function writeDraft(batch: BatchDraft, userId: string | null, now = Date.now()): void {
  try {
    if (batch.main.length + batch.rescan.length === 0) {
      localStorage.removeItem(DRAFT_KEY);
      return;
    }
    const saveWith = (pictures: number): boolean => {
      const stored: StoredDraft = { version: DRAFT_VERSION, userId, savedAt: now, ...toDraft(batch, pictures) };
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(stored));
        return true;
      } catch {
        /* quota exceeded: the draft already stored, if any, is left as it was */
        return false;
      }
    };

    const all = toDraft(batch, Infinity);
    const pictured = [...all.main, ...all.rescan].filter((book) => book.spineImage).length;
    if (saveWith(pictured)) return;

    // Fewer pictures fit more easily: the largest number that fits is searched. Each one that fits is saved over the
    // previous one, so the last saved is the largest that fits.
    let fits = -1;
    let low = 0;
    let high = pictured - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      if (saveWith(middle)) {
        fits = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    if (fits < 0 && !saveWith(0)) {
      // Not even the books fit: the old draft would be out of date, so it goes.
      localStorage.removeItem(DRAFT_KEY);
    }
  } catch {
    /* storage blocked: the batch is simply not kept */
  }
}

/** The batch an earlier version of the app left on this device, moved to the new key. */
function takeLegacyDraft(userId: string | null, now: number): BatchDraft | null {
  const raw = localStorage.getItem(LEGACY_KEY);
  if (raw === null) return null;
  localStorage.removeItem(LEGACY_KEY);
  const data = JSON.parse(raw) as Partial<BatchDraft> | null; // broken JSON throws: readDraft catches it
  if (!data || !isBookList(data.main) || !isBookList(data.rescan) || data.main.length + data.rescan.length === 0) return null;
  const draft = { main: data.main, rescan: data.rescan };
  writeDraft(draft, userId, now);
  return draft;
}

/** The batch of this account, or null. A broken, too old or other account's draft is not restored, and is deleted. */
export function readDraft(userId: string | null, now = Date.now()): BatchDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw === null) return takeLegacyDraft(userId, now);
    const draft = parseDraft(raw);
    if (draft && draft.userId === userId && now - draft.savedAt <= DRAFT_MAX_AGE_MS) {
      return { main: draft.main, rescan: draft.rescan };
    }
    localStorage.removeItem(DRAFT_KEY);
    return null;
  } catch {
    /* storage blocked: nothing to restore */
    return null;
  }
}
