import type { DetectedResult } from "../hooks/useScanBatch";
import { scanShelf, type ShelfScanState } from "./shelfScan";
import type { ShelfReader } from "./shelfScanTypes";
import type { DetectedSpine, ShelfMatch, ShelfSearcher } from "./shelfSearch";

const sure = (isbn = "SURE"): ShelfMatch => ({ confidence: "sure", candidates: [{ isbn, title: "T", french: true, score: 1 }] });
const unsure = (isbn = "UNSURE"): ShelfMatch => ({ confidence: "unsure", candidates: [{ isbn, title: "T", french: true, score: 0.6 }] });
const none: ShelfMatch = { confidence: "none", candidates: [] };

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Waits for the abort, the way a reader does when it is stopped. */
const untilStopped = (signal: AbortSignal | undefined) =>
  new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError"))));

function fakeSearcher(impl: { quick?: (spine: DetectedSpine) => Promise<ShelfMatch>; thorough?: (spine: DetectedSpine) => Promise<ShelfMatch> }) {
  return {
    learn: vi.fn(),
    quick: vi.fn(impl.quick ?? (async () => none)),
    thorough: vi.fn(impl.thorough ?? (async () => none)),
  };
}

const makeAdd = () => vi.fn((): DetectedResult => "added");

function run(read: ShelfReader, searcher: ShelfSearcher | ReturnType<typeof fakeSearcher>, add: ReturnType<typeof makeAdd>, signal = new AbortController().signal) {
  const states: ShelfScanState[] = [];
  const promise = scanShelf({
    photo: new Blob(),
    read,
    searcher: searcher as ShelfSearcher,
    add,
    signal,
    onChange: (state) => states.push(state),
  });
  return { promise, states, last: () => states[states.length - 1] };
}

describe("scanShelf", () => {
  it("shows the stage of the reader while preparing, and drops it once the spines are found", async () => {
    const gate = deferred<void>();
    const { states, promise } = run(async (_, e) => {
      e.onStage?.({ step: "download", percent: 10 });
      e.onStage?.({ step: "search" });
      await gate.promise;
      e.onSpines([]);
    }, fakeSearcher({}), makeAdd());
    await flush();
    expect(states[states.length - 1]).toMatchObject({ phase: "preparing", stage: { step: "search" } });
    gate.resolve();
    await promise;
    expect(states[states.length - 1]).toMatchObject({ phase: "done" });
    expect(states[states.length - 1]).not.toHaveProperty("stage");
  });

  it("shows every spine as waiting, reading, searching, then found", async () => {
    const gate = deferred<void>();
    const quick = deferred<ShelfMatch>();
    const searcher = fakeSearcher({ quick: () => quick.promise });
    const add = makeAdd();
    const { promise, states, last } = run(async (_, e) => {
      e.onSpines([{ id: "a", image: "data:a" }]);
      e.onReading?.("a");
      await gate.promise;
      e.onRead("a", [{ title: "Goetz" }]);
    }, searcher, add);

    expect(states[0].items).toEqual([{ id: "a", image: "data:a", text: "", status: "waiting" }]);
    await flush();
    expect(last().items[0].status).toBe("reading");

    gate.resolve();
    await flush();
    expect(last().items[0]).toMatchObject({ text: "Goetz", status: "searching" });

    quick.resolve(sure());
    const state = await promise;
    expect(state).toMatchObject({ phase: "done", total: 1, read: 1, searched: 1, found: 1 });
    expect(state.items[0].status).toBe("found");
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, expect.objectContaining({ confidence: "sure" }));
  });

  it("lists each book of a spine as its own item, right after the first", async () => {
    const searcher = fakeSearcher({ quick: async () => none });
    const { promise, last } = run(async (_, e) => {
      e.onSpines([{ id: "a" }, { id: "b" }]);
      e.onRead("a", [{ title: "Asterix 1" }, { title: "Asterix 2" }]);
      e.onRead("b", []);
    }, searcher, makeAdd());
    await promise;
    expect(last().items.map((i) => i.id)).toEqual(["a", "a/1"]);
    expect(last()).toMatchObject({ total: 2, ignored: 1 });
  });

  it("drops a spine that is not a book, and counts it as ignored", async () => {
    const add = makeAdd();
    const { promise, last } = run((_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onRead("a", []);
      return Promise.resolve();
    }, fakeSearcher({}), add);
    await promise;
    expect(last()).toMatchObject({ items: [], total: 0, ignored: 1 });
    expect(add).not.toHaveBeenCalled();
  });

  it("starts a search while the reading goes on", async () => {
    const gate = deferred<void>();
    const searcher = fakeSearcher({ quick: async () => sure() });
    const add = makeAdd();
    const { promise } = run(async (_, e) => {
      e.onSpines([{ id: "a" }, { id: "b" }]);
      e.onRead("a", [{ title: "Goetz" }]);
      await gate.promise;
      e.onRead("b", [{ title: "Fane" }]);
    }, searcher, add);

    await flush();
    expect(searcher.quick).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledTimes(1);

    gate.resolve();
    await promise;
    expect(searcher.quick).toHaveBeenCalledTimes(2);
    expect(add).toHaveBeenCalledTimes(2);
  });

  it("starts the thorough search of an uncertain spine while the reader is still going, and adds it at the end", async () => {
    const gate = deferred<void>();
    const searcher = fakeSearcher({ quick: async () => unsure(), thorough: async () => unsure("THOROUGH") });
    const add = makeAdd();
    const { promise } = run(async (_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onRead("a", [{ title: "Goetz" }]);
      await gate.promise;
    }, searcher, add);

    await flush();
    expect(searcher.thorough).toHaveBeenCalledTimes(1);
    // Unsure, so it is held: the reader may still correct the spine.
    expect(add).not.toHaveBeenCalled();

    gate.resolve();
    await promise;
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, expect.objectContaining({ candidates: [expect.objectContaining({ isbn: "THOROUGH" })] }));
  });

  it("adds a spine at once when its thorough search is sure, while the reader is still going", async () => {
    const gate = deferred<void>();
    const searcher = fakeSearcher({ quick: async () => unsure(), thorough: async () => sure("THOROUGH") });
    const add = makeAdd();
    const { promise } = run(async (_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onRead("a", [{ title: "Goetz" }]);
      await gate.promise;
    }, searcher, add);

    await flush();
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, expect.objectContaining({ confidence: "sure" }));

    gate.resolve();
    await promise;
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("leaves a search slot free for the quick pass while reading, and never runs more than four searches", async () => {
    const gate = deferred<void>();
    const quickPending: Array<(match: ShelfMatch) => void> = [];
    const thoroughPending: Array<(match: ShelfMatch) => void> = [];
    let active = 0;
    let peak = 0;
    let thoroughActive = 0;
    let thoroughPeak = 0;
    const searcher = fakeSearcher({
      quick: () => {
        active += 1;
        peak = Math.max(peak, active);
        return new Promise<ShelfMatch>((resolve) =>
          quickPending.push((match) => {
            active -= 1;
            resolve(match);
          })
        );
      },
      thorough: () => {
        active += 1;
        thoroughActive += 1;
        peak = Math.max(peak, active);
        thoroughPeak = Math.max(thoroughPeak, thoroughActive);
        return new Promise<ShelfMatch>((resolve) =>
          thoroughPending.push((match) => {
            active -= 1;
            thoroughActive -= 1;
            resolve(match);
          })
        );
      },
    });
    const spines = ["1", "2", "3", "4", "5", "6", "7", "8"].map((id) => ({ id }));
    const add = makeAdd();
    const { promise } = run(async (_, e) => {
      e.onSpines(spines);
      for (const { id } of spines) e.onRead(id, [{ title: `Book ${id}` }]);
      await gate.promise;
    }, searcher, add);

    // Every quick search comes out unsure, so each book waits for a thorough search.
    await flush();
    while (quickPending.length > 0) {
      quickPending.shift()!(unsure());
      await flush();
    }
    expect(searcher.quick).toHaveBeenCalledTimes(8);
    // While reading, one slot stays free for the quick pass: three thorough searches at most.
    expect(searcher.thorough).toHaveBeenCalledTimes(3);

    while (thoroughPending.length > 0) {
      thoroughPending.shift()!(unsure());
      await flush();
    }
    expect(searcher.thorough).toHaveBeenCalledTimes(8);
    expect(thoroughPeak).toBe(3);
    expect(add).not.toHaveBeenCalled();

    gate.resolve();
    await promise;
    expect(add).toHaveBeenCalledTimes(8);
    expect(peak).toBeLessThanOrEqual(4);
  });

  it("gives a free slot to a quick search before a thorough search that waits", async () => {
    const gate = deferred<void>();
    const quickPending: Array<(match: ShelfMatch) => void> = [];
    const searcher = fakeSearcher({
      quick: () => new Promise<ShelfMatch>((resolve) => quickPending.push(resolve)),
      thorough: async () => sure("THOROUGH"),
    });
    const spines = ["1", "2", "3", "4", "5"].map((id) => ({ id }));
    const { promise } = run(async (_, e) => {
      e.onSpines(spines);
      for (const { id } of spines) e.onRead(id, [{ title: `Book ${id}` }]);
      await gate.promise;
    }, searcher, makeAdd());

    await flush();
    expect(searcher.quick).toHaveBeenCalledTimes(4);
    // The first book is unsure and waits for a thorough search; the fifth book, already read, takes the slot.
    quickPending.shift()!(unsure());
    await flush();
    expect(searcher.quick).toHaveBeenCalledTimes(5);
    expect(searcher.thorough).not.toHaveBeenCalled();

    while (quickPending.length > 0) {
      quickPending.shift()!(sure());
      await flush();
    }
    expect(searcher.thorough.mock.calls.map(([spine]) => spine.title)).toEqual(["Book 1"]);

    gate.resolve();
    await promise;
  });

  it("does not search a corrected spine with the early answer it had for the old text", async () => {
    const correction = deferred<void>();
    const oldThorough = deferred<ShelfMatch>();
    const searcher = fakeSearcher({
      quick: (spine) => (spine.title === "Gotz" ? Promise.resolve(unsure("OLD_QUICK")) : Promise.resolve(sure("NEW"))),
      thorough: () => oldThorough.promise,
    });
    const add = makeAdd();
    const { promise, last } = run(async (_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onRead("a", [{ title: "Gotz" }]);
      await correction.promise;
      e.onRead("a", [{ title: "Goetz" }]);
    }, searcher, add);

    await flush();
    oldThorough.resolve(unsure("OLD"));
    await flush();
    // Held: the reader has not finished, so the answer for "Gotz" is not added yet.
    expect(add).not.toHaveBeenCalled();
    expect(last().items[0].status).toBe("searching");

    correction.resolve();
    await promise;
    expect(searcher.quick.mock.calls.map(([spine]) => spine.title)).toEqual(["Gotz", "Goetz"]);
    expect(searcher.thorough).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, expect.objectContaining({ candidates: [expect.objectContaining({ isbn: "NEW" })] }));
  });

  it("keeps a spine whose early thorough search failed, and adds it at the end of the reading", async () => {
    const gate = deferred<void>();
    const searcher = fakeSearcher({
      quick: async () => unsure(),
      thorough: () => Promise.reject(new Error("offline")),
    });
    const add = makeAdd();
    const { promise } = run(async (_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onRead("a", [{ title: "Goetz" }]);
      await gate.promise;
    }, searcher, add);

    await flush();
    expect(add).not.toHaveBeenCalled();

    gate.resolve();
    await promise;
    expect(searcher.thorough).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, null);
  });

  it("adds a held spine with its best answer when the scan is stopped", async () => {
    const controller = new AbortController();
    const searcher = fakeSearcher({ quick: async () => unsure("BEST"), thorough: async () => none });
    const add = makeAdd();
    const { promise } = run(
      async (_, e) => {
        e.onSpines([{ id: "a" }]);
        e.onRead("a", [{ title: "Goetz" }]);
        await untilStopped(e.signal);
      },
      searcher,
      add,
      controller.signal
    );

    await flush();
    expect(add).not.toHaveBeenCalled();
    controller.abort();
    await promise;
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, expect.objectContaining({ candidates: [expect.objectContaining({ isbn: "BEST" })] }));
  });

  it("does not let a failed early thorough search erase the quick answer when the scan is stopped", async () => {
    const controller = new AbortController();
    const searcher = fakeSearcher({
      quick: async () => unsure("BEST"),
      thorough: () => Promise.reject(new Error("offline")),
    });
    const add = makeAdd();
    const { promise } = run(
      async (_, e) => {
        e.onSpines([{ id: "a" }]);
        e.onRead("a", [{ title: "Goetz" }]);
        await untilStopped(e.signal);
      },
      searcher,
      add,
      controller.signal
    );

    await flush();
    controller.abort();
    await promise;
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, expect.objectContaining({ candidates: [expect.objectContaining({ isbn: "BEST" })] }));
  });

  it("searches four spines at once", async () => {
    const pending: Array<(match: ShelfMatch) => void> = [];
    const searcher = fakeSearcher({
      quick: () =>
        new Promise<ShelfMatch>((resolve) => {
          pending.push(resolve);
        }),
    });
    const spines = ["1", "2", "3", "4", "5", "6"].map((id) => ({ id }));
    const { promise } = run((_, e) => {
      e.onSpines(spines);
      for (const { id } of spines) e.onRead(id, [{ title: `Book ${id}` }]);
      return Promise.resolve();
    }, searcher, makeAdd());

    await flush();
    expect(searcher.quick).toHaveBeenCalledTimes(4);
    // Each answer frees a slot: the next spine starts, and so on until the last one.
    for (let i = 0; i < spines.length; i += 1) {
      await flush();
      pending[i](sure());
    }
    await promise;
    expect(searcher.quick).toHaveBeenCalledTimes(6);
  });

  it("adds a spine without title at once, without searching it", async () => {
    const searcher = fakeSearcher({});
    const add = makeAdd();
    const { promise } = run((_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onRead("a", [{ title: "", reliable: true }]);
      return Promise.resolve();
    }, searcher, add);
    await promise;
    expect(searcher.quick).not.toHaveBeenCalled();
    expect(searcher.thorough).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledWith({ title: "", reliable: true }, null);
  });

  it("gives the learner every text read so far", async () => {
    const searcher = fakeSearcher({ quick: async () => none });
    const { promise } = run((_, e) => {
      e.onSpines([{ id: "a" }, { id: "b" }]);
      e.onRead("a", [{ title: "Goetz" }]);
      e.onRead("b", [{ title: "Fane" }]);
      return Promise.resolve();
    }, searcher, makeAdd());
    await promise;
    expect(searcher.learn).toHaveBeenLastCalledWith(["Goetz", "Fane"]);
  });

  it("searches a corrected text again, and ignores the late answer for the old one", async () => {
    const old = deferred<ShelfMatch>();
    const quick = vi.fn((spine: DetectedSpine) => (spine.title === "Gotz" ? old.promise : Promise.resolve(sure("NEW"))));
    const searcher = fakeSearcher({ quick });
    const add = makeAdd();
    const { promise } = run(async (_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onRead("a", [{ title: "Gotz" }]);
      e.onRead("a", [{ title: "Goetz" }]);
      old.resolve(sure("OLD"));
      await flush();
    }, searcher, add);
    await promise;

    expect(quick.mock.calls.map(([spine]) => spine.title)).toEqual(["Gotz", "Goetz"]);
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, expect.objectContaining({ candidates: [expect.objectContaining({ isbn: "NEW" })] }));
  });

  it("ignores a correction once the spine is added", async () => {
    const searcher = fakeSearcher({ quick: async () => sure() });
    const add = makeAdd();
    const { promise } = run(async (_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onRead("a", [{ title: "Gotz" }]);
      await flush();
      e.onRead("a", [{ title: "Goetz" }]);
    }, searcher, add);
    await promise;
    expect(searcher.quick).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("treats a search that throws as no answer: the thorough pass runs, then the book is added without match", async () => {
    const searcher = fakeSearcher({
      quick: () => Promise.reject(new Error("offline")),
      thorough: () => Promise.reject(new Error("offline")),
    });
    const add = makeAdd();
    const { promise } = run((_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onRead("a", [{ title: "Goetz" }]);
      return Promise.resolve();
    }, searcher, add);
    await promise;
    expect(searcher.thorough).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, null);
  });

  it("keeps what was read when stopped, and resolves although a search never settles", async () => {
    const controller = new AbortController();
    const searcher = fakeSearcher({ quick: () => new Promise<ShelfMatch>(() => {}) });
    const add = makeAdd();
    const { promise } = run(
      async (_, e) => {
        e.onSpines([{ id: "a" }, { id: "b" }]);
        e.onRead("a", [{ title: "Goetz" }]);
        await untilStopped(e.signal);
      },
      searcher,
      add,
      controller.signal
    );
    await flush();
    controller.abort();

    const state = await promise;
    expect(state.phase).toBe("stopped");
    expect(state.items.map((i) => i.status)).toEqual(["found", "stopped"]);
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, null);
  });

  it("adds a stopped spine with the best answer it had", async () => {
    const controller = new AbortController();
    const searcher = fakeSearcher({
      quick: async () => unsure("BEST"),
      thorough: () => new Promise<ShelfMatch>(() => {}),
    });
    const add = makeAdd();
    const { promise } = run(
      async (_, e) => {
        e.onSpines([{ id: "a" }]);
        e.onRead("a", [{ title: "Goetz" }]);
        await untilStopped(e.signal);
      },
      searcher,
      add,
      controller.signal
    );
    await flush();
    controller.abort();
    await promise;
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, expect.objectContaining({ candidates: [expect.objectContaining({ isbn: "BEST" })] }));
  });

  it("does not search anything after the stop", async () => {
    const controller = new AbortController();
    const searcher = fakeSearcher({ quick: () => new Promise<ShelfMatch>(() => {}) });
    const { promise } = run(
      async (_, e) => {
        e.onSpines([{ id: "a" }, { id: "b" }]);
        e.onRead("a", [{ title: "Goetz" }]);
        await untilStopped(e.signal);
      },
      searcher,
      makeAdd(),
      controller.signal
    );
    await flush();
    controller.abort();
    await promise;
    expect(searcher.quick).toHaveBeenCalledTimes(1);
  });

  it("rejects a reader error once what was read is searched and added", async () => {
    const quick = deferred<ShelfMatch>();
    const searcher = fakeSearcher({ quick: () => quick.promise });
    const add = makeAdd();
    const { promise } = run(async (_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onRead("a", [{ title: "Goetz" }]);
      await flush();
      throw new Error("decoder");
    }, searcher, add);
    await flush();
    quick.resolve(sure());

    await expect(promise).rejects.toThrow("decoder");
    expect(add).toHaveBeenCalledWith({ title: "Goetz" }, expect.objectContaining({ confidence: "sure" }));
  });

  it("does not reject on the abort the reader answers with", async () => {
    const controller = new AbortController();
    const { promise } = run(
      async (_, e) => {
        e.onSpines([{ id: "a" }]);
        await untilStopped(e.signal);
      },
      fakeSearcher({}),
      makeAdd(),
      controller.signal
    );
    controller.abort();
    await expect(promise).resolves.toMatchObject({ phase: "stopped" });
  });

  it("replaces the spines that have no answer when the reader lists them again", async () => {
    const add = makeAdd();
    const { promise, last } = run(async (_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onRead("a", [{ title: "Goetz" }]);
      await flush();
      e.onSpines([{ id: "c" }]);
    }, fakeSearcher({ quick: async () => sure() }), add);
    await promise;
    expect(last().items).toEqual([expect.objectContaining({ id: "a", status: "found" }), expect.objectContaining({ id: "c", status: "stopped" })]);
  });

  it("gives a new immutable state at each change", async () => {
    const { promise, states } = run((_, e) => {
      e.onSpines([{ id: "a" }]);
      e.onReading?.("a");
      e.onRead("a", [{ title: "Goetz" }]);
      return Promise.resolve();
    }, fakeSearcher({ quick: async () => sure() }), makeAdd());
    await promise;
    expect(states[0].items[0].status).toBe("waiting");
    expect(states[1].items[0].status).toBe("reading");
    expect(states[states.length - 1].items[0].status).toBe("found");
    expect(states[0]).not.toBe(states[1]);
  });
});
