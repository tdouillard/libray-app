import { afterEach, describe, expect, it, vi } from "vitest";
import { BNF_OVERLOADED, BNF_PARALLEL, BNF_SLOW_MS, IDREF_PARALLEL, createCatalogueGates, createGate } from "./catalogueGate";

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

  describe("when the catalogue is overloaded", () => {
    it("runs fewer tasks at once for the slow time, then goes back to its limit", async () => {
      vi.useFakeTimers();
      const gate = createGate(3, { limit: 1, ms: 60000 });
      const started: string[] = [];
      const first = ["a", "b", "c"].map((name) => task(started, name));
      const runs = first.map((t) => gate(t.run));
      await settle();
      expect(started).toEqual(["a", "b", "c"]);

      gate.overloaded();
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

      await vi.advanceTimersByTimeAsync(59999);
      later[0].finish();
      await settle();
      expect(started).toEqual(["a", "b", "c", "d", "e"]);

      // The slow time is over: the limit is back at 3, so the last one starts at once.
      await vi.advanceTimersByTimeAsync(1);
      expect(started).toEqual(["a", "b", "c", "d", "e", "f"]);
      later.forEach((t) => t.finish());
      await Promise.all(runs);
    });

    it("restarts the slow time with each new sign of overload", async () => {
      vi.useFakeTimers();
      const gate = createGate(2, { limit: 1, ms: 60000 });
      const started: string[] = [];
      gate.overloaded();
      await vi.advanceTimersByTimeAsync(50000);
      gate.overloaded();
      const tasks = ["a", "b"].map((name) => task(started, name));
      const runs = tasks.map((t) => gate(t.run));
      await vi.advanceTimersByTimeAsync(10000);
      expect(started).toEqual(["a"]);
      // The first slow time would be over by now, but the second sign restarted it.
      await vi.advanceTimersByTimeAsync(49999);
      expect(started).toEqual(["a"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(started).toEqual(["a", "b"]);
      tasks.forEach((t) => t.finish());
      await Promise.all(runs);
    });

    it("does nothing when the gate has no slow limit", async () => {
      vi.useFakeTimers();
      const gate = createGate(2);
      gate.overloaded();
      const started: string[] = [];
      const tasks = ["a", "b"].map((name) => task(started, name));
      const runs = tasks.map((t) => gate(t.run));
      await settle();
      expect(started).toEqual(["a", "b"]);
      tasks.forEach((t) => t.finish());
      await Promise.all(runs);
    });
  });
});

describe("createCatalogueGates", () => {
  it("lets ten BnF requests run at once, four while the catalogue is overloaded, and two Open Library ones", async () => {
    vi.useFakeTimers();
    expect([BNF_PARALLEL, BNF_OVERLOADED, BNF_SLOW_MS]).toEqual([10, 4, 60000]);
    const { bnf, openLibrary } = createCatalogueGates();
    const started: string[] = [];
    const tasks = Array.from({ length: 20 }, (_, i) => task(started, `bnf-${i}`));
    const runs = tasks.map((t) => bnf(t.run));
    await settle();
    expect(started).toHaveLength(10);

    bnf.overloaded();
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
