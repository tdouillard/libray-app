import { useCallback, useEffect, useReducer, useRef } from "react";
import { lookupBookReport } from "../services/bookLookup";
import type { ProviderTrace } from "../services/bookLookup";
import { failureReason, logScanFailure, type ScanFailureReason } from "../services/scanLogs";
import { normalizeIsbn } from "../services/isbn";
import { findCandidates, looksLikeTitle, spineLabel, type Candidate, type DetectedSpine, type ShelfMatch } from "../services/shelfSearch";
import type { Book, BookKind } from "../types";

const STORAGE_KEY = "libray.scanBatch";
const MAX_LOOKUPS_IN_FLIGHT = 3;

/** "choose": a shelf photo entry with several possible books, waiting for the user to pick one. */
export type ScanStatus = "loading" | "found" | "notFound" | "choose";

export interface ScannedBook {
  id: string;
  isbn: string;
  kind: BookKind;
  status: ScanStatus;
  /** Already in the user's library: shown, but never saved again. */
  owned: boolean;
  confirmed: boolean;
  title?: string;
  author?: string;
  writer?: string;
  artist?: string;
  volume?: string;
  /** Series of the volume, from the shelf photo's catalogue match: shown before its title, never saved to the library. */
  series?: string;
  publisher?: string;
  editorCollection?: string;
  originalTitle?: string;
  description?: string;
  year?: number;
  cover?: string;
  tags?: string[];
  /** Why the lookup failed (only when status is "notFound"). */
  reason?: ScanFailureReason;
  /** What each catalogue answered, kept for the admin diagnostics. */
  trace?: ProviderTrace[];
  /** Created from a shelf photo and not from a barcode. */
  source?: "shelf";
  /** The text read on the spine (shelf photos), kept so the user can check the match. */
  detected?: string;
  /** Photo of the spine (small JPEG data URL). */
  spineImage?: string;
  /** Possible books for the text of the spine, best first. Kept after the choice, so that the user can change it. */
  candidates?: Candidate[];
  /** The title and author already come from the catalogue: kept as they are when the ISBN lookup fails. */
  fromCatalogue?: boolean;
}

interface BatchState {
  main: ScannedBook[];
  rescan: ScannedBook[];
}

export type AddResult = "added" | "duplicate" | "invalid";
export type DetectedResult = "added" | "duplicate" | "choose" | "unmatched" | "ignored";

/** Spine photos are the bulk of the session: when the storage is full, the list is kept without them. */
function save(state: BatchState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return;
  } catch {
    /* quota exceeded: retry below */
  }
  const withoutImages = (list: ScannedBook[]) => list.map((b) => ({ ...b, spineImage: undefined }));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ main: withoutImages(state.main), rescan: withoutImages(state.rescan) }));
  } catch {
    /* storage unavailable: the session just won't survive a reload */
  }
}

/** Forgets the book an entry stood for, before it stands for another one. */
const NO_BOOK: Partial<ScannedBook> = {
  author: undefined,
  writer: undefined,
  artist: undefined,
  volume: undefined,
  series: undefined,
  publisher: undefined,
  editorCollection: undefined,
  originalTitle: undefined,
  description: undefined,
  year: undefined,
  cover: undefined,
  tags: undefined,
  reason: undefined,
  trace: undefined,
  fromCatalogue: undefined,
};

/** What the catalogue search of a shelf photo already knows about the book. */
const known = (c: Candidate): Partial<ScannedBook> => ({
  title: c.title,
  author: c.author,
  volume: c.volume === undefined ? undefined : String(c.volume),
  publisher: c.publisher,
  series: c.series,
  fromCatalogue: true,
});

function loadState(): BatchState {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as BatchState | null;
    if (!raw || !Array.isArray(raw.main) || !Array.isArray(raw.rescan)) return { main: [], rescan: [] };
    // A lookup interrupted by a reload never finishes: let the user retry it with the re-lookup button.
    const settle = (b: ScannedBook): ScannedBook => (b.status === "loading" ? { ...b, status: b.fromCatalogue ? "found" : "notFound" } : b);
    return { main: raw.main.map(settle), rescan: raw.rescan.map(settle) };
  } catch {
    return { main: [], rescan: [] };
  }
}

/** A scanned entry can be saved once its book is known (or given up on) and it is not already in the library. */
export const isSavable = (b: ScannedBook) => !b.owned && b.status !== "loading" && b.status !== "choose" && Boolean(b.isbn || b.title);

export function toBooks(items: ScannedBook[]): Book[] {
  return items.map((item) => ({
    id: crypto.randomUUID(),
    kind: item.kind,
    title: item.title || `Unknown book (${item.isbn || item.detected || "?"})`,
    author: item.author ?? "",
    writer: item.kind === "Book" ? "" : item.writer ?? "",
    artist: item.kind === "Book" ? "" : item.artist ?? "",
    volume: item.volume ?? "",
    publisher: item.publisher ?? "",
    editorCollection: item.editorCollection ?? "",
    originalTitle: item.originalTitle ?? "",
    isbn: item.isbn,
    year: item.year ?? 0,
    status: "owned",
    description: item.description || "",
    tags: item.tags && item.tags.length > 0 ? item.tags : ["New"],
    cover: item.cover || "",
    rating: 0,
    collectionIds: [],
  }));
}

/**
 * State of a batch scan session: one list "to review" and one "rescan" list.
 * Entries appear instantly (ISBN only) and are filled in by a throttled background lookup.
 * The session is kept in localStorage so a locked phone or closed tab loses nothing.
 */
export function useScanBatch(libraryIsbns: string[]) {
  const stateRef = useRef<BatchState>(null as unknown as BatchState);
  stateRef.current ??= loadState();
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  const ownedRef = useRef(new Set<string>());
  ownedRef.current = new Set(libraryIsbns.map((i) => normalizeIsbn(i)).filter((i): i is string => Boolean(i)));

  const queueRef = useRef<string[]>([]);
  const inFlightRef = useRef(0);
  const aliveRef = useRef(true);

  const commit = useCallback((next: BatchState) => {
    stateRef.current = next;
    save(next);
    if (aliveRef.current) rerender();
  }, []);

  const patch = useCallback(
    (id: string, changes: Partial<ScannedBook>) => {
      const apply = (list: ScannedBook[]) => list.map((b) => (b.id === id ? { ...b, ...changes } : b));
      commit({ main: apply(stateRef.current.main), rescan: apply(stateRef.current.rescan) });
    },
    [commit]
  );

  const pump = useCallback(() => {
    while (inFlightRef.current < MAX_LOOKUPS_IN_FLIGHT && queueRef.current.length > 0) {
      const id = queueRef.current.shift()!;
      const entry = [...stateRef.current.main, ...stateRef.current.rescan].find((b) => b.id === id);
      if (!entry) continue; // removed while waiting

      inFlightRef.current += 1;
      lookupBookReport(entry.isbn, { kind: entry.kind })
        .catch(() => null)
        .then((report) => {
          // Removed, or the user picked another book meanwhile: this answer is not for it.
          const still = [...stateRef.current.main, ...stateRef.current.rescan].some((b) => b.id === id && b.isbn === entry.isbn);
          if (!still) return;
          const meta = report?.result;
          if (meta) {
            patch(id, {
              status: "found",
              title: meta.title,
              author: meta.author,
              writer: meta.writer,
              artist: meta.artist,
              volume: meta.volume,
              publisher: meta.publisher,
              editorCollection: meta.editorCollection,
              originalTitle: meta.originalTitle,
              description: meta.description,
              year: meta.year,
              cover: meta.cover,
              tags: meta.tags,
              reason: undefined,
              trace: undefined,
            });
            return;
          }
          if (entry.fromCatalogue) {
            patch(id, { status: "found", reason: undefined, trace: undefined });
            return;
          }
          const trace = report?.trace ?? [];
          const reason = failureReason(report ? trace : undefined);
          patch(id, { status: "notFound", reason, trace });
          logScanFailure({ isbn: entry.isbn, kind: entry.kind, reason, trace });
        })
        .finally(() => {
          inFlightRef.current -= 1;
          pump();
        });
    }
  }, [patch]);

  const enqueue = useCallback(
    (id: string) => {
      queueRef.current.push(id);
      pump();
    },
    [pump]
  );

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const add = useCallback(
    (rawIsbn: string, kind: BookKind, extra: Partial<ScannedBook> = {}): AddResult => {
      const isbn = normalizeIsbn(rawIsbn);
      if (!isbn) return "invalid";
      const { main, rescan } = stateRef.current;
      if ([...main, ...rescan].some((b) => b.isbn === isbn)) return "duplicate";

      const entry: ScannedBook = {
        ...extra,
        id: crypto.randomUUID(),
        isbn,
        kind,
        status: "loading",
        owned: false,
        confirmed: false,
      };
      commit({ main: [entry, ...main], rescan });
      enqueue(entry.id);
      return "added";
    },
    [commit, enqueue]
  );

  /**
   * Adds a spine read from a shelf photo, with the answer of the search (null: the search failed, or there is no
   * title to search). A sure match goes through the normal ISBN lookup; otherwise the entry waits for the user,
   * with the possible books or with the text to correct. Text that is not words is dropped.
   */
  const addDetected = useCallback(
    (spine: DetectedSpine, kind: BookKind, match: ShelfMatch | null): DetectedResult => {
      const detected = spineLabel(spine);
      const spineImage = spine.image;
      const isKnown = () =>
        detected !== "" &&
        [...stateRef.current.main, ...stateRef.current.rescan].some((b) => b.source === "shelf" && b.detected === detected);
      if (isKnown()) return "duplicate";

      if (match?.confidence === "sure") {
        const best = match.candidates[0];
        return add(best.isbn, kind, { source: "shelf", detected, spineImage, candidates: match.candidates, ...known(best) }) === "added" ? "added" : "duplicate";
      }
      const candidates = match?.candidates ?? [];
      if (candidates.length === 0 && !spine.reliable && !looksLikeTitle(detected)) return "ignored";

      const entry: ScannedBook = {
        id: crypto.randomUUID(),
        isbn: "",
        kind,
        status: candidates.length > 0 ? "choose" : "notFound",
        // A failed search is an error; a spine without title was never searched, so it is simply not found.
        reason: candidates.length > 0 ? undefined : match === null && spine.title.trim() !== "" ? "error" : "not-found",
        owned: false,
        confirmed: false,
        title: detected,
        author: spine.author,
        source: "shelf",
        detected,
        spineImage,
        candidates,
      };
      const { main, rescan } = stateRef.current;
      if (candidates.length > 0) {
        commit({ main: [entry, ...main], rescan });
        return "choose";
      }
      commit({ main, rescan: [entry, ...rescan] });
      return "unmatched";
    },
    [add, commit]
  );

  /** Gives a shelf entry its ISBN, the first time or instead of a wrong choice. Returns false (and changes nothing) when that book is already in the batch. */
  const chooseCandidate = useCallback(
    (id: string, isbn: string): boolean => {
      if ([...stateRef.current.main, ...stateRef.current.rescan].some((b) => b.id !== id && b.isbn === isbn)) return false;
      const chosen = [...stateRef.current.main, ...stateRef.current.rescan].find((b) => b.id === id)?.candidates?.find((c) => c.isbn === isbn);
      patch(id, { ...NO_BOOK, isbn, status: "loading", ...(chosen ? known(chosen) : {}) });
      enqueue(id);
      return true;
    },
    [patch, enqueue]
  );

  /** Searches again with a text corrected by the user, who then always picks the book. */
  const searchText = useCallback(
    async (id: string, text: string) => {
      patch(id, { ...NO_BOOK, isbn: "", status: "loading", title: text });
      const match = await findCandidates({ title: text }).catch(() => null);
      const candidates = match?.candidates ?? [];
      patch(id, {
        status: candidates.length > 0 ? "choose" : "notFound",
        reason: candidates.length > 0 ? undefined : match ? "not-found" : "error",
        candidates,
      });
    },
    [patch]
  );

  const setKind = useCallback((id: string, kind: BookKind) => patch(id, { kind }), [patch]);

  const setAllKinds = useCallback(
    (kind: BookKind) => {
      const apply = (list: ScannedBook[]) => list.map((b) => ({ ...b, kind }));
      commit({ main: apply(stateRef.current.main), rescan: apply(stateRef.current.rescan) });
    },
    [commit]
  );

  const toggleConfirmed = useCallback(
    (id: string) => {
      const entry = stateRef.current.main.find((b) => b.id === id);
      if (entry) patch(id, { confirmed: !entry.confirmed });
    },
    [patch]
  );

  const moveToRescan = useCallback(
    (id: string) => {
      const { main, rescan } = stateRef.current;
      const entry = main.find((b) => b.id === id);
      if (!entry) return;
      commit({ main: main.filter((b) => b.id !== id), rescan: [{ ...entry, confirmed: false }, ...rescan] });
    },
    [commit]
  );

  const moveBack = useCallback(
    (id: string) => {
      const { main, rescan } = stateRef.current;
      const entry = rescan.find((b) => b.id === id);
      if (!entry) return;
      commit({ main: [entry, ...main], rescan: rescan.filter((b) => b.id !== id) });
    },
    [commit]
  );

  /** Removes an entry and returns a function that puts it back at the same place. */
  const remove = useCallback(
    (id: string): (() => void) => {
      const { main, rescan } = stateRef.current;
      const list = main.some((b) => b.id === id) ? "main" : "rescan";
      const source = list === "main" ? main : rescan;
      const index = source.findIndex((b) => b.id === id);
      const entry = source[index];
      if (!entry) return () => {};

      commit({ ...stateRef.current, [list]: source.filter((b) => b.id !== id) });
      return () => {
        const current = stateRef.current[list];
        if (current.some((b) => b.id === id)) return;
        const restored = [...current];
        restored.splice(Math.min(index, restored.length), 0, entry);
        commit({ ...stateRef.current, [list]: restored });
      };
    },
    [commit]
  );

  const relookup = useCallback(
    (id: string) => {
      const entry = [...stateRef.current.main, ...stateRef.current.rescan].find((b) => b.id === id);
      if (entry && !entry.isbn) {
        void searchText(id, entry.title ?? entry.detected ?? "");
        return;
      }
      patch(id, { status: "loading" });
      enqueue(id);
    },
    [patch, enqueue, searchText]
  );

  /** Drops entries by id (used after they were saved to the library). */
  const removeMany = useCallback(
    (ids: string[]) => {
      const gone = new Set(ids);
      const keep = (list: ScannedBook[]) => list.filter((b) => !gone.has(b.id));
      commit({ main: keep(stateRef.current.main), rescan: keep(stateRef.current.rescan) });
    },
    [commit]
  );

  // "Owned" is derived at render time so it stays right when the library finishes loading after the first scans.
  const withOwned = (list: ScannedBook[]) => list.map((b) => ({ ...b, owned: ownedRef.current.has(b.isbn) }));

  return {
    main: withOwned(stateRef.current.main),
    rescan: withOwned(stateRef.current.rescan),
    add,
    addDetected,
    chooseCandidate,
    searchText,
    setKind,
    setAllKinds,
    toggleConfirmed,
    moveToRescan,
    moveBack,
    remove,
    removeMany,
    relookup,
  };
}
