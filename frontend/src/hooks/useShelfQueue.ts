import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nContext";
import { AiError, readShelfWithAi } from "../services/shelfAi";
import { adviceFor, isBlurry } from "../services/photoQuality";
import { readShelfOnDevice } from "../services/shelfDeviceReader";
import { scanShelf, type ShelfItemStatus, type ShelfScanState } from "../services/shelfScan";
import type { ShelfReader } from "../services/shelfScanTypes";
import { sharedCatalogueGates, type CatalogueGates } from "../services/catalogueGate";
import { createShelfSearcher, type DetectedSpine, type ShelfMatch } from "../services/shelfSearch";
import { logError } from "../services/errorLogs";
import { createScanTimer } from "../services/scanTimer";
import { logScanTiming, photoTiming, timeReader, timeSearcher, type ScanEngine } from "../services/scanTimings";
import type { BookKind } from "../types";
import type { DetectedResult } from "./useScanBatch";

/**
 * The shelf photos of the batch page. Every photo is scanned from the moment it is picked, so its searches never
 * wait for the other photos. Only the reading takes turns, one photo at a time: the reader keeps the processor
 * for one photo, and the photos come out in the order they were picked.
 */

export type ShelfTotals = Record<DetectedResult, number>;

export interface ShelfPhoto {
  id: number;
  /** Number in the batch, from 1. */
  n: number;
  state: ShelfScanState;
  reader: "ai" | "device";
  /** Waiting for its turn to be read. */
  queued: boolean;
  /** Being read now. */
  reading: boolean;
  /** Searches over, or stopped. */
  over: boolean;
  /** Said once, with its panel: the reader changed, or nothing was found. */
  notice?: string;
  /** Said once the photo is over, under its notice: it is blurry, or holds too many books to be read well. */
  advice?: "blurry" | "tooMany";
  /** The scan failed. */
  error?: string;
}

interface Job {
  id: number;
  n: number;
  file: File;
  kind: BookKind;
  useAi: boolean;
  controller: AbortController;
  /** What this photo added, by answer. */
  counts: ShelfTotals;
}

interface ShelfQueueOptions {
  /** Adds one spine to the batch, as the kind picked when its photo was taken. */
  addDetected: (spine: DetectedSpine, kind: BookKind, match: ShelfMatch | null) => DetectedResult;
  /** Called once, when every photo of the batch is over. */
  onIdle: (totals: ShelfTotals, photos: number) => void;
}

const NO_SPINES: ShelfScanState = {
  phase: "preparing",
  items: [],
  total: 0,
  read: 0,
  searched: 0,
  found: 0,
  likely: 0,
  choose: 0,
  notFound: 0,
  errors: 0,
  duplicate: 0,
  ignored: 0,
};

const emptyTotals = (): ShelfTotals => ({ added: 0, likely: 0, duplicate: 0, choose: 0, unmatched: 0, ignored: 0 });

/** The spines whose text is a real title: their book is found, to choose, or already in the batch. */
const TITLED: ShelfItemStatus[] = ["found", "likely", "choose", "duplicate"];

/** How many spines of a photo have a real title (the others: not found, unclear, or not read). */
export const titledCount = (state: ShelfScanState) => state.items.filter((item) => TITLED.includes(item.status)).length;

const abortError = () => new DOMException("The scan was stopped.", "AbortError");

/**
 * Says what is wrong with a photo, once it is over. The blur was measured while the photo was scanned; a photo
 * that was stopped says nothing, as its spines were not all read.
 */
async function adviseOn(id: number, blurry: Promise<boolean>, state: ShelfScanState, update: (id: number, change: Partial<ShelfPhoto>) => void) {
  const advice = adviceFor({ blurry: await blurry, spines: state.total, titled: titledCount(state) });
  if (advice) update(id, { advice });
}

/** One reader at a time, in the order the photos asked for it. */
function createReadingTurn() {
  let busy = false;
  const waiting: Array<() => void> = [];
  return {
    /** Resolves when it is this photo's turn; rejects when the photo is stopped before that. */
    acquire(signal: AbortSignal): Promise<void> {
      if (signal.aborted) return Promise.reject(abortError());
      if (!busy) {
        busy = true;
        return Promise.resolve();
      }
      return new Promise<void>((resolve, reject) => {
        const grant = () => {
          signal.removeEventListener("abort", cancel);
          resolve();
        };
        // A stopped photo leaves the line, so it never holds up the photos behind it.
        const cancel = () => {
          waiting.splice(waiting.indexOf(grant), 1);
          reject(abortError());
        };
        waiting.push(grant);
        signal.addEventListener("abort", cancel, { once: true });
      });
    },
    release() {
      // The turn goes straight to the next photo in line.
      const next = waiting.shift();
      if (next) next();
      else busy = false;
    },
  };
}

export function useShelfQueue({ addDetected, onIdle }: ShelfQueueOptions) {
  const { t } = useI18n();
  const [photos, setPhotos] = useState<ShelfPhoto[]>([]);
  const [total, setTotal] = useState(0);
  const [turns] = useState(createReadingTurn);
  // One set of catalogue limits for the app: the photos read together share them, and the typed search and the
  // ISBN lookups share the BnF with them.
  const [gates] = useState<CatalogueGates>(sharedCatalogueGates);
  // The latest callbacks: a photo still going uses the ones of the current page.
  const addRef = useRef(addDetected);
  addRef.current = addDetected;
  const idleRef = useRef(onIdle);
  idleRef.current = onIdle;
  const tRef = useRef(t);
  tRef.current = t;
  const alive = useRef(false);
  const jobs = useRef(new Map<number, Job>());
  const batch = useRef({ photos: 0, totals: emptyTotals() });
  const lastId = useRef(0);

  // Leaving the page stops every photo, and nothing is set afterwards. StrictMode runs this effect twice in
  // development: alive is set back on the second run.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      for (const job of jobs.current.values()) job.controller.abort();
    };
  }, []);

  const update = (id: number, change: Partial<ShelfPhoto>) => {
    if (!alive.current) return;
    setPhotos((list) => list.map((photo) => (photo.id === id ? { ...photo, ...change } : photo)));
  };

  /** Each run of a reader (Claude, the device, the fallback) waits for its turn. The turn goes back when the reader is done. */
  const takeTurn =
    (job: Job, read: ShelfReader): ShelfReader =>
    async (photo, events) => {
      update(job.id, { queued: true });
      await turns.acquire(job.controller.signal);
      try {
        // Stopped just as the turn came: the reader is not started.
        if (job.controller.signal.aborted) throw abortError();
        update(job.id, { queued: false, reading: true });
        return await read(photo, events);
      } finally {
        turns.release();
        update(job.id, { queued: false, reading: false });
      }
    };

  const scanJob = async (job: Job) => {
    const { id, controller } = job;
    const { signal } = controller;
    // Timed from the moment the photo is picked, and logged once it is over (see scanTimings.ts).
    const timer = createScanTimer();
    const searcher = timeSearcher(createShelfSearcher(signal, gates, timer), timer);
    // Measured alongside the scan, never awaited before it: the advice waits for it at the end.
    const blurry = isBlurry(job.file);
    // Whether the page was hidden at some point: phones slow a hidden page down.
    let hidden = document.visibilityState === "hidden";
    const onVisibility = () => {
      if (document.visibilityState === "hidden") hidden = true;
    };
    document.addEventListener("visibilitychange", onVisibility);
    const add = (spine: DetectedSpine, match: ShelfMatch | null): DetectedResult => {
      const result = addRef.current(spine, job.kind, match);
      job.counts[result] += 1;
      batch.current.totals[result] += 1;
      if (result === "added" || result === "likely" || result === "choose") timer.mark("firstAdded", true);
      return result;
    };
    let latest = null as ShelfScanState | null;
    let failed = false;
    // Claude answers with its spines; the device says which of its readers it starts.
    let engine = null as ScanEngine | null;
    const reading = (read: ShelfReader, claude: boolean): ShelfReader => (photo, events) =>
      read(photo, {
        ...events,
        onSpines: (list) => {
          if (claude) engine = "ai";
          events.onSpines(list);
        },
        onEngine: (name) => {
          engine = name;
          events.onEngine?.(name);
        },
      });
    /** One row for the photo, once it is over. Nothing for a photo stopped before its reading started. */
    const logTiming = () => {
      try {
        if (timer.at("turn") === undefined) return;
        const state = latest ?? NO_SPINES;
        logScanTiming(
          photoTiming(timer, {
            outcome: signal.aborted ? "stopped" : failed ? "failed" : "done",
            engine,
            photos: batch.current.photos,
            spines: state.total + state.ignored,
            books: job.counts.added + job.counts.likely + job.counts.choose,
            statuses: state,
            hidden,
          })
        );
      } catch (error) {
        console.info("scan timing not saved", error);
      }
    };
    const scan = (read: ShelfReader, claude: boolean) =>
      scanShelf({
        photo: job.file,
        // The reader is timed inside the turn: its timings start when its reading really does.
        read: takeTurn(job, timeReader(reading(read, claude), timer)),
        searcher,
        add,
        signal,
        onChange: (state) => {
          latest = state;
          update(id, { state });
        },
      });

    try {
      try {
        await scan(job.useAi ? readShelfWithAi : readShelfOnDevice, job.useAi);
      } catch (error) {
        // Claude failed before anything was read: the device reads the photo instead.
        if (!job.useAi || !(error instanceof AiError) || signal.aborted || (latest?.read ?? 0) > 0) throw error;
        logError("shelf-ai", error);
        update(id, { reader: "device", notice: `${tRef.current(`ai.error.${error.code}`)} ${tRef.current("scan.progress.fallback")}` });
        await scan(readShelfOnDevice, false);
      }
      const found = job.counts.added + job.counts.likely + job.counts.choose + job.counts.unmatched + job.counts.duplicate;
      // Stopped before anything was read: nothing is wrong with the photo.
      if (found === 0 && !signal.aborted) update(id, { notice: tRef.current("scan.shelf.none") });
      if (!signal.aborted && latest) void adviseOn(id, blurry, latest, update);
    } catch (error) {
      failed = true;
      console.error(error);
      logError("shelf-photo", error, {
        engine,
        useAi: job.useAi,
        photo: { type: job.file.type, bytes: job.file.size, n: job.n },
        phase: latest?.phase,
        stage: latest?.stage?.step,
        spines: latest?.total,
        read: latest?.read,
        counts: job.counts,
        ms: Math.round(timer.now()),
        hidden,
      });
      update(id, { error: tRef.current("scan.shelf.failed", { error: error instanceof Error ? error.message : String(error) }) });
    } finally {
      document.removeEventListener("visibilitychange", onVisibility);
      update(id, { over: true, queued: false, reading: false });
      jobs.current.delete(id);
      logTiming();
      if (jobs.current.size === 0 && alive.current) idleRef.current({ ...batch.current.totals }, batch.current.photos);
    }
  };

  /** Takes photos: all of them are scanned at once. When nothing is busy, the finished photos make way and numbering restarts. */
  const enqueue = (files: File[], { kind, useAi }: { kind: BookKind; useAi: boolean }) => {
    if (files.length === 0 || !alive.current) return;
    const idle = jobs.current.size === 0;
    if (idle) batch.current = { photos: 0, totals: emptyTotals() };
    const fresh: Job[] = files.map((file) => {
      batch.current.photos += 1;
      return {
        id: ++lastId.current,
        n: batch.current.photos,
        file,
        kind,
        useAi,
        controller: new AbortController(),
        counts: emptyTotals(),
      };
    });
    for (const job of fresh) jobs.current.set(job.id, job);
    const entries = fresh.map(
      (job): ShelfPhoto => ({
        id: job.id,
        n: job.n,
        state: NO_SPINES,
        reader: job.useAi ? "ai" : "device",
        queued: true,
        reading: false,
        over: false,
      })
    );
    setPhotos((list) => [...(idle ? [] : list), ...entries]);
    setTotal(batch.current.photos);
    for (const job of fresh) void scanJob(job);
  };

  const stop = (id: number) => jobs.current.get(id)?.controller.abort();

  /** Removes a finished photo from the list. */
  const close = (id: number) => {
    if (!alive.current) return;
    setPhotos((list) => list.filter((photo) => photo.id !== id || !photo.over));
  };

  return { photos, total, busy: photos.some((photo) => !photo.over), enqueue, stop, close };
}
