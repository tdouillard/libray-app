/**
 * The limits on the catalogue requests of a scan. Photos read at the same time share them, so that they do not add
 * up to more requests than one scan makes. A stopped scan gives its slots back like any other task.
 */

/** The BnF answers ten requests at once about as fast as four: more would only queue at the catalogue. */
export const BNF_PARALLEL = 10;
/** After a sign of overload (429, 5xx, timeout, no network), this many run at once, for BNF_SLOW_MS. */
export const BNF_OVERLOADED = 4;
export const BNF_SLOW_MS = 60000;
export const OPEN_LIBRARY_PARALLEL = 2;
/** IdRef (the authority file of authors) answers slowly, about two seconds: two at a time. */
export const IDREF_PARALLEL = 2;

/**
 * Runs a task when a slot is free. Waiting tasks of a lower priority number go first (quick searches and series: 0,
 * thorough searches: 1), and tasks of one priority go in line.
 */
export interface Gate {
  <T>(task: () => Promise<T>, priority?: number): Promise<T>;
  /** The catalogue is overloaded: fewer tasks run at once for a while. Tasks already running are not stopped. */
  overloaded(): void;
}

export interface CatalogueGates {
  bnf: Gate;
  openLibrary: Gate;
  idref: Gate;
}

/** `slow`: the limit while the catalogue is overloaded, and for how long (each new sign restarts the time). */
export function createGate(limit: number, slow?: { limit: number; ms: number }): Gate {
  let current = limit;
  let running = 0;
  let recover: ReturnType<typeof setTimeout> | undefined;
  const waiting: Array<{ priority: number; start: () => void }> = [];

  /** Starts the waiting tasks while slots are free: the lowest priority first, then the first in line. */
  const pump = () => {
    while (running < current && waiting.length > 0) {
      let next = 0;
      for (let i = 1; i < waiting.length; i += 1) if (waiting[i].priority < waiting[next].priority) next = i;
      running += 1;
      waiting.splice(next, 1)[0].start();
    }
  };

  const run = async <T>(task: () => Promise<T>, priority = 0): Promise<T> => {
    await new Promise<void>((start) => {
      waiting.push({ priority, start });
      pump();
    });
    try {
      return await task();
    } finally {
      running -= 1;
      // The next task starts on a later tick: the answer that freed the slot is judged first (in microtasks), and
      // a step it settles drops the requests still waiting, which must then never be sent.
      setTimeout(pump, 0);
    }
  };

  return Object.assign(run, {
    overloaded() {
      if (!slow) return;
      current = slow.limit;
      clearTimeout(recover);
      recover = setTimeout(() => {
        current = limit;
        recover = undefined;
        pump();
      }, slow.ms);
    },
  });
}

export function createCatalogueGates(): CatalogueGates {
  return {
    bnf: createGate(BNF_PARALLEL, { limit: BNF_OVERLOADED, ms: BNF_SLOW_MS }),
    openLibrary: createGate(OPEN_LIBRARY_PARALLEL),
    idref: createGate(IDREF_PARALLEL),
  };
}
