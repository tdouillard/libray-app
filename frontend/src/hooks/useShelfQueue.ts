import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nContext";
import { AiError, readShelfWithAi } from "../services/shelfAi";
import { adviceFor, inspectPhoto, type PhotoLook } from "../services/photoQuality";
import { readShelfOnDevice } from "../services/shelfDeviceReader";
import { scanShelf, type ShelfItemStatus, type ShelfScanState } from "../services/shelfScan";
import type { ShelfReader } from "../services/shelfScanTypes";
import { sharedCatalogueGates, type CatalogueGates } from "../services/catalogueGate";
import { createShelfSearcher, type DetectedSpine, type ShelfMatch } from "../services/shelfSearch";
import { logError } from "../services/errorLogs";
import { createScanTimer } from "../services/scanTimer";
import { logScanTiming, photoTiming, timeReader, timeSearcher, type ScanEngine } from "../services/scanTimings";
import {
  deletePhotos,
  listPhotos,
  readPhotoFile,
  savePhoto,
  storeAvailable,
  updatePhoto,
  type PhotoRef,
  type PhotoStatus,
  type ScanPhoto,
} from "../services/scanStore";
import type { BookKind } from "../types";
import type { DetectedResult } from "./useScanBatch";

/**
 * The shelf photos of the batch page. Every photo is scanned from the moment it is picked, so its searches never
 * wait for the other photos. Only the reading takes turns, one photo at a time: the reader keeps the processor
 * for one photo, and the photos come out in the order they were picked. Each photo is kept in the store before it
 * is read, so a reload does not lose it: the photos not finished are read again when the page asks (resume).
 */

export type ShelfTotals = Record<DetectedResult, number>;

export interface ShelfPhoto {
  /** The id of the photo in the store. */
  id: string;
  /** The lot of the photo: the photos picked while nothing was busy start a new one. */
  lot: number;
  /** Number of the photo in its lot, from 1. */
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
  id: string;
  lot: number;
  n: number;
  kind: BookKind;
  useAi: boolean;
  /** The file as picked. A resumed photo has none: its file is loaded when its turn comes, and dropped after it. */
  file: File | null;
  /** Whether the store kept the photo. Its status is written once this has answered. */
  stored: Promise<boolean>;
  controller: AbortController;
  /** Stopped by the user, not by leaving the page: the photo is then recorded as stopped. */
  stopped: boolean;
  /** What this photo added, by answer. */
  counts: ShelfTotals;
  /** How the photo looks, measured once in the turn of its first reader. */
  look?: PhotoLook;
  /** Type and size of the file, once read: for the error log. */
  info?: { type: string; bytes: number };
}

interface ShelfQueueOptions {
  /** The account the photos belong to: the store keeps them for it. */
  owner: string | null;
  /** Adds one spine to the batch, as the kind picked when its photo was taken, and says which photo it comes from. */
  addDetected: (spine: DetectedSpine, kind: BookKind, match: ShelfMatch | null, photo: PhotoRef) => DetectedResult;
  /** Called once, when every photo of the batch is over. */
  onIdle: (totals: ShelfTotals, photos: number) => void;
  /** Called just before a photo is recorded as done, failed or stopped: the page writes its books first. */
  beforeDone?: () => void;
  /** The photos the books of the batch still show: their numbers are never given to another photo, even once removed. */
  usedPhotos?: () => PhotoRef[];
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

/** The photo cannot be read: its file is no longer on the device. */
class MissingPhoto extends Error {}

const maxOf = (values: number[]) => values.reduce((top, value) => Math.max(top, value), 0);

const byLotThenN = (a: ScanPhoto, b: ScanPhoto) => a.lot - b.lot || a.n - b.n;

/** The panel of a photo that is about to be scanned. */
const panelOf = (job: Job): ShelfPhoto => ({
  id: job.id,
  lot: job.lot,
  n: job.n,
  state: NO_SPINES,
  reader: job.useAi ? "ai" : "device",
  queued: true,
  reading: false,
  over: false,
});

/** A photo ready to be scanned: nothing is read yet. */
const newJob = (photo: Pick<ScanPhoto, "id" | "lot" | "n" | "kind">, useAi: boolean, file: File | null, stored: Promise<boolean>): Job => ({
  id: photo.id,
  lot: photo.lot,
  n: photo.n,
  kind: photo.kind,
  useAi,
  file,
  stored,
  controller: new AbortController(),
  stopped: false,
  counts: emptyTotals(),
});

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

export function useShelfQueue({ owner, addDetected, onIdle, beforeDone, usedPhotos }: ShelfQueueOptions) {
  const { t } = useI18n();
  const [photos, setPhotos] = useState<ShelfPhoto[]>([]);
  const [kept, setKept] = useState<ScanPhoto[]>([]);
  const [notKept, setNotKept] = useState(false);
  const [turns] = useState(createReadingTurn);
  // One set of catalogue limits for the app: the photos read together share them, and the typed search and the
  // ISBN lookups share the BnF with them.
  const [gates] = useState<CatalogueGates>(sharedCatalogueGates);
  // The latest callbacks: a photo still going uses the ones of the current page.
  const addRef = useRef(addDetected);
  addRef.current = addDetected;
  const idleRef = useRef(onIdle);
  idleRef.current = onIdle;
  const beforeRef = useRef(beforeDone);
  beforeRef.current = beforeDone;
  const usedRef = useRef(usedPhotos);
  usedRef.current = usedPhotos;
  const tRef = useRef(t);
  tRef.current = t;
  const alive = useRef(false);
  const jobs = useRef(new Map<string, Job>());
  const batch = useRef({ photos: 0, totals: emptyTotals(), lot: 0 });
  // Every photo known, from the store and from this session: the numbering reads it, and `kept` shows it.
  const known = useRef(new Map<string, ScanPhoto>());
  // The photos the store could not keep: their file stays here, for loadFile.
  const unsaved = useRef(new Map<string, File>());
  // Numbering waits for the list of the store: enqueue and resume wait for `loading` while `loaded` is false.
  const loaded = useRef(false);
  const loading = useRef<Promise<void> | null>(null);
  // The account the list was asked for: StrictMode runs the effects twice, and the list is asked once.
  const loadedFor = useRef<string | null | undefined>(undefined);

  /** Shows what is known. Nothing is set once the page is left. */
  const publish = () => {
    if (!alive.current) return;
    setKept([...known.current.values()].sort(byLotThenN));
  };

  const patchKnown = (id: string, change: Partial<ScanPhoto>) => {
    const photo = known.current.get(id);
    if (!photo) return;
    known.current.set(id, { ...photo, ...change });
    publish();
  };

  /** The photos of the account, from the store. Without a store there is nothing to ask: enqueue is then at once. */
  const load = (account: string | null) => {
    if (!storeAvailable()) {
      loaded.current = true;
      return;
    }
    loaded.current = false;
    loading.current = (async () => {
      try {
        const list = await listPhotos(account);
        for (const photo of list) if (!known.current.has(photo.id)) known.current.set(photo.id, photo);
        publish();
      } catch (error) {
        console.error(error);
      } finally {
        loaded.current = true;
      }
    })();
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      for (const job of jobs.current.values()) job.controller.abort();
    };
  }, []);

  useEffect(() => {
    if (loadedFor.current === owner) return;
    loadedFor.current = owner;
    load(owner);
  }, [owner]);

  const update = (id: string, change: Partial<ShelfPhoto>) => {
    if (!alive.current) return;
    setPhotos((list) => list.map((photo) => (photo.id === id ? { ...photo, ...change } : photo)));
  };

  /** The page writes its books first. A failure keeps the photo as it was (pending: it can be resumed). */
  const writeBooks = () => {
    try {
      beforeRef.current?.();
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  };

  /** Records a status: in `kept` at once, in the store once the store has the photo. */
  const record = (job: Job, status: PhotoStatus) => {
    patchKnown(job.id, { status });
    void job.stored.then(() => updatePhoto(job.id, { status }));
  };

  /** The file of a photo: the one picked, else the one the store keeps (or the memory of an unsaved one). */
  const loadFile = async (id: string): Promise<File | null> =>
    unsaved.current.get(id) ?? jobs.current.get(id)?.file ?? (await readPhotoFile(id));

  const fileOf = async (job: Job): Promise<File | null> => {
    if (job.file) return job.file;
    await job.stored;
    return loadFile(job.id);
  };

  /** Measures the photo once, while no other photo is read. Never for a photo that is stopped. */
  const lookAt = async (job: Job, file: File) => {
    if (job.look || job.controller.signal.aborted) return;
    const look = await inspectPhoto(file);
    job.look = look;
    if (!look.thumb || !alive.current) return;
    patchKnown(job.id, { thumb: look.thumb });
    void job.stored.then(() => updatePhoto(job.id, { thumb: look.thumb }));
  };

  /** Each run of a reader (Claude, the device, the fallback) waits for its turn. The turn goes back when the reader is done. */
  const takeTurn =
    (job: Job, read: ShelfReader): ShelfReader =>
    async (_photo, events) => {
      update(job.id, { queued: true });
      await turns.acquire(job.controller.signal);
      try {
        // Stopped just as the turn came: the reader is not started.
        if (job.controller.signal.aborted) throw abortError();
        update(job.id, { queued: false, reading: true });
        // The file is loaded here, not before: a photo waiting for its turn holds no picture in memory.
        const file = await fileOf(job);
        if (job.controller.signal.aborted) throw abortError();
        if (!file) throw new MissingPhoto();
        job.info = { type: file.type, bytes: file.size };
        try {
          return await read(file, events);
        } finally {
          await lookAt(job, file);
        }
      } finally {
        // The file is let go with the turn: the searches of this photo do not hold the picture.
        job.file = null;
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
    // Whether the page was hidden at some point: phones slow a hidden page down.
    let hidden = document.visibilityState === "hidden";
    const onVisibility = () => {
      if (document.visibilityState === "hidden") hidden = true;
    };
    document.addEventListener("visibilitychange", onVisibility);
    const add = (spine: DetectedSpine, match: ShelfMatch | null): DetectedResult => {
      const result = addRef.current(spine, job.kind, match, { id, lot: job.lot, n: job.n });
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
        // The reader gets the file in its turn (see takeTurn): until then scanShelf is given an empty Blob.
        photo: new Blob(),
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
      // The advice waits for nothing: the photo was measured in its turn. A photo that was stopped says nothing.
      if (!signal.aborted && latest) {
        const advice = adviceFor({ blurry: job.look?.blurry ?? false, spines: latest.total, titled: titledCount(latest) });
        if (advice) update(id, { advice });
      }
    } catch (error) {
      failed = true;
      if (error instanceof MissingPhoto) {
        update(id, { error: tRef.current("scan.photos.missing") });
      } else {
        console.error(error);
        logError("shelf-photo", error, {
          engine,
          useAi: job.useAi,
          photo: { type: job.info?.type, bytes: job.info?.bytes, lot: job.lot, n: job.n },
          phase: latest?.phase,
          stage: latest?.stage?.step,
          spines: latest?.total,
          read: latest?.read,
          counts: job.counts,
          ms: Math.round(timer.now()),
          hidden,
        });
        update(id, { error: tRef.current("scan.shelf.failed", { error: error instanceof Error ? error.message : String(error) }) });
      }
    } finally {
      document.removeEventListener("visibilitychange", onVisibility);
      update(id, { over: true, queued: false, reading: false });
      jobs.current.delete(id);
      logTiming();
      // Leaving the page writes nothing: the photo stays pending, and can be resumed. A stopped photo is recorded as
      // stopped; the others as failed or done.
      if (alive.current) {
        const outcome: PhotoStatus | null = signal.aborted ? (job.stopped ? "stopped" : null) : failed ? "failed" : "done";
        if (outcome && writeBooks()) record(job, outcome);
      }
      if (jobs.current.size === 0 && alive.current) idleRef.current({ ...batch.current.totals }, batch.current.photos);
    }
  };

  /** Every photo whose number is taken: the known ones, and the ones the books still show. */
  const numbered = (): Array<Pick<PhotoRef, "lot" | "n">> => [...known.current.values(), ...(usedRef.current?.() ?? [])];

  const nextLot = () => 1 + maxOf(numbered().map((photo) => photo.lot));

  const nextN = (lot: number) => 1 + maxOf(numbered().filter((photo) => photo.lot === lot).map((photo) => photo.n));

  /** Starts a run of photos: the totals and the count restart, the lot is the one the photos go to. */
  const startRun = (lot: number) => {
    batch.current = { photos: 0, totals: emptyTotals(), lot };
  };

  /** A photo the store could not keep: its file is kept here, and the page is told. */
  const keepUnsaved = (id: string, file: File) => {
    unsaved.current.set(id, file);
    if (alive.current) setNotKept(true);
  };

  /** Takes photos: all of them are scanned at once. When nothing is busy, the finished photos make way and a new lot starts. */
  const enqueue = (files: File[], { kind, useAi }: { kind: BookKind; useAi: boolean }) => {
    if (files.length === 0 || !alive.current) return;
    if (!loaded.current) {
      void loading.current?.then(() => enqueue(files, { kind, useAi }));
      return;
    }
    const idle = jobs.current.size === 0;
    if (idle) startRun(nextLot());
    const { lot } = batch.current;
    const fresh = files.map((file) => {
      batch.current.photos += 1;
      const entry: ScanPhoto = {
        id: crypto.randomUUID(),
        lot,
        n: nextN(lot),
        name: file.name,
        kind,
        status: "pending",
        addedAt: Date.now(),
      };
      known.current.set(entry.id, entry);
      // Not waited for: the photo is read at once, and the store answers when it has kept it.
      const stored = savePhoto(owner, entry, file).then((saved) => {
        if (!saved) keepUnsaved(entry.id, file);
        return saved;
      });
      return newJob(entry, useAi, file, stored);
    });
    for (const job of fresh) jobs.current.set(job.id, job);
    setPhotos((list) => [...(idle ? [] : list), ...fresh.map(panelOf)]);
    publish();
    for (const job of fresh) void scanJob(job);
  };

  /**
   * Reads the known photos again (or for the first time): the ones not finished after a reload. Their lot, number and
   * kind are kept. A photo already being scanned, or unknown, is left alone.
   */
  const resume = (ids: string[], { useAi }: { useAi: boolean }) => {
    if (!alive.current) return;
    if (!loaded.current) {
      void loading.current?.then(() => resume(ids, { useAi }));
      return;
    }
    const picked = [...new Set(ids)].flatMap((id) => {
      const photo = known.current.get(id);
      return photo && !jobs.current.has(id) ? [photo] : [];
    });
    if (picked.length === 0) return;
    const idle = jobs.current.size === 0;
    if (idle) startRun(maxOf(picked.map((photo) => photo.lot)));
    const fresh = picked.map((photo) => {
      batch.current.photos += 1;
      // Its file is not here yet: it is loaded when its turn comes.
      const job = newJob(photo, useAi, null, Promise.resolve(true));
      record(job, "pending");
      return job;
    });
    for (const job of fresh) jobs.current.set(job.id, job);
    const again = new Set(fresh.map((job) => job.id));
    setPhotos((list) => [...(idle ? [] : list.filter((panel) => !again.has(panel.id))), ...fresh.map(panelOf)]);
    publish();
    for (const job of fresh) void scanJob(job);
  };

  const stop = (id: string) => {
    const job = jobs.current.get(id);
    if (!job) return;
    job.stopped = true;
    job.controller.abort();
  };

  /** Removes a finished photo from the list. */
  const close = (id: string) => {
    if (!alive.current) return;
    setPhotos((list) => list.filter((photo) => photo.id !== id || !photo.over));
  };

  /** Removes photos from the list, the panels and the store. The photos being scanned are left alone. */
  const forget = (ids: string[]) => {
    if (!alive.current) return;
    const gone = [...new Set(ids)].filter((id) => !jobs.current.has(id));
    if (gone.length === 0) return;
    const removed = new Set(gone);
    for (const id of gone) {
      known.current.delete(id);
      unsaved.current.delete(id);
    }
    setPhotos((list) => list.filter((panel) => !removed.has(panel.id)));
    publish();
    void deletePhotos(gone);
  };

  /** The photos of a lot: the highest number known for it. */
  const totalOf = (lot: number) => maxOf(kept.filter((photo) => photo.lot === lot).map((photo) => photo.n));

  return {
    photos,
    totalOf,
    busy: photos.some((photo) => !photo.over),
    enqueue,
    stop,
    close,
    kept,
    notKept,
    resume,
    forget,
    loadFile,
  };
}
