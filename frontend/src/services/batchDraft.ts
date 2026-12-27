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

/** What is kept of a batch: the main list first, at most DRAFT_MAX_BOOKS books. Spine pictures are most of its size. */
export function toDraft(batch: BatchDraft, withPictures = false): BatchDraft {
  const main = batch.main.slice(0, DRAFT_MAX_BOOKS);
  const rescan = batch.rescan.slice(0, DRAFT_MAX_BOOKS - main.length);
  const plain = (list: ScannedBook[]) => (withPictures ? list : list.map((book) => ({ ...book, spineImage: undefined })));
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

/** Saves the batch. An empty batch deletes the draft; a draft that cannot be written is removed, so that no stale one is restored. */
export function writeDraft(batch: BatchDraft, userId: string | null, now = Date.now()): void {
  try {
    if (batch.main.length + batch.rescan.length === 0) {
      localStorage.removeItem(DRAFT_KEY);
      return;
    }
    // With the spine pictures when they fit, else without them.
    for (const withPictures of [true, false]) {
      const stored: StoredDraft = { version: DRAFT_VERSION, userId, savedAt: now, ...toDraft(batch, withPictures) };
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(stored));
        return;
      } catch {
        /* quota exceeded */
      }
    }
    // The old draft would be out of date, so it goes.
    localStorage.removeItem(DRAFT_KEY);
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
