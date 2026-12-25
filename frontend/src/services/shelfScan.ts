import type { DetectedResult } from "../hooks/useScanBatch";
import type { ShelfReadStage, ShelfReader } from "./shelfScanTypes";
import { isGoodChoice, spineLabel, type DetectedSpine, type ShelfMatch, type ShelfSearcher } from "./shelfSearch";

/**
 * Orchestration of a shelf photo scan: the reader reports spines as it reads them, and each read book is searched
 * at once (quick pass) and added as soon as its answer is sure. The uncertain ones get a thorough search while the
 * reader is still going, when a search slot is free: the reader may still correct a spine, so an early answer that
 * is not sure is held until the end of the reading. No React here: the page renders the state it receives through onChange.
 */

export type ShelfItemStatus = "waiting" | "reading" | "unclear" | "searching" | "found" | "likely" | "choose" | "notFound" | "duplicate" | "stopped";

export interface ShelfItem {
  id: string;
  /** Photo of the spine (small JPEG data URL). */
  image?: string;
  /** Text read on the spine, empty until it is read. */
  text: string;
  status: ShelfItemStatus;
}

export interface ShelfScanState {
  phase: "preparing" | "running" | "done" | "stopped";
  items: ShelfItem[];
  /** While preparing: what the reader does before the spines are found (download, then search). */
  stage?: ShelfReadStage;
  /** Spines still in the list (ignored ones are not counted). */
  total: number;
  /** Spines whose text is known. */
  read: number;
  /** Spines whose search is over (added to the batch, one way or another). */
  searched: number;
  found: number;
  likely: number;
  choose: number;
  notFound: number;
  duplicate: number;
  ignored: number;
}

export interface ScanShelfOptions {
  photo: Blob;
  read: ShelfReader;
  searcher: ShelfSearcher;
  add: (spine: DetectedSpine, match: ShelfMatch | null) => DetectedResult;
  signal: AbortSignal;
  onChange: (state: ShelfScanState) => void;
}

/** Searches in flight at once: enough to keep the catalogues busy, few enough not to hammer them. */
const SEARCHES = 4;
/** While the reader goes on, one slot stays free for the quick searches of the spines it reads next. */
const THOROUGH_WHILE_READING = SEARCHES - 1;

/** Good enough to add the book at once: the same test for the quick pass and the thorough one. */
const conclusive = (match: ShelfMatch | null) => !!match && (match.confidence === "sure" || isGoodChoice(match));

const OUTCOME: Record<Exclude<DetectedResult, "ignored">, ShelfItemStatus> = {
  added: "found",
  likely: "likely",
  duplicate: "duplicate",
  choose: "choose",
  unmatched: "notFound",
};

interface Entry {
  id: string;
  /** Spine of the photo this book comes from: a correction replaces the entries of the same spine. */
  group: string;
  /** Number of the reader's latest spine list: entries of an older list are never matched again. */
  round: number;
  image?: string;
  text: string;
  status: ShelfItemStatus;
  /** The book read on the spine (undefined until read). */
  spine?: DetectedSpine;
  /** Best answer so far, used when the scan is stopped before the search ends. Never replaced by an empty answer. */
  best?: ShelfMatch | null;
  /** Answer of the thorough search that ran during the reading; added as it is once the reading is over. */
  thorough?: ShelfMatch | null;
  /** The thorough answer was not sure: the entry waits for the end of the reading, in case the reader corrects it. */
  held: boolean;
  /** Added to the batch. */
  done: boolean;
  /** Replaced or removed: pending answers for it are ignored. */
  dead: boolean;
}

const label = (spine: DetectedSpine) => spineLabel(spine).trim();

/** A search that throws or rejects counts as no answer, for the quick pass and the thorough one alike. */
const attempt = (run: () => Promise<ShelfMatch>): Promise<ShelfMatch | null> =>
  new Promise<ShelfMatch>((resolve) => resolve(run())).catch(() => null);

export function scanShelf(options: ScanShelfOptions): Promise<ShelfScanState> {
  const { photo, read, searcher, add, signal, onChange } = options;

  return new Promise<ShelfScanState>((resolve, reject) => {
    let entries: Entry[] = [];
    let round = 0;
    let phase: ShelfScanState["phase"] = "preparing";
    let ignored = 0;
    let stage: ShelfReadStage | undefined;
    let finished = false;
    let readerDone = false;
    let readerError: { error: unknown } | null = null;
    let quickRunning = 0;
    let thoroughRunning = 0;
    const quickQueue: Entry[] = [];
    const thoroughQueue: Entry[] = [];

    const count = (status: ShelfItemStatus) => entries.filter((e) => e.status === status).length;
    const snapshot = (): ShelfScanState => ({
      phase,
      ...(phase === "preparing" && stage ? { stage } : {}),
      items: entries.map(({ id, image, text, status }) => ({ id, image, text, status })),
      total: entries.length,
      read: entries.filter((e) => e.spine || e.status === "unclear").length,
      searched: entries.filter((e) => e.done).length,
      found: count("found"),
      likely: count("likely"),
      choose: count("choose"),
      notFound: count("notFound"),
      duplicate: count("duplicate"),
      ignored,
    });
    const emit = () => onChange(snapshot());

    /** Adds the book to the batch with the answer it has (null: none). The entry leaves the list when ignored. */
    const settle = (entry: Entry, match: ShelfMatch | null) => {
      entry.done = true;
      const result = add(entry.spine!, match);
      if (result === "ignored") {
        entry.dead = true;
        entries = entries.filter((e) => e !== entry);
        ignored += 1;
      } else {
        entry.status = OUTCOME[result];
      }
      emit();
    };

    /** Spines the reader has not read (yet): they are not coming back once the scan is over. */
    const markUnread = () => {
      for (const entry of entries) if (!entry.spine) entry.status = "stopped";
      emit();
    };

    const complete = () => {
      finished = true;
      phase = "done";
      signal.removeEventListener("abort", stop);
      emit();
      if (readerError) reject(readerError.error);
      else resolve(snapshot());
    };

    /** Adds the held entries with the thorough answer they got, once the reader has no correction left to make. */
    const settleHeld = () => {
      for (const entry of [...entries]) if (entry.held && !entry.done && !entry.dead) settle(entry, entry.thorough ?? null);
    };

    /**
     * Starts the searches that can start and completes the scan when nothing is left. Quick searches go first:
     * a spine just read takes the next free slot. Thorough searches start when no quick search waits, and while the
     * reader goes on they leave one slot free, so the spines it reads next are not kept waiting.
     */
    const pump = () => {
      if (finished) return;
      while (quickRunning + thoroughRunning < SEARCHES && quickQueue.length > 0) {
        const entry = quickQueue.shift()!;
        if (entry.dead) continue;
        quickRunning += 1;
        void attempt(() => searcher.quick(entry.spine!)).then((match) => {
          quickRunning -= 1;
          if (!finished && !entry.dead) {
            if (conclusive(match)) settle(entry, match);
            else {
              entry.best = match;
              thoroughQueue.push(entry);
            }
          }
          pump();
        });
      }
      const thoroughSlots = readerDone ? SEARCHES : THOROUGH_WHILE_READING;
      while (quickQueue.length === 0 && thoroughRunning < thoroughSlots && quickRunning + thoroughRunning < SEARCHES && thoroughQueue.length > 0) {
        const entry = thoroughQueue.shift()!;
        if (entry.dead) continue;
        thoroughRunning += 1;
        void attempt(() => searcher.thorough(entry.spine!)).then((match) => {
          thoroughRunning -= 1;
          if (!finished && !entry.dead) {
            entry.thorough = match;
            // An answer with no candidate does not replace the quick one, which may have some.
            if (match && match.candidates.length > 0) entry.best = match;
            if (readerDone || conclusive(match)) settle(entry, match);
            else entry.held = true;
          }
          pump();
        });
      }
      if (!readerDone || quickRunning > 0 || quickQueue.length > 0 || thoroughRunning > 0 || thoroughQueue.length > 0) return;
      if (entries.some((e) => e.held && !e.done)) return;
      complete();
    };

    /** The reader has finished, with or without an error: the held entries are settled, then the searches go on. */
    const finishReading = () => {
      readerDone = true;
      markUnread();
      settleHeld();
      pump();
    };

    /** The user stopped: what was read is added with its best answer, the rest is marked stopped. */
    const stop = () => {
      if (finished) return;
      finished = true;
      for (const entry of [...entries]) if (entry.spine && !entry.done) settle(entry, entry.best ?? null);
      markUnread();
      phase = "stopped";
      signal.removeEventListener("abort", stop);
      emit();
      resolve(snapshot());
    };

    const onRead = (id: string, books: DetectedSpine[]) => {
      // Once a book of the spine is added, a correction comes too late for it.
      const current = entries.filter((e) => e.round === round && e.group === id);
      if (current.length === 0 || current.some((e) => e.done)) return;
      const at = entries.indexOf(current[0]);
      for (const entry of current) entry.dead = true;
      entries = entries.filter((e) => !current.includes(e));
      if (books.length === 0) {
        ignored += 1;
        emit();
        return;
      }

      const fresh: Entry[] = books.map((spine, index) => ({
        id: index === 0 ? id : `${id}/${index}`,
        group: id,
        round,
        image: current[0].image,
        text: label(spine),
        status: "searching",
        spine,
        held: false,
        done: false,
        dead: false,
      }));
      entries.splice(at, 0, ...fresh);

      const texts = entries.filter((e) => e.spine && label(e.spine) !== "").map((e) => label(e.spine!));
      searcher.learn(texts);
      for (const entry of fresh) {
        // Without a title there is nothing to search: it is added as it is, for the user to type.
        if (label(entry.spine!) !== "") quickQueue.push(entry);
        else settle(entry, null);
      }
      emit();
      pump();
    };

    const events = {
      signal,
      onStage: (next: ShelfReadStage) => {
        if (finished || phase !== "preparing") return;
        stage = next;
        emit();
      },
      onSpines: (spines: { id: string; image?: string }[]) => {
        if (finished) return;
        round += 1;
        // A second list replaces what has no answer yet; the added books stay.
        for (const entry of entries) if (!entry.done) entry.dead = true;
        const kept = entries.filter((e) => e.done);
        const waiting: Entry[] = spines.map((spine) => ({
          id: spine.id,
          group: spine.id,
          round,
          image: spine.image,
          text: "",
          status: "waiting",
          held: false,
          done: false,
          dead: false,
        }));
        entries = [...kept, ...waiting];
        if (phase === "preparing") phase = "running";
        emit();
      },
      onReading: (id: string) => {
        if (finished) return;
        const entry = entries.find((e) => e.round === round && e.group === id && e.status === "waiting");
        if (!entry) return;
        entry.status = "reading";
        emit();
      },
      onUnclear: (id: string) => {
        if (finished) return;
        const entry = entries.find((e) => e.round === round && e.group === id && !e.spine);
        if (!entry) return;
        entry.status = "unclear";
        emit();
      },
      onRead: (id: string, books: DetectedSpine[]) => {
        if (finished) return;
        onRead(id, books);
      },
    };

    if (signal.aborted) {
      stop();
      return;
    }
    signal.addEventListener("abort", stop);

    // A rejection after the stop is the abort the reader was asked for: the stop has already answered.
    new Promise<void>((resolveRead) => resolveRead(read(photo, events))).then(
      () => {
        if (finished) return;
        finishReading();
      },
      (error: unknown) => {
        if (finished) return;
        readerError = { error };
        finishReading();
      }
    );
  });
}
