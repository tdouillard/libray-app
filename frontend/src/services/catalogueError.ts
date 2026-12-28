export const abortError = () => new DOMException("The search was aborted.", "AbortError");

/**
 * A catalogue request that failed. Kept apart from the catalogue code, so that the gate and the ISBN lookups can
 * read it without importing the shelf search.
 */

/** The BnF asks to wait (429), or is unavailable for a moment (503): the request is asked again later. */
const WAIT_STATUSES = [429, 503];

export class CatalogueError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly timeout = false,
    /** The Retry-After of the answer in milliseconds, when the browser can read it. */
    readonly retryAfterMs?: number
  ) {
    super(message);
    this.name = "CatalogueError";
  }

  /** The catalogue is overloaded, or does not answer: the requests after it go slower. */
  get overloaded(): boolean {
    return this.timeout || this.status === undefined || this.status === 429 || this.status >= 500;
  }
}

export const isOverload = (error: unknown) => error instanceof CatalogueError && error.overloaded;

/** How long a refused request waits before it is asked again: the Retry-After when it is given, else undefined. */
export interface WaitHint {
  retryAfterMs?: number;
}

/**
 * A refusal that means "wait and ask again" (429, 503): the hint when the error is one, undefined for any other
 * failure. A timeout or a network error is not one of them: the catalogue only goes slower for those.
 */
export function waitOf(error: unknown): WaitHint | undefined {
  if (!(error instanceof CatalogueError) || error.status === undefined || !WAIT_STATUSES.includes(error.status)) return undefined;
  return { retryAfterMs: error.retryAfterMs };
}

/**
 * The Retry-After header in milliseconds: a number of seconds, or an HTTP date. Undefined when it is missing or
 * unreadable (a cross-origin answer only shows it when the catalogue allows it).
 */
export function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}
