import { version } from "../../package.json";
import { hub, rest } from "./hub";
import type { ScanTimer } from "./scanTimer";
import type { ShelfScanState } from "./shelfScan";
import type { ShelfReadEvents, ShelfReader } from "./shelfScanTypes";
import type { DetectedSpine, ShelfMatch, ShelfSearcher } from "./shelfSearch";

/**
 * How long each step of a shelf photo takes, sent to `scan_timings` so that the slow steps can be seen on live use.
 * A row holds durations, counts, fixed labels and device facts only: never a title, a text read on a spine, a query,
 * an ISBN, a file name, an error message or a picture.
 */

/** The reader that read the photo: Claude, the networks of the device, or Tesseract. */
export type ScanEngine = "ai" | "models" | "tesseract";

export interface ScanTiming {
  kind: "photo" | "lookup";
  outcome: "done" | "stopped" | "failed";
  engine: ScanEngine | null;
  /** Photos of the batch so far. */
  photos: number;
  spines: number;
  books: number;
  /** Waiting for its turn to be read. */
  queued_ms: number | null;
  /** Download, detection and cut of the photo. */
  prepare_ms: number | null;
  /** Reading the spines. */
  read_ms: number | null;
  /** What is still waited for once every spine is read. */
  search_ms: number | null;
  total_ms: number;
  details: Record<string, unknown>;
}

const whole = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0);
const optional = (value: number | null) => (value === null ? null : whole(value));

/** Records a row. Fire and forget: timing must never disturb scanning, so nothing is thrown and nobody waits for it. */
export function logScanTiming(entry: ScanTiming): void {
  try {
    const user = hub.user;
    if (!user) return;
    const nav = navigator as Navigator & { deviceMemory?: number; connection?: { effectiveType?: string } };
    const device: Record<string, unknown> = {};
    if (nav.hardwareConcurrency) device.cores = nav.hardwareConcurrency;
    if (nav.deviceMemory) device.memory = nav.deviceMemory;
    if (nav.connection?.effectiveType) device.connection = nav.connection.effectiveType;
    rest("/scan_timings", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: {
        kind: entry.kind,
        outcome: entry.outcome,
        engine: entry.engine,
        photos: whole(entry.photos),
        spines: whole(entry.spines),
        books: whole(entry.books),
        queued_ms: optional(entry.queued_ms),
        prepare_ms: optional(entry.prepare_ms),
        read_ms: optional(entry.read_ms),
        search_ms: optional(entry.search_ms),
        total_ms: whole(entry.total_ms),
        details: { ...entry.details, device },
        app_version: version,
        user_agent: navigator.userAgent.slice(0, 300),
      },
    }).catch((error) => console.info("scan timing not saved", error));
  } catch (error) {
    console.info("scan timing not saved", error);
  }
}

/**
 * The reader with its moments: its turn, the download, the detection, the spines, each spine read (from its
 * reading to its first answer), the first book, and the end of the reading. Every event is forwarded unchanged.
 */
export function timeReader(read: ShelfReader, timer: ScanTimer): ShelfReader {
  return async (photo, events) => {
    timer.mark("turn", true);
    const started = new Map<string, number>();
    const answered = new Set<string>();
    /** The first answer on a spine ends its reading: a correction given later is not a second reading. */
    const finish = (id: string) => {
      if (answered.has(id)) return;
      answered.add(id);
      const from = started.get(id);
      if (from !== undefined) timer.add("spine.read", timer.now() - from);
    };
    const forwarded: ShelfReadEvents = {
      ...events,
      onStage: (stage) => {
        if (stage.step === "download") timer.mark("download", true);
        else timer.mark("detect", true);
        events.onStage?.(stage);
      },
      onSpines: (spines) => {
        timer.mark("spines");
        events.onSpines(spines);
      },
      onReading: (id) => {
        started.set(id, timer.now());
        events.onReading?.(id);
      },
      onUnclear: (id) => {
        finish(id);
        events.onUnclear?.(id);
      },
      onRead: (id, books) => {
        finish(id);
        if (books.length > 0) timer.mark("firstRead", true);
        events.onRead(id, books);
      },
      onEngine: (engine) => events.onEngine?.(engine),
    };
    try {
      return await read(photo, forwarded);
    } finally {
      timer.mark("readDone");
    }
  };
}

/** The searcher with its durations: `quick` and `thorough` are timed, and a sure or likely match is a hit. */
export function timeSearcher(searcher: ShelfSearcher, timer: ScanTimer): ShelfSearcher {
  const timed = (span: "quick" | "thorough", run: (spine: DetectedSpine) => Promise<ShelfMatch>) => (spine: DetectedSpine) => {
    const started = timer.now();
    return run(spine).then(
      (match) => {
        timer.add(span, timer.now() - started, match.confidence === "sure" || match.confidence === "likely");
        return match;
      },
      (error: unknown) => {
        timer.add(span, timer.now() - started, false);
        throw error;
      }
    );
  };
  return {
    learn: (texts) => searcher.learn(texts),
    quick: timed("quick", (spine) => searcher.quick(spine)),
    thorough: timed("thorough", (spine) => searcher.thorough(spine)),
  };
}

/** What a finished photo scan adds to its timings: how it ended, which reader read it, and its counts. */
export interface PhotoFacts {
  outcome: ScanTiming["outcome"];
  engine: ScanEngine | null;
  photos: number;
  spines: number;
  books: number;
  statuses: Pick<ShelfScanState, "found" | "likely" | "choose" | "notFound" | "duplicate" | "ignored">;
  /** The page was hidden at some point during the scan (phones slow a hidden page down). */
  hidden: boolean;
}

/** The row of one photo scan, from its marks and spans. A stage whose marks are missing is null. */
export function photoTiming(timer: ScanTimer, facts: PhotoFacts): ScanTiming {
  const end = timer.now();
  const turn = timer.at("turn");
  const spines = timer.at("spines");
  const readDone = timer.at("readDone");
  const between = (from: number | undefined, to: number | undefined) => (from === undefined || to === undefined ? null : whole(to - from));
  const marks = Object.fromEntries(
    ["download", "detect", "firstRead", "firstAdded"].flatMap((name): Array<[string, number]> => {
      const at = timer.at(name);
      return at === undefined ? [] : [[name, whole(at)]];
    })
  );
  const { found, likely, choose, notFound, duplicate, ignored } = facts.statuses;
  return {
    kind: "photo",
    outcome: facts.outcome,
    engine: facts.engine,
    photos: facts.photos,
    spines: facts.spines,
    books: facts.books,
    queued_ms: turn === undefined ? null : whole(turn),
    prepare_ms: between(turn, spines),
    read_ms: between(spines, readDone),
    search_ms: between(readDone, end),
    total_ms: whole(end),
    details: {
      marks,
      spans: timer.spans(),
      statuses: { found, likely, choose, notFound, duplicate, ignored },
      hidden: facts.hidden,
    },
  };
}
