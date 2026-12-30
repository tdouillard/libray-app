import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { lookupBookReport } from "../services/bookLookup";
import type { ProviderTrace } from "../services/bookLookup";
import { failureReason, logScanFailure, type ScanFailureReason } from "../services/scanLogs";
import { normalizeIsbn } from "../services/isbn";
import { seriesKey } from "../services/seriesKey";
import { createScanTimer, type ScanTimer } from "../services/scanTimer";
import { logScanTiming } from "../services/scanTimings";
import { findCandidates, looksLikeTitle, spineLabel, type Candidate, type DetectedSpine, type ShelfMatch } from "../services/shelfSearch";
import type { Book, BookKind } from "../types";
import { t } from "../i18n";
import { readDraft, writeDraft, type BatchDraft } from "../services/batchDraft";
import { deleteSpines, readSpines, saveSpines, storeAvailable, type PhotoRef } from "../services/scanStore";

const MAX_LOOKUPS_IN_FLIGHT = 3;
/** The draft is written at most once per this time: a burst of answers is saved in one write, at its end. */
const DRAFT_WRITE_MS = 500;
/** The lookups of shelf entries are logged as one row once none has been asked for during this long. */
const LOOKUP_IDLE_MS = 3000;

/** The ISBN lookups of shelf entries, timed from the first one asked for: one row once they are all answered. */
interface LookupTiming {
  timer: ScanTimer;
  /** Lookups answered so far. */
  count: number;
  /** When the last one was answered, in ms since the timer was made. */
  last: number;
}

/** A lookup waiting for its turn. Only the lookups of shelf entries carry a timing, and the time they were asked for. */
interface QueuedLookup {
  id: string;
  timing?: LookupTiming;
  since?: number;
}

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
  /** The shelf photo the entry was read on. */
  photo?: PhotoRef;
  /** Possible books for the text of the spine, best first. Kept after the user picked one, to change it; none on a sure match. */
  candidates?: Candidate[];
  /** The title and author already come from the catalogue: kept as they are when the ISBN lookup fails. */
  fromCatalogue?: boolean;
  /** The search picked this book itself: the user is told so, and can change it or confirm it. Cleared by the user's choice or confirmation. */
  autoSelected?: boolean;
  /** The number was not read but guessed from the neighbouring spines: shown, so the user can check it. */
  guessedVolume?: boolean;
  /** The series is known but not the number: the candidates are its volumes, and the user picks one. */
  askVolume?: boolean;
  /** Derived at render time, like owned: the library has this book in another edition. Only a warning, it can still be saved. */
  ownedEdition?: boolean;
}

interface BatchState {
  main: ScannedBook[];
  rescan: ScannedBook[];
}

export type AddResult = "added" | "duplicate" | "invalid";
/** "invalid": not an ISBN, or the entry is gone. "duplicate": another entry of the batch has this ISBN. */
export type ReplaceResult = "replaced" | "duplicate" | "invalid";
export type DetectedResult = "added" | "likely" | "duplicate" | "choose" | "unmatched" | "ignored";

/** A library book, as far as the scans need it: a book in the library is matched by ISBN, or else by its title and volume. */
export type LibraryEntry = Pick<Book, "isbn" | "title" | "volume">;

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
  // The user's choice (or the search's guess) is about the old book: none of its flags are true for the new one.
  autoSelected: undefined,
  guessedVolume: undefined,
  askVolume: undefined,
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

/** Same volume: "01" is "1", and a volume is never the same as no volume. */
const sameVolume = (a: string, b: string) => {
  const key = (volume: string) => {
    const text = volume.trim();
    const n = Number(text);
    return text !== "" && Number.isFinite(n) ? String(n) : text;
  };
  return key(a) === key(b);
};

/** The library by ISBN, and by normalised title: the same book in another edition has another ISBN and the same title. */
function indexLibrary(library: Array<LibraryEntry | string>) {
  const isbns = new Set<string>();
  const byTitle = new Map<string, Array<{ isbn: string; volume: string }>>();
  for (const entry of library) {
    const book: LibraryEntry = typeof entry === "string" ? { isbn: entry, title: "", volume: "" } : entry;
    const isbn = normalizeIsbn(book.isbn);
    if (!isbn) continue;
    isbns.add(isbn);
    const key = seriesKey(book.title);
    if (key) byTitle.set(key, [...(byTitle.get(key) ?? []), { isbn, volume: book.volume }]);
  }
  return { isbns, byTitle };
}

/** The titles a scanned book can have in the library: its own, and the forms that also name its series. */
function titleKeys(book: ScannedBook): string[] {
  const title = book.title?.trim() ?? "";
  if (!title) return [];
  const series = book.series?.trim();
  const forms = series ? [title, `${series} - ${title}`, `${series} ${title}`, ...(book.volume ? [`${series} ${book.volume}`] : [])] : [title];
  return forms.map(seriesKey).filter(Boolean);
}

/** A spine read from a shelf photo that waits for the user: its possible books, or none, to correct its text. */
function choiceEntry(
  spine: DetectedSpine,
  kind: BookKind,
  match: ShelfMatch | null,
  detected: string,
  spineImage: string | undefined,
  photo: PhotoRef | undefined
): ScannedBook {
  const candidates = match?.candidates ?? [];
  return {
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
    photo,
    candidates,
    askVolume: match?.askVolume,
    guessedVolume: match?.guessedVolume,
  };
}

/** Warns when the library has this book in another edition. Never for a lookup not done yet, nor for a choice to make. */
function hasOtherEdition(book: ScannedBook, library: ReturnType<typeof indexLibrary>): boolean {
  if (book.status === "loading" || book.status === "choose") return false;
  const volume = book.volume ?? "";
  return titleKeys(book).some((key) =>
    (library.byTitle.get(key) ?? []).some((other) => other.isbn !== book.isbn && sameVolume(other.volume, volume))
  );
}

/** A batch read back from its draft. A search cut short by the reload has no ISBN to look up: it is given up on, and can be searched again. */
function restoreBatch(draft: BatchDraft): BatchState {
  const settle = (b: ScannedBook): ScannedBook => (b.status === "loading" && !b.isbn ? { ...b, status: "notFound", reason: "error" } : b);
  return { main: draft.main.map(settle), rescan: draft.rescan.map(settle) };
}

/** A scanned entry whose book is known (or given up on): it can be saved, whether or not the library already has it. */
export const isReady = (b: ScannedBook) => b.status !== "loading" && b.status !== "choose" && Boolean(b.isbn || b.title);

/** A scanned entry can be saved once it is ready and it is not already in the library. */
export const isSavable = (b: ScannedBook) => !b.owned && isReady(b);

/** The column of an entry in the review list: to choose, auto-selected (or being looked up), or validated by the user. */
export type ScanGroup = "choose" | "auto" | "validated";

/** Where an entry shows in the review list. A choice is always the user's to make, even when the entry was validated before. */
export function groupOf(b: ScannedBook): ScanGroup {
  if (b.status === "choose") return "choose";
  if (b.confirmed) return "validated";
  if (b.status === "notFound") return "choose";
  return "auto";
}

/** The user can validate an entry while its lookup is pending too: it is looked at again if the lookup fails. */
export const canValidate = (b: ScannedBook) => b.status === "loading" || isReady(b);

export function toBooks(items: ScannedBook[]): Book[] {
  return items.map((item) => ({
    id: crypto.randomUUID(),
    kind: item.kind,
    title: item.title || t("scanPage.unknownBook", { ref: item.isbn || item.detected || "?" }),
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
 * The batch is kept as a draft of the account (see services/batchDraft) so that leaving the page or a reload loses nothing.
 */
export function useScanBatch(library: LibraryEntry[] | string[], userId?: string) {
  const owner = userId ?? null;
  const ownerRef = useRef(owner);
  ownerRef.current = owner;

  // Read on the first render only: a second read (StrictMode) would give the same batch anyway.
  const stateRef = useRef<BatchState>(null as unknown as BatchState);
  const restoredRef = useRef(0);
  const restoredIdsRef = useRef<string[]>([]);
  if (!stateRef.current) {
    const draft = readDraft(owner);
    stateRef.current = draft ? restoreBatch(draft) : { main: [], rescan: [] };
    restoredRef.current = draft ? draft.main.length + draft.rescan.length : 0;
    restoredIdsRef.current = [...stateRef.current.main, ...stateRef.current.rescan].map((b) => b.id);
  }
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  const libraryIndex = useMemo(() => indexLibrary(library), [library]);

  const queueRef = useRef<QueuedLookup[]>([]);
  const inFlightRef = useRef(0);
  const aliveRef = useRef(true);
  const lookupsRef = useRef<LookupTiming | null>(null);
  const lookupIdleRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A page that changed nothing writes nothing: leaving it must not overwrite the draft another tab has written since.
  const draftDirtyRef = useRef(false);
  // The pictures of spines, kept in the store (IndexedDB): the draft leaves them out once they are there.
  const storedRef = useRef(new Set<string>());
  // Sent to the store and not answered yet.
  const savingRef = useRef(new Set<string>());
  // Refused by the store: not sent again on each change, so that a full store does not loop.
  const refusedRef = useRef(new Set<string>());

  /** Deletes the pictures of the entries that left the batch. */
  const dropGone = useCallback(() => {
    const { main, rescan } = stateRef.current;
    const live = new Set([...main, ...rescan].map((b) => b.id));
    const gone = [...storedRef.current].filter((id) => !live.has(id));
    if (gone.length === 0) return;
    for (const id of gone) storedRef.current.delete(id);
    void deleteSpines(gone);
  }, []);

  /** Writes the batch now: when the page is left, and at the end of a burst of changes. */
  const flushDraft = useCallback(() => {
    clearTimeout(draftTimerRef.current);
    draftTimerRef.current = undefined;
    dropGone();
    if (!draftDirtyRef.current) return;
    draftDirtyRef.current = false;
    // A picture the store has stays out of the draft: the draft only keeps the pictures that are not stored yet.
    const light = (list: ScannedBook[]) =>
      list.map((b) => (b.spineImage && storedRef.current.has(b.id) ? { ...b, spineImage: undefined } : b));
    const { main, rescan } = stateRef.current;
    writeDraft({ main: light(main), rescan: light(rescan) }, ownerRef.current);
  }, [dropGone]);

  /** Writes the draft soon, once the burst of changes is over. Only while the page is open (see commit). */
  const scheduleDraft = useCallback(() => {
    draftDirtyRef.current = true;
    if (!aliveRef.current || draftTimerRef.current !== undefined) return;
    draftTimerRef.current = setTimeout(flushDraft, DRAFT_WRITE_MS);
  }, [flushDraft]);

  /**
   * Sends to the store the pictures it does not have yet. Runs on each change, so it only looks at what is not sent
   * (nor refused) yet. Without a store, nothing.
   */
  const keepSpines = useCallback(() => {
    if (!storeAvailable()) return;
    const fresh: Array<{ id: string; image: string }> = [];
    const pick = (list: ScannedBook[]) => {
      for (const b of list) {
        if (b.spineImage && !storedRef.current.has(b.id) && !savingRef.current.has(b.id) && !refusedRef.current.has(b.id)) {
          fresh.push({ id: b.id, image: b.spineImage });
        }
      }
    };
    pick(stateRef.current.main);
    pick(stateRef.current.rescan);
    if (fresh.length === 0) return;
    for (const { id } of fresh) savingRef.current.add(id);

    void saveSpines(ownerRef.current, fresh)
      .catch(() => [] as string[])
      .then((kept) => {
        const keptIds = new Set(kept);
        const { main, rescan } = stateRef.current;
        const live = new Set([...main, ...rescan].map((b) => b.id));
        let changed = false;
        for (const { id } of fresh) {
          savingRef.current.delete(id);
          if (!keptIds.has(id)) {
            refusedRef.current.add(id);
          } else if (live.has(id)) {
            storedRef.current.add(id);
            changed = true;
          } else {
            // It left the batch while it was being saved: nothing must keep its picture.
            void deleteSpines([id]);
          }
        }
        if (changed && aliveRef.current) scheduleDraft();
      });
  }, [scheduleDraft]);

  const commit = useCallback(
    (next: BatchState) => {
      stateRef.current = next;
      draftDirtyRef.current = true;
      keepSpines();
      // Only while the page is open: an answer that comes after leaving it must not overwrite a newer draft.
      // Such a row stays "loading" in the draft, and is looked up again on the next visit.
      if (!aliveRef.current) return;
      if (draftTimerRef.current === undefined) draftTimerRef.current = setTimeout(flushDraft, DRAFT_WRITE_MS);
      rerender();
    },
    [flushDraft, keepSpines]
  );

  // Leaving the page, or closing the tab, keeps what is not written yet.
  useEffect(() => {
    window.addEventListener("pagehide", flushDraft);
    return () => {
      window.removeEventListener("pagehide", flushDraft);
      flushDraft();
    };
  }, [flushDraft]);

  const patch = useCallback(
    (id: string, changes: Partial<ScannedBook>) => {
      const apply = (list: ScannedBook[]) => list.map((b) => (b.id === id ? { ...b, ...changes } : b));
      commit({ main: apply(stateRef.current.main), rescan: apply(stateRef.current.rescan) });
    },
    [commit]
  );

  /**
   * Applies changes to an entry. When they validate it, an entry of the rescan list moves to the top of the review
   * list, in the same change: the user has checked it, so it is no longer to look at.
   */
  const patchValidated = useCallback(
    (id: string, changes: Partial<ScannedBook>) => {
      const { main, rescan } = stateRef.current;
      const entry = rescan.find((b) => b.id === id);
      if (!entry || !changes.confirmed) {
        patch(id, changes);
        return;
      }
      commit({ main: [{ ...entry, ...changes }, ...main], rescan: rescan.filter((b) => b.id !== id) });
    },
    [patch, commit]
  );

  /** Logs the shelf lookups collected so far as ONE row, and starts afresh. Nothing when none was collected. */
  const flushLookups = useCallback(() => {
    clearTimeout(lookupIdleRef.current);
    lookupIdleRef.current = undefined;
    const timing = lookupsRef.current;
    lookupsRef.current = null;
    if (!timing || timing.count === 0) return;
    logScanTiming({
      kind: "lookup",
      outcome: "done",
      engine: null,
      photos: 0,
      spines: 0,
      books: timing.count,
      queued_ms: null,
      prepare_ms: null,
      read_ms: null,
      search_ms: null,
      total_ms: timing.last,
      details: { spans: timing.timer.spans() },
    });
  }, []);

  /** Starts the wait after which the lookups are logged. Only while the page is alive. */
  const armIdle = useCallback(() => {
    if (!aliveRef.current) return;
    clearTimeout(lookupIdleRef.current);
    lookupIdleRef.current = setTimeout(flushLookups, LOOKUP_IDLE_MS);
  }, [flushLookups]);

  const pump = useCallback(() => {
    while (inFlightRef.current < MAX_LOOKUPS_IN_FLIGHT && queueRef.current.length > 0) {
      const { id, timing, since } = queueRef.current.shift()!;
      const entry = [...stateRef.current.main, ...stateRef.current.rescan].find((b) => b.id === id);
      if (!entry) continue; // removed while waiting

      if (timing && since !== undefined) timing.timer.add("lookup.wait", timing.timer.now() - since);
      const started = timing?.timer.now();
      inFlightRef.current += 1;
      lookupBookReport(entry.isbn, { kind: entry.kind })
        .catch(() => null)
        .then((report) => {
          if (timing && started !== undefined) {
            timing.timer.add("lookup", timing.timer.now() - started, !!report?.result);
            timing.count += 1;
            timing.last = timing.timer.now();
          }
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
          // A book validated before its lookup failed is looked at again: it goes back to the choose column.
          patch(id, { status: "notFound", reason, trace, confirmed: false });
          logScanFailure({ isbn: entry.isbn, kind: entry.kind, reason, trace });
        })
        .finally(() => {
          inFlightRef.current -= 1;
          pump();
          if (queueRef.current.length === 0 && inFlightRef.current === 0 && lookupsRef.current) armIdle();
        });
    }
  }, [patch, armIdle]);

  const enqueue = useCallback(
    (id: string) => {
      // A lookup asked for now cancels the wait: the row is logged once the lookups are idle again.
      clearTimeout(lookupIdleRef.current);
      lookupIdleRef.current = undefined;
      const entry = [...stateRef.current.main, ...stateRef.current.rescan].find((b) => b.id === id);
      const timing = entry?.source === "shelf" ? (lookupsRef.current ??= { timer: createScanTimer(), count: 0, last: 0 }) : undefined;
      queueRef.current.push({ id, timing, since: timing?.timer.now() });
      pump();
    },
    [pump]
  );

  // The lookups a reload cut short start again, once: the flag survives the second run of StrictMode's effects.
  const resumedRef = useRef(false);
  useEffect(() => {
    if (resumedRef.current) return;
    resumedRef.current = true;
    for (const b of [...stateRef.current.main, ...stateRef.current.rescan]) {
      if (b.status === "loading") enqueue(b.id);
    }
  }, [enqueue]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      // Leaving the page: the wait is cancelled, and what was collected is logged.
      flushLookups();
    };
  }, [flushLookups]);

  // The pictures a reload brings back, read once: the draft kept without them. Only the draft's own ids are deleted
  // from the store: the others may belong to another tab, and expire by age.
  const pictureReadRef = useRef(false);
  useEffect(() => {
    if (pictureReadRef.current) return;
    pictureReadRef.current = true;
    if (!storeAvailable()) return;
    void readSpines(ownerRef.current).then((pictures) => {
      // Only while the page is open: the next visit reads them again.
      if (!aliveRef.current) return;
      const { main, rescan } = stateRef.current;
      const live = new Set([...main, ...rescan].map((b) => b.id));
      const gone = restoredIdsRef.current.filter((id) => pictures.has(id) && !live.has(id));
      if (gone.length > 0) void deleteSpines(gone);

      let hydrated = false;
      const fill = (list: ScannedBook[]) =>
        list.map((b) => {
          if (!pictures.has(b.id)) return b;
          storedRef.current.add(b.id);
          if (b.spineImage) return b;
          hydrated = true;
          return { ...b, spineImage: pictures.get(b.id) };
        });
      const next = { main: fill(main), rescan: fill(rescan) };
      // Nothing is marked dirty: a page that only got its pictures back writes nothing, as the draft is already right.
      if (hydrated) {
        stateRef.current = next;
        rerender();
      }
      // The pictures of an older draft are not in the store yet.
      keepSpines();
    });
  }, [keepSpines]);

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
   * title to search). A sure or likely match goes through the normal ISBN lookup; a likely one is marked as picked
   * by the app. Otherwise the entry waits for the user, with the possible books or with the text to correct.
   * Text that is not words is dropped. The photo the spine was read on is kept on the entry.
   */
  const addDetected = useCallback(
    (spine: DetectedSpine, kind: BookKind, match: ShelfMatch | null, photo?: PhotoRef): DetectedResult => {
      const detected = spineLabel(spine);
      const spineImage = spine.image;
      const isKnown = () =>
        detected !== "" &&
        [...stateRef.current.main, ...stateRef.current.rescan].some((b) => b.source === "shelf" && b.detected === detected);
      if (isKnown()) return "duplicate";

      const candidates = match?.candidates ?? [];
      const best = candidates[0];
      // A volume question is always the user's to answer, whatever the confidence: the app never picks the volume.
      if (match && best && !match.askVolume && (match.confidence === "sure" || match.confidence === "likely")) {
        const likely = match.confidence === "likely";
        const { main, rescan } = stateRef.current;
        const all = [...main, ...rescan];
        // A shelf photo can hold the same book twice, and an auto-choice can be wrong: when the book is already in the
        // batch from another spine, a different candidate is offered to pick instead of hiding this spine.
        const present = all.find((b) => b.isbn === normalizeIsbn(best.isbn));
        if (present) {
          const otherBook = (c: Candidate) => !all.some((b) => b.isbn === normalizeIsbn(c.isbn));
          const other = likely && present.source === "shelf" ? candidates.slice(1).find(otherBook) : undefined;
          if (!other) return "duplicate";
          commit({ main: [choiceEntry(spine, kind, match, detected, spineImage, photo), ...main], rescan });
          return "choose";
        }
        // The other editions stay to be changed (and, for a likely match, the other books too).
        const extra: Partial<ScannedBook> = {
          source: "shelf",
          detected,
          spineImage,
          photo,
          ...known(best),
          ...(likely || best.editions?.length ? { candidates } : {}),
          ...(likely ? { autoSelected: true, guessedVolume: match.guessedVolume } : {}),
        };
        return add(best.isbn, kind, extra) === "added" ? (likely ? "likely" : "added") : "duplicate";
      }
      if (candidates.length === 0 && !spine.reliable && !looksLikeTitle(detected)) return "ignored";

      const { main, rescan } = stateRef.current;
      if (candidates.length > 0) {
        commit({ main: [choiceEntry(spine, kind, match, detected, spineImage, photo), ...main], rescan });
        return "choose";
      }
      commit({ main, rescan: [choiceEntry(spine, kind, match, detected, spineImage, photo), ...rescan] });
      return "unmatched";
    },
    [add, commit]
  );

  /**
   * Gives a shelf entry its ISBN, the first time or instead of a wrong choice. Returns false (and changes nothing) when that
   * book is already in the batch. The user's pick counts as validation, so the entry is validated at once.
   */
  const chooseCandidate = useCallback(
    (id: string, isbn: string): boolean => {
      const all = [...stateRef.current.main, ...stateRef.current.rescan];
      if (all.some((b) => b.id !== id && b.isbn === isbn)) return false;
      const entry = all.find((b) => b.id === id);
      // The book already selected: the user confirms it, and nothing is looked up again.
      if (entry?.isbn === isbn && entry.status !== "notFound") {
        patchValidated(id, { autoSelected: undefined, guessedVolume: undefined, askVolume: undefined, confirmed: true });
        return true;
      }
      // The ISBN can be one of a book's other editions.
      const chosen = entry?.candidates?.flatMap((c) => [c, ...(c.editions ?? [])]).find((c) => c.isbn === isbn);
      patchValidated(id, { ...NO_BOOK, isbn, status: "loading", confirmed: true, ...(chosen ? known(chosen) : {}) });
      enqueue(id);
      return true;
    },
    [patchValidated, enqueue]
  );

  /**
   * Gives an entry another book, picked by the user (from a search, or from a barcode): the entry keeps its place, its
   * id, its kind and what was read on its spine; the flags and the metadata of the old book go. A candidate fills the
   * title and the author at once, the ISBN lookup completes the rest, as for chooseCandidate. A candidate is the user
   * having seen and picked the book, so the entry is validated. A bare ISBN is not, and an entry of the review list
   * stays where it is; an entry of the rescan list is one the user had set aside to check, so giving it a book
   * validates it and it goes to the top of the review list, as with a candidate. The answer of the lookup of the old
   * ISBN is ignored (see pump). Another entry of the batch with this ISBN: "duplicate", nothing changes.
   */
  const replaceBook = useCallback(
    (id: string, rawIsbn: string, candidate?: Candidate): ReplaceResult => {
      const isbn = normalizeIsbn(rawIsbn);
      if (!isbn) return "invalid";
      const { rescan } = stateRef.current;
      const all = [...stateRef.current.main, ...rescan];
      if (!all.some((b) => b.id === id)) return "invalid";
      if (all.some((b) => b.id !== id && b.isbn === isbn)) return "duplicate";
      const fromRescan = rescan.some((b) => b.id === id);
      // If the lookup of this ISBN fails, the entry goes back to the choose column (see pump), validated or not.
      patchValidated(id, {
        ...NO_BOOK,
        title: undefined,
        isbn,
        status: "loading",
        confirmed: fromRescan || Boolean(candidate),
        ...(candidate ? known(candidate) : {}),
      });
      enqueue(id);
      return "replaced";
    },
    [patchValidated, enqueue]
  );

  /** Searches again with a text corrected by the user, who then always picks the book. */
  const searchText = useCallback(
    async (id: string, text: string) => {
      // Corrected text is no longer what the user validated: the entry goes back to the choose column.
      patch(id, { ...NO_BOOK, isbn: "", status: "loading", title: text, confirmed: false });
      const match = await findCandidates({ title: text }).catch(() => null);
      const candidates = match?.candidates ?? [];
      patch(id, {
        status: candidates.length > 0 ? "choose" : "notFound",
        reason: candidates.length > 0 ? undefined : match ? "not-found" : "error",
        candidates,
        askVolume: match?.askVolume,
        guessedVolume: match?.guessedVolume,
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
      // Only a book that is known (or still being looked up) can be validated; un-confirming always works.
      if (entry && (entry.confirmed || canValidate(entry))) {
        // Confirming is the user checking an auto-selected book: its badge goes.
        patch(id, { confirmed: !entry.confirmed, ...(entry.confirmed ? {} : { autoSelected: undefined }) });
      }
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

  /**
   * Moves an entry back from the rescan list to the top of the review list. A book the user has checked is validated,
   * so it goes to the validated column. Only a found book counts: a lookup still pending has nothing to check yet, and a
   * failed one goes to the choose column, as in pump (canValidate alone would take both).
   */
  const moveBack = useCallback(
    (id: string) => {
      const { main, rescan } = stateRef.current;
      const entry = rescan.find((b) => b.id === id);
      if (!entry) return;
      const back: ScannedBook =
        entry.status === "found" ? { ...entry, confirmed: true, autoSelected: undefined } : entry;
      commit({ main: [back, ...main], rescan: rescan.filter((b) => b.id !== id) });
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

  /** Empties both lists. The draft goes with them, at once: an empty batch is not kept. Their pictures are deleted too. */
  const clearAll = useCallback(() => {
    commit({ main: [], rescan: [] });
    flushDraft();
  }, [commit, flushDraft]);

  /**
   * Drops the entries of a photo that hold no text and no ISBN, before the photo is read again: the ones with a text
   * are recognised as the same spines, the others would be added twice.
   */
  const dropUnread = useCallback(
    (photoId: string) => {
      const unread = (b: ScannedBook) => b.photo?.id === photoId && !b.detected && !b.isbn;
      const { main, rescan } = stateRef.current;
      if (!main.some(unread) && !rescan.some(unread)) return;
      commit({ main: main.filter((b) => !unread(b)), rescan: rescan.filter((b) => !unread(b)) });
    },
    [commit]
  );

  // "Owned" and "other edition owned" are derived at render time so they stay right when the library finishes loading after the first scans.
  const withOwned = (list: ScannedBook[]) =>
    list.map((b) => ({ ...b, owned: libraryIndex.isbns.has(b.isbn), ownedEdition: hasOtherEdition(b, libraryIndex) }));

  return {
    main: withOwned(stateRef.current.main),
    rescan: withOwned(stateRef.current.rescan),
    /** How many books the draft brought back when the page opened. */
    restored: restoredRef.current,
    add,
    addDetected,
    chooseCandidate,
    replaceBook,
    setKind,
    setAllKinds,
    toggleConfirmed,
    moveToRescan,
    moveBack,
    remove,
    removeMany,
    clearAll,
    dropUnread,
    relookup,
    /** Writes the draft now, rather than at the end of the burst of changes. */
    flush: flushDraft,
  };
}
