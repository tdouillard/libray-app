import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BNF_PARALLEL, BNF_RECOVER_MS, BNF_WAITED, IDREF_PARALLEL, WAIT_FIRST_MS, WAIT_RETRIES, createCatalogueGates, createGate, resetSharedCatalogueGates, sharedCatalogueGates } from "./catalogueGate";
import { CatalogueError, waitOf } from "./catalogueError";

afterEach(() => {
  vi.useRealTimers();
});

/** A task that runs until the test lets it finish, and logs its name when it starts. */
function task(log: string[], name: string) {
  let finish!: () => void;
  const done = new Promise<void>((resolve) => (finish = resolve));
  const run = async () => {
    log.push(name);
    await done;
    return name;
  };
  return { name, finish, run };
}

/** Lets the tasks that became free start, and their callbacks run. */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("createGate", () => {
  it("runs at most its limit of tasks at once, in line", async () => {
    vi.useFakeTimers();
    const gate = createGate(2);
    const started: string[] = [];
    const tasks = ["a", "b", "c", "d"].map((name) => task(started, name));
    const runs = tasks.map((t) => gate(t.run));

    await settle();
    expect(started).toEqual(["a", "b"]);
    tasks[0].finish();
    await settle();
    expect(started).toEqual(["a", "b", "c"]);
    tasks[1].finish();
    tasks[2].finish();
    await settle();
    expect(started).toEqual(["a", "b", "c", "d"]);
    tasks[3].finish();
    await expect(Promise.all(runs)).resolves.toEqual(["a", "b", "c", "d"]);
  });

  it("starts the quick and series tasks (priority 0) before the thorough ones (priority 1), in line within each", async () => {
    vi.useFakeTimers();
    const gate = createGate(1);
    const started: string[] = [];
    const running = task(started, "running");
    const runs = [gate(running.run)];
    const waiting = [
      ["thorough-1", 1],
      ["quick-1", 0],
      ["thorough-2", 1],
      ["quick-2", 0],
    ] as const;
    const tasks = waiting.map(([name, priority]) => {
      const t = task(started, name);
      runs.push(gate(t.run, priority));
      return t;
    });
    await settle();
    expect(started).toEqual(["running"]);

    running.finish();
    await settle();
    expect(started).toEqual(["running", "quick-1"]);
    tasks[1].finish();
    await settle();
    expect(started).toEqual(["running", "quick-1", "quick-2"]);
    tasks[3].finish();
    await settle();
    expect(started).toEqual(["running", "quick-1", "quick-2", "thorough-1"]);
    tasks[0].finish();
    await settle();
    expect(started).toEqual(["running", "quick-1", "quick-2", "thorough-1", "thorough-2"]);
    tasks[2].finish();
    await Promise.all(runs);
  });

  it("gives its slot back when a task fails, and the next task starts", async () => {
    vi.useFakeTimers();
    const gate = createGate(1);
    const failing = gate(async () => {
      throw new Error("offline");
    });
    const next = gate(async () => "next");
    await expect(failing).rejects.toThrow("offline");
    await settle();
    await expect(next).resolves.toBe("next");
  });

  describe("when the catalogue is slow: fewer tasks at once, then one more at each recovery step", () => {
    it("runs fewer tasks at once after a slow-down, and adds one back at each recovery step", async () => {
      vi.useFakeTimers();
      const gate = createGate(3, { limit: 1, recoverMs: 10000 });
      const started: string[] = [];
      const first = ["a", "b", "c"].map((name) => task(started, name));
      const runs = first.map((t) => gate(t.run));
      await settle();
      expect(started).toEqual(["a", "b", "c"]);

      gate.slowDown();
      const later = ["d", "e", "f"].map((name) => task(started, name));
      runs.push(...later.map((t) => gate(t.run)));
      // The tasks already running are not stopped: the new ones start only when fewer than one runs.
      first[0].finish();
      first[1].finish();
      await settle();
      expect(started).toEqual(["a", "b", "c"]);
      first[2].finish();
      await settle();
      expect(started).toEqual(["a", "b", "c", "d"]);

      await vi.advanceTimersByTimeAsync(10000);
      expect(started).toEqual(["a", "b", "c", "d", "e"]);
      await vi.advanceTimersByTimeAsync(10000);
      expect(started).toEqual(["a", "b", "c", "d", "e", "f"]);
      later.forEach((t) => t.finish());
      await Promise.all(runs);
    });

    it("a second slow-down restarts the recovery", async () => {
      vi.useFakeTimers();
      const gate = createGate(2, { limit: 1, recoverMs: 10000 });
      const started: string[] = [];
      gate.slowDown();
      await vi.advanceTimersByTimeAsync(5000);
      gate.slowDown();
      const tasks = ["a", "b"].map((name) => task(started, name));
      const runs = tasks.map((t) => gate(t.run));
      await vi.advanceTimersByTimeAsync(5000);
      // The first recovery step would be due by now, but the second slow-down restarted the time.
      expect(started).toEqual(["a"]);
      await vi.advanceTimersByTimeAsync(5000);
      expect(started).toEqual(["a", "b"]);
      tasks.forEach((t) => t.finish());
      await Promise.all(runs);
    });

    it("does nothing when the gate has no slow limit", async () => {
      vi.useFakeTimers();
      const gate = createGate(2);
      gate.slowDown();
      const started: string[] = [];
      const tasks = ["a", "b"].map((name) => task(started, name));
      const runs = tasks.map((t) => gate(t.run));
      await settle();
      expect(started).toEqual(["a", "b"]);
      tasks.forEach((t) => t.finish());
      await Promise.all(runs);
    });
  });

  describe("a refusal to wait (429, 503) pauses the gate, and the refused request is asked again", () => {
    const refusal = (status = 429, retryAfterMs?: number) => new CatalogueError(`HTTP ${status}`, status, false, retryAfterMs);

    beforeEach(() => {
      vi.useFakeTimers();
      // No jitter: the back-off is exactly WAIT_FIRST_MS.
      vi.spyOn(Math, "random").mockReturnValue(0.5);
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("pauses every new request for the back-off, then runs them", async () => {
      const gate = createGate(10);
      let calls = 0;
      const refused = vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw refusal();
        return "answer";
      });
      const started: string[] = [];
      const other = task(started, "other");
      const retried = gate(refused, 0, { waitFor: waitOf });
      await settle();
      const otherRun = gate(other.run);
      await settle();
      expect(started).toEqual([]);
      await vi.advanceTimersByTimeAsync(WAIT_FIRST_MS - 1);
      expect(started).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(started).toEqual(["other"]);
      expect(refused).toHaveBeenCalledTimes(2);
      await expect(retried).resolves.toBe("answer");
      other.finish();
      await otherRun;
    });

    it("asks a refused request again up to WAIT_RETRIES times, then fails it", async () => {
      const gate = createGate(10);
      const always = vi.fn(async () => {
        throw refusal();
      });
      const result = gate(always, 0, { waitFor: waitOf }).then(
        () => "resolved",
        (error: unknown) => error
      );
      // The back-offs: 5, 10, 20 seconds, then the request counts as a failure.
      await vi.advanceTimersByTimeAsync(WAIT_FIRST_MS * 12);
      expect(always).toHaveBeenCalledTimes(WAIT_RETRIES + 1);
      expect(await result).toBeInstanceOf(CatalogueError);
    });

    it("waits for the Retry-After of the catalogue when it gives one", async () => {
      const gate = createGate(10);
      let calls = 0;
      const once = vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw refusal(429, 12000);
        return "ok";
      });
      const started: string[] = [];
      const other = task(started, "other");
      const retried = gate(once, 0, { waitFor: waitOf });
      await settle();
      const otherRun = gate(other.run);
      await vi.advanceTimersByTimeAsync(11999);
      expect(started).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(started).toEqual(["other"]);
      other.finish();
      await otherRun;
      await expect(retried).resolves.toBe("ok");
    });

    it("a plain failure is not asked again, and does not pause the gate", async () => {
      const gate = createGate(10);
      const failing = vi.fn(async () => {
        throw new Error("boom");
      });
      await expect(gate(failing, 0, { waitFor: waitOf })).rejects.toThrow("boom");
      expect(failing).toHaveBeenCalledTimes(1);
      const started: string[] = [];
      const next = task(started, "next");
      const run = gate(next.run);
      await settle();
      expect(started).toEqual(["next"]);
      next.finish();
      await run;
    });

    it("an abort by the user is at once, also for a request that waits out a pause, and it is never asked again", async () => {
      const gate = createGate(10);
      const controller = new AbortController();
      const refusing = vi.fn(async () => {
        throw refusal();
      });
      const aborted = gate(refusing, 0, { waitFor: waitOf, signal: controller.signal }).then(
        () => "resolved",
        (error: unknown) => error
      );
      await settle();
      expect(refusing).toHaveBeenCalledTimes(1);
      controller.abort();
      await settle();
      expect(((await aborted) as DOMException).name).toBe("AbortError");
      await vi.advanceTimersByTimeAsync(WAIT_FIRST_MS * 12);
      expect(refusing).toHaveBeenCalledTimes(1);
    });

    it("a typed search (priority -1) goes before the requests already waiting", async () => {
      const gate = createGate(1);
      const started: string[] = [];
      const [a, b, c] = ["a", "b", "c"].map((name) => task(started, name));
      const runs = [gate(a.run), gate(b.run, 0), gate(c.run, -1)];
      await settle();
      expect(started).toEqual(["a"]);
      a.finish();
      await settle();
      expect(started).toEqual(["a", "c"]);
      c.finish();
      await settle();
      expect(started).toEqual(["a", "c", "b"]);
      b.finish();
      await Promise.all(runs);
    });
  });
});

describe("createCatalogueGates", () => {
  afterEach(() => {
    resetSharedCatalogueGates();
  });

  it("lets ten BnF requests run at once, four after a refusal (one more at each recovery step), and two Open Library ones", async () => {
    vi.useFakeTimers();
    expect([BNF_PARALLEL, BNF_WAITED, BNF_RECOVER_MS]).toEqual([10, 4, 10000]);
    const { bnf, openLibrary } = createCatalogueGates();
    const started: string[] = [];
    const tasks = Array.from({ length: 20 }, (_, i) => task(started, `bnf-${i}`));
    const runs = tasks.map((t) => bnf(t.run));
    await settle();
    expect(started).toHaveLength(10);

    bnf.slowDown();
    tasks.slice(0, 10).forEach((t) => t.finish());
    await settle();
    expect(started).toHaveLength(14);
    tasks.slice(10, 14).forEach((t) => t.finish());
    await settle();
    expect(started).toHaveLength(18);

    tasks.forEach((t) => t.finish());
    await vi.runAllTimersAsync();
    await Promise.all(runs);

    const openLibraryStarted: string[] = [];
    const ol = ["ol-0", "ol-1", "ol-2"].map((name) => task(openLibraryStarted, name));
    const olRuns = ol.map((t) => openLibrary(t.run));
    await settle();
    expect(openLibraryStarted).toEqual(["ol-0", "ol-1"]);
    ol.forEach((t) => t.finish());
    await vi.runAllTimersAsync();
    await expect(Promise.all(olRuns)).resolves.toEqual(["ol-0", "ol-1", "ol-2"]);
  });

  it("the app shares one set of gates, which a reset replaces", () => {
    const first = sharedCatalogueGates();
    expect(sharedCatalogueGates()).toBe(first);
    resetSharedCatalogueGates();
    expect(sharedCatalogueGates()).not.toBe(first);
  });
});

describe("the authority file (IdRef) has its own gate: two requests at a time", () => {
  it("runs two name lookups at once, the others in line, whatever the BnF does", async () => {
    vi.useFakeTimers();
    expect(IDREF_PARALLEL).toBe(2);
    const { idref, bnf } = createCatalogueGates();
    const started: string[] = [];
    const tasks = ["n1", "n2", "n3"].map((name) => task(started, name));
    const runs = tasks.map((t) => idref(t.run));
    const books = task(started, "bnf");
    const bookRun = bnf(books.run);
    await settle();
    expect(started).toEqual(["n1", "n2", "bnf"]);
    tasks.forEach((t) => t.finish());
    books.finish();
    await settle();
    await Promise.all([...runs, bookRun]);
  });
});
