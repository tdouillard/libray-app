/**
 * The limits on the catalogue requests of the app. The BnF gate is shared by everything that asks the BnF (the typed
 * search, the ISBN lookups, the shelf photos), so that they do not add up to more requests than the BnF takes. When it
 * refuses a request with 429 or 503, that is a wait, not an answer: every new request to the BnF pauses for a back-off,
 * and the refused one is asked again. A stopped search gives its slots back like any other task.
 */
import { abortError, type WaitHint } from "./catalogueError";

/** The BnF answers ten requests at once about as fast as four: more would only queue at the catalogue. */
export const BNF_PARALLEL = 10;
/** After a wait or an overload, this many run at once; one more is added every BNF_RECOVER_MS, up to BNF_PARALLEL. */
export const BNF_WAITED = 4;
export const BNF_RECOVER_MS = 10000;
/** The back-off after a refusal: WAIT_FIRST_MS, doubled at each refusal in a row up to WAIT_MAX_MS, with jitter. */
export const WAIT_FIRST_MS = 5000;
export const WAIT_MAX_MS = 30000;
export const WAIT_JITTER = 0.2;
/** A Retry-After of the catalogue is kept up to this long. */
export const WAIT_RETRY_AFTER_MAX_MS = 60000;
/** A refused request is asked again this many times, then it counts as a failure. */
export const WAIT_RETRIES = 3;
export const OPEN_LIBRARY_PARALLEL = 2;
/** IdRef (the authority file of authors) answers slowly, about two seconds: two at a time. */
export const IDREF_PARALLEL = 2;
/** The typed search goes first: someone is waiting for it. The ISBN lookups come with the quick searches. */
export const TYPED_PRIORITY = -1;
export const LOOKUP_PRIORITY = 0;

/** Options of one task: its priority, the scan's signal (an abort is at once, also while the task waits), and the refusals that mean "wait". */
export interface RunOptions {
  priority?: number;
  signal?: AbortSignal;
  /** The wait a refusal asks for, or undefined when the error is a plain failure. */
  waitFor?: (error: unknown) => WaitHint | undefined;
}

/**
 * Runs a task when a slot is free. Waiting tasks of a lower priority number go first (typed search: -1, ISBN lookups
 * and quick searches: 0, thorough searches: 1), and tasks of one priority go in line.
 */
export interface Gate {
  <T>(task: () => Promise<T>, priority?: number, options?: RunOptions): Promise<T>;
  /** The catalogue is slow or overloaded: fewer tasks run at once for a while. Tasks already running are not stopped. */
  slowDown(): void;
}

export interface CatalogueGates {
  bnf: Gate;
  openLibrary: Gate;
  idref: Gate;
}

interface Waiting {
  priority: number;
  start: () => void;
}

/** `slow`: the limit after a slow-down or a wait, and how often one more task may run (up to `limit` again). */
export function createGate(limit: number, slow?: { limit: number; recoverMs: number }): Gate {
  let current = limit;
  let running = 0;
  let recover: ReturnType<typeof setTimeout> | undefined;
  let resume: ReturnType<typeof setTimeout> | undefined;
  /** No task starts before this time: the back-off after a refusal. */
  let pausedUntil = 0;
  /** Refusals in a row, outside a pause: the back-off doubles with each of them. Reset by an answer. */
  let refusals = 0;
  const waiting: Waiting[] = [];

  /** Starts the waiting tasks while slots are free and no pause is on: the lowest priority first, then the first in line. */
  const pump = () => {
    if (Date.now() < pausedUntil) {
      if (!resume) {
        resume = setTimeout(() => {
          resume = undefined;
          pump();
        }, pausedUntil - Date.now());
      }
      return;
    }
    while (running < current && waiting.length > 0) {
      let next = 0;
      for (let i = 1; i < waiting.length; i += 1) if (waiting[i].priority < waiting[next].priority) next = i;
      running += 1;
      waiting.splice(next, 1)[0].start();
    }
  };

  const scheduleRecover = () => {
    if (!slow) return;
    recover = setTimeout(() => {
      if (current < limit) {
        current += 1;
        pump();
        scheduleRecover();
      } else {
        recover = undefined;
      }
    }, slow.recoverMs);
  };

  const slowDown = () => {
    if (!slow) return;
    current = Math.min(current, slow.limit);
    clearTimeout(recover);
    scheduleRecover();
  };

  /** A refusal: no task starts for the back-off (the Retry-After of the catalogue when it gives one). */
  const pauseFor = (hint: WaitHint) => {
    const now = Date.now();
    // Refusals that come while a pause is on belong to the same back-off: only the first one doubles it.
    if (now >= pausedUntil) refusals += 1;
    const backoff = Math.min(WAIT_MAX_MS, WAIT_FIRST_MS * 2 ** (refusals - 1)) * (1 + (Math.random() * 2 - 1) * WAIT_JITTER);
    const delay = hint.retryAfterMs !== undefined ? Math.min(hint.retryAfterMs, WAIT_RETRY_AFTER_MAX_MS) : backoff;
    pausedUntil = Math.max(pausedUntil, now + delay);
    slowDown();
    pump();
  };

  /** Waits for a slot, and for the pause to be over. Rejects at once when the scan is aborted, also while it waits. */
  const admit = (priority: number, signal?: AbortSignal) =>
    new Promise<void>((start, reject) => {
      if (signal?.aborted) {
        reject(abortError());
        return;
      }
      const item: Waiting = {
        priority,
        start: () => {
          signal?.removeEventListener("abort", stop);
          start();
        },
      };
      const stop = () => {
        const at = waiting.indexOf(item);
        if (at >= 0) waiting.splice(at, 1);
        reject(abortError());
      };
      signal?.addEventListener("abort", stop, { once: true });
      waiting.push(item);
      pump();
    });

  const run = async <T>(task: () => Promise<T>, priority = 0, options: RunOptions = {}): Promise<T> => {
    const { signal, waitFor } = options;
    let retries = 0;
    for (;;) {
      await admit(priority, signal);
      try {
        const value = await task();
        if (Date.now() >= pausedUntil) refusals = 0;
        return value;
      } catch (error) {
        const hint = waitFor?.(error);
        if (!hint || retries >= WAIT_RETRIES || signal?.aborted) throw error;
        retries += 1;
        pauseFor(hint);
      } finally {
        running -= 1;
        // The next task starts on a later tick: the answer that freed the slot is judged first (in microtasks), and
        // a step it settles drops the requests still waiting, which must then never be sent.
        setTimeout(pump, 0);
      }
    }
  };

  return Object.assign(run, { slowDown });
}

/** The gates of one scan: each scan that is not the app's own (tests, the replay) gets its own. */
export function createCatalogueGates(): CatalogueGates {
  return {
    bnf: createGate(BNF_PARALLEL, { limit: BNF_WAITED, recoverMs: BNF_RECOVER_MS }),
    openLibrary: createGate(OPEN_LIBRARY_PARALLEL),
    idref: createGate(IDREF_PARALLEL),
  };
}

let shared: CatalogueGates | undefined;

/**
 * The app's gates: the typed search, the ISBN lookups and the shelf photos share the BnF, so one refusal pauses all
 * of them.
 */
export function sharedCatalogueGates(): CatalogueGates {
  shared ??= createCatalogueGates();
  return shared;
}

/** Tests only: the next call makes new gates, so that one test's requests do not hold the limits of the next. */
export function resetSharedCatalogueGates(): void {
  shared = undefined;
}
