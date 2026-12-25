import { hub, rest } from "./hub";

/* The BnF catalogue answers kept in the shared database (`library.catalogue_pages`, see supabase/schema.sql). A query
   asked once by anyone comes back at once: `cachedPage` reads the kept answer, `keepPage` asks the database to fetch it
   in the background. Members can read and ask, never write: the database alone fetches and stores each answer.

   Both calls are best effort: they never reject, and a search never waits longer than SLOW_MS for them. After
   MAX_FAILURES failures in a row (or one missing function, before the migration) both stop asking until the page is
   reloaded. */

/** How long a search waits for the kept answer before it asks the catalogue itself. */
const SLOW_MS = 800;
/** Failures in a row before both calls stop. */
const MAX_FAILURES = 3;
/** Requests to keep an answer in flight at once. */
const MAX_FETCHES = 2;
/** The last query sent to keep is sent once more this long after it went out: this collects the end of a scan. */
const FLUSH_MS = 40_000;

let failures = 0;
let stopped = false;
/** Queries already sent to keepPage in this page load. */
const asked = new Set<string>();
const queue: Array<() => Promise<void>> = [];
let running = 0;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let lastSent: { cql: string; limit: number } | null = null;

/* The database's limits (schema.sql): 1 to 1500 characters, 1 to 200 records. Counted in code points, as PostgreSQL does. */
function valid(cql: string, limit: number): boolean {
  return [...cql].length >= 1 && [...cql].length <= 1500 && Number.isInteger(limit) && limit >= 1 && limit <= 200;
}

/* A missing function (404, the migration is not applied yet) stops at once; other failures stop after MAX_FAILURES. */
function failed(error: unknown): void {
  if ((error as { status?: number } | null)?.status === 404) stopped = true;
  else if (++failures >= MAX_FAILURES) stopped = true;
}

/** The kept answer, or null: unknown, signed out, slow (over 800 ms) or failed. Never rejects, never blocks a search longer. */
export function cachedPage(cql: string, limit: number, signal?: AbortSignal): Promise<string | null> {
  if (stopped || !hub.user || signal?.aborted || !valid(cql, limit)) return Promise.resolve(null);
  return new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const onAbort = () => finish(null);
    const timer = setTimeout(() => finish(null), SLOW_MS);
    signal?.addEventListener("abort", onAbort, { once: true });
    Promise.resolve()
      .then(() => rest<string | null>("/rpc/catalogue_page", { method: "POST", body: { cql, max_records: limit } }))
      .then(
        (body) => {
          failures = 0;
          finish(typeof body === "string" ? body : null);
        },
        (error: unknown) => {
          failed(error);
          finish(null);
        },
      );
  });
}

/** Starts queued requests, at most MAX_FETCHES at a time. */
function pump(): void {
  while (running < MAX_FETCHES && queue.length > 0) {
    const job = queue.shift()!;
    running += 1;
    void job().finally(() => {
      running -= 1;
      pump();
    });
  }
}

/** One keep request. Never rejects. */
function sendKeep(cql: string, limit: number): Promise<void> {
  return Promise.resolve()
    .then(() => rest("/rpc/keep_catalogue_page", { method: "POST", body: { cql, max_records: limit } }))
    .then(
      () => {
        failures = 0;
      },
      (error: unknown) => failed(error),
    );
}

/* Sends the last query once more. Does not re-arm the timer: it runs once per keepPage call that went out. */
function flush(): void {
  flushTimer = undefined;
  const last = lastSent;
  if (!last || stopped) return;
  queue.push(async () => {
    if (!stopped) await sendKeep(last.cql, last.limit);
  });
  pump();
}

/** Asks the database to keep the answer for next time. Fire and forget: once per query and page load, never rejects. */
export function keepPage(cql: string, limit: number): void {
  if (stopped || !hub.user || !valid(cql, limit)) return;
  const key = `${limit}\n${cql}`;
  if (asked.has(key)) return;
  asked.add(key);
  queue.push(async () => {
    if (stopped) return;
    lastSent = { cql, limit };
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, FLUSH_MS);
    await sendKeep(cql, limit);
  });
  pump();
}
