import type { DetectedResult } from "../hooks/useScanBatch";
import { knownWords, pickVolume, preferKnownBook, preferShelfEdition, repairSpine, seriesPublishers, volumeFromNeighbours, type NumberedSpine } from "./shelfContext";
import type { ShelfReadStage, ShelfReader } from "./shelfScanTypes";
import { spineLabel, type DetectedSpine, type ShelfMatch, type ShelfSearcher } from "./shelfSearch";

/**
 * Orchestration of a shelf photo scan: the reader reports spines as it reads them, and each read book is searched
 * at once (quick pass) and added as soon as its answer is good enough. The others get a thorough search while the
 * reader is still going, when a search slot is free. Once the searches are over, the books still without a sure
 * answer get one more try with the words the shelf knows, and then the books that the shelf must settle (the volume
 * or the edition) are settled in photo order, with the books around them. No React here: the page renders the state
 * it receives through onChange.
 */

/** "error": the catalogue refused the last search of the spine and found nothing: the spine is not "not found", it can be searched again. */
export type ShelfItemStatus = "waiting" | "reading" | "unclear" | "searching" | "found" | "likely" | "choose" | "notFound" | "error" | "duplicate" | "stopped";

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
  /** Added with a candidate the app selected itself: the user can change it. Counted apart from the sure ones. */
  likely: number;
  choose: number;
  notFound: number;
  /** Spines whose last search was refused by the catalogue, with nothing found: not added to the batch. */
  errors: number;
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

/** Searches in flight at once: enough to keep the catalogues busy; the catalogue gates limit the requests themselves. */
const SEARCHES = 10;
/** While the reader goes on, one slot stays free for the quick searches of the spines it reads next. */
const THOROUGH_WHILE_READING = SEARCHES - 1;

/** Good enough to add the book at once: a sure answer, or a likely one (the app picked the candidate). */
const conclusive = (match: ShelfMatch | null | undefined) => !!match && (match.confidence === "sure" || (match.confidence === "likely" && !match.askVolume));
/**
 * Left for the end of the scan: the volume of the book is not known (the neighbours tell it), or the series has
 * several editions and the shelf tells which one is used.
 */
const waitsForShelf = (match: ShelfMatch | null | undefined) => {
  if (!match) return false;
  if (match.askVolume) return true;
  const first = match.candidates[0];
  return match.confidence === "likely" && !!first?.series && (first.editions?.length ?? 0) > 0;
};

const OUTCOME: Record<Exclude<DetectedResult, "ignored">, ShelfItemStatus> = {
  added: "found",
  likely: "likely",
  duplicate: "duplicate",
  choose: "choose",
  unmatched: "notFound",
};

/** How much an answer is worth: no answer at all, an answer with no candidate, then the confidence. */
const strength = (match: ShelfMatch | null | undefined) => {
  if (!match) return -1;
  if (match.candidates.length === 0) return 0;
  return { none: 1, unsure: 1, likely: 2, sure: 3 }[match.confidence];
};

/**
 * The better of two answers: the one with a candidate, and the more confident one. The newer answer wins a tie, as
 * the thorough search is the wider one. An answer is never replaced by an empty one.
 */
const better = (current: ShelfMatch | null | undefined, next: ShelfMatch | null) => (strength(next) >= strength(current) ? next : current);

interface Entry {
  id: string;
  /** Spine of the photo this book comes from: a correction replaces the entries of the same spine. */
  group: string;
  /** Number of the reader's latest spine list: entries of an older list are never matched again. */
  round: number;
  image?: string;
  text: string;
  status: ShelfItemStatus;
  /** The book read on the spine (undefined until read). Shown to the user and given to the batch as it is. */
  spine?: DetectedSpine;
  /** The text searched: the spine as read, or the same one with words corrected from the shelf's known words. */
  query?: DetectedSpine;
  /** The spine was checked for misread words before its thorough search: the check is done once per entry. */
  repairChecked: boolean;
  /** Best answer so far (quick or thorough). Used when the entry is settled: never replaced by an empty answer. */
  best?: ShelfMatch | null;
  /** Answer the batch was given: the words and editions of the shelf come from the sure ones. */
  final?: ShelfMatch | null;
  /** Waits for the end of the scan, where it is settled in photo order. */
  held: boolean;
  /** The last search of the spine was refused by the catalogue. */
  refused: boolean;
  /** The one more try given after the searches, with the words known at the end, was done. */
  retried: boolean;
  /** Added to the batch. */
  done: boolean;
  /** Replaced or removed: pending answers for it are ignored. */
  dead: boolean;
}

const label = (spine: DetectedSpine) => spineLabel(spine).trim();

/** The answer of one search, and whether the catalogue refused it. */
interface Outcome {
  match: ShelfMatch | null;
  refused: boolean;
}

/** A search that throws or rejects counts as no answer, and as refused, for the quick pass and the thorough one alike. */
const attempt = (run: () => Promise<ShelfMatch>): Promise<Outcome> =>
  new Promise<ShelfMatch>((resolve) => resolve(run())).then(
    (match) => ({ match, refused: false }),
    () => ({ match: null, refused: true })
  );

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
    let lastTriesStarted = false;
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
      errors: count("error"),
      duplicate: count("duplicate"),
      ignored,
    });
    const emit = () => onChange(snapshot());

    /**
     * The good answers so far: the words the shelf knows, and its publishers, come from them. The books held for their
     * edition count too: the book itself is known.
     */
    const answered = () =>
      entries.flatMap((e) => {
        const answer = e.done ? e.final : e.best;
        return answer && conclusive(answer) ? [answer] : [];
      });

    /** The series and number of each spine, from the book found for it: the reader does not tell a series from a title. */
    const numbering = (): NumberedSpine[] =>
      entries.map((e) => {
        const answer = e.done ? e.final : e.best;
        const book = answer?.candidates[0];
        if (!answer || !book || !(conclusive(answer) || answer.askVolume)) return {};
        return { series: book.series ?? book.title, volume: answer.askVolume ? undefined : book.volume };
      });

    /** Adds the book to the batch with the answer it is given (null: none). The entry leaves the list when ignored. */
    const settle = (entry: Entry, match: ShelfMatch | null) => {
      entry.done = true;
      entry.final = match;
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

    /**
     * The answer a held or interrupted entry is given: a volume the neighbours tell, and the edition the shelf uses.
     * Only what is read so far counts, so the answer is the same whether the scan ends or is stopped.
     */
    /** A refused search that found nothing is an error: the spine is searched again, not given as not found. */
    const markError = (entry: Entry) => {
      entry.done = true;
      entry.final = null;
      entry.status = "error";
      emit();
    };

    /** Settles an entry that has its answer, or marks it an error when its last search was refused and found nothing. */
    const finish = (entry: Entry, publishers: Map<string, string>) => {
      if (entry.refused && !entry.best?.candidates.length) markError(entry);
      else settle(entry, shelfAnswer(entry, publishers));
    };

    const shelfAnswer = (entry: Entry, publishers: Map<string, string>): ShelfMatch | null => {
      let match = entry.best ?? null;
      if (match?.askVolume) {
        const volume = volumeFromNeighbours(numbering(), entries.indexOf(entry));
        if (volume !== undefined) match = pickVolume(match, volume);
      } else if (match) {
        match = preferKnownBook(match, knownWords(answered()));
      }
      return match && match.confidence === "likely" ? preferShelfEdition(match, publishers) : match;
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

    /**
     * Once the searches are over: each book still without a sure answer gets one more quick and thorough search,
     * if the words the shelf knows now correct its spine. Once per entry.
     */
    const lastTries = () => {
      lastTriesStarted = true;
      const known = knownWords(answered());
      for (const entry of entries) {
        if (!entry.held || entry.done || entry.dead || entry.retried || !entry.spine || waitsForShelf(entry.best)) continue;
        entry.retried = true;
        const repaired = repairSpine(entry.spine, known);
        if (repaired === entry.spine) continue;
        entry.query = repaired;
        entry.repairChecked = true;
        entry.held = false;
        quickQueue.push(entry);
      }
    };

    /** The held entries get their answer, in photo order: this is when the volumes and editions are picked. */
    const settleHeld = () => {
      const publishers = seriesPublishers(answered());
      for (const entry of [...entries]) {
        if (entry.held && !entry.done && !entry.dead && entry.spine) finish(entry, publishers);
      }
    };

    /** Settles the entry on its answer, or holds it for the end of the scan when the answer is not good enough yet. */
    const route = (entry: Entry, quick: boolean) => {
      const answer = entry.best ?? null;
      if (conclusive(answer) && !waitsForShelf(answer)) settle(entry, answer);
      else if (quick && !conclusive(answer)) thoroughQueue.push(entry);
      else entry.held = true;
    };

    /**
     * Starts the searches that can start and completes the scan when nothing is left. Quick searches go first:
     * a spine just read takes the next free slot. Thorough searches start when no quick search waits, and while the
     * reader goes on they leave one slot free, so the spines it reads next are not kept waiting.
     */
    const pump = () => {
      if (finished) return;
      // Before its thorough search, a spine with a misread word is searched again with the corrected text, quick first.
      for (const entry of [...thoroughQueue]) {
        if (entry.repairChecked) continue;
        entry.repairChecked = true;
        const repaired = repairSpine(entry.spine!, knownWords(answered()));
        if (repaired === entry.spine) continue;
        thoroughQueue.splice(thoroughQueue.indexOf(entry), 1);
        entry.query = repaired;
        quickQueue.push(entry);
      }
      while (quickRunning + thoroughRunning < SEARCHES && quickQueue.length > 0) {
        const entry = quickQueue.shift()!;
        if (entry.dead) continue;
        quickRunning += 1;
        void attempt(() => searcher.quick(entry.query!)).then(({ match, refused }) => {
          quickRunning -= 1;
          if (!finished && !entry.dead) {
            entry.best = better(entry.best, match);
            entry.refused = refused;
            route(entry, true);
          }
          pump();
        });
      }
      const thoroughSlots = readerDone ? SEARCHES : THOROUGH_WHILE_READING;
      while (quickQueue.length === 0 && thoroughRunning < thoroughSlots && quickRunning + thoroughRunning < SEARCHES && thoroughQueue.length > 0) {
        const entry = thoroughQueue.shift()!;
        if (entry.dead) continue;
        thoroughRunning += 1;
        void attempt(() => searcher.thorough(entry.query!)).then(({ match, refused }) => {
          thoroughRunning -= 1;
          if (!finished && !entry.dead) {
            entry.best = better(entry.best, match);
            entry.refused = refused;
            route(entry, false);
          }
          pump();
        });
      }
      if (!readerDone || quickRunning > 0 || quickQueue.length > 0 || thoroughRunning > 0 || thoroughQueue.length > 0) return;
      // Every search is over: one last try for the books still unsure, then the held ones are settled.
      if (!lastTriesStarted) {
        lastTries();
        pump();
        return;
      }
      settleHeld();
      complete();
    };

    /** The reader has finished, with or without an error: the searches still running are completed, then the scan too. */
    const finishReading = () => {
      readerDone = true;
      markUnread();
      pump();
    };

    /** The user stopped: what was read is added at once with the answer it has, the rest is marked stopped. */
    const stop = () => {
      if (finished) return;
      finished = true;
      const publishers = seriesPublishers(answered());
      for (const entry of [...entries]) if (entry.spine && !entry.done) finish(entry, publishers);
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
        query: spine,
        repairChecked: false,
        held: false,
        refused: false,
        retried: false,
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
          repairChecked: false,
          held: false,
          refused: false,
          retried: false,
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
