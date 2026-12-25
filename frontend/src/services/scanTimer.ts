/** Durations of one kind of step: how many, their total and longest, and how many gave the wanted result. */
export interface Span {
  n: number;
  ms: number;
  max: number;
  hits?: number;
}

/**
 * Times the steps of one photo scan. Names are fixed labels of the code, never a text: a span is a sum of durations,
 * a mark is the moment something happened, both in ms since the timer was made.
 */
export interface ScanTimer {
  /** Notes the time of a moment, in ms since the timer was made. A second call replaces it, unless `once`. */
  mark(name: string, once?: boolean): void;
  at(name: string): number | undefined;
  /** Adds one duration to a span. `hit`: it gave the wanted result (counted in `hits`; when hit is a boolean, hits is always present, possibly 0). */
  add(span: string, ms: number, hit?: boolean): void;
  /** Runs work and adds its duration, also when it throws/rejects; a rejection is also added to `${span}.failed`. */
  time<T>(span: string, work: () => Promise<T>): Promise<T>;
  timeSync<T>(span: string, work: () => T): T;
  now(): number; // ms since the timer was made
  spans(): Record<string, Span>; // rounded to integers
}

const whole = (ms: number) => Math.max(0, Math.round(ms));

export function createScanTimer(clock: () => number = () => performance.now()): ScanTimer {
  const start = clock();
  const elapsed = () => clock() - start;
  const marks = new Map<string, number>();
  const spans = new Map<string, Span>();

  const add = (span: string, ms: number, hit?: boolean) => {
    const current = spans.get(span) ?? { n: 0, ms: 0, max: 0 };
    current.n += 1;
    current.ms += ms;
    current.max = Math.max(current.max, ms);
    if (hit !== undefined) current.hits = (current.hits ?? 0) + (hit ? 1 : 0);
    spans.set(span, current);
  };

  return {
    mark(name, once = false) {
      if (once && marks.has(name)) return;
      marks.set(name, elapsed());
    },
    at: (name) => marks.get(name),
    add,
    time<T>(span: string, work: () => Promise<T>): Promise<T> {
      const started = elapsed();
      const failed = () => {
        const ms = elapsed() - started;
        add(span, ms);
        add(`${span}.failed`, ms);
      };
      let pending: Promise<T>;
      try {
        pending = work();
      } catch (error) {
        failed();
        throw error;
      }
      return pending.then(
        (value) => {
          add(span, elapsed() - started);
          return value;
        },
        (error: unknown) => {
          failed();
          throw error;
        }
      );
    },
    timeSync<T>(span: string, work: () => T): T {
      const started = elapsed();
      try {
        return work();
      } finally {
        add(span, elapsed() - started);
      }
    },
    now: elapsed,
    spans() {
      const out: Record<string, Span> = {};
      for (const [name, span] of spans) {
        out[name] = {
          n: span.n,
          ms: whole(span.ms),
          max: whole(span.max),
          ...(span.hits === undefined ? {} : { hits: span.hits }),
        };
      }
      return out;
    },
  };
}
