import { describe, expect, it, vi } from "vitest";
import { createScanTimer } from "./scanTimer";

/** A clock the test moves by hand, in ms. */
function fakeClock() {
  let now = 1000;
  return {
    clock: () => now,
    tick: (ms: number) => {
      now += ms;
    },
  };
}

describe("createScanTimer", () => {
  it("measures the moments from the time the timer was made", () => {
    const { clock, tick } = fakeClock();
    const timer = createScanTimer(clock);
    tick(12.5);
    timer.mark("turn");
    tick(5);
    expect(timer.at("turn")).toBeCloseTo(12.5);
    expect(timer.now()).toBeCloseTo(17.5);
    expect(timer.at("missing")).toBeUndefined();
  });

  it("replaces a mark on a second call, but keeps the first one when it is once", () => {
    const { clock, tick } = fakeClock();
    const timer = createScanTimer(clock);
    tick(10);
    timer.mark("spines");
    tick(10);
    timer.mark("spines");
    expect(timer.at("spines")).toBe(20);

    timer.mark("turn", true);
    tick(10);
    timer.mark("turn", true);
    expect(timer.at("turn")).toBe(20);
  });

  it("adds durations to a span and counts the hits when they are asked for", () => {
    const timer = createScanTimer(fakeClock().clock);
    timer.add("bnf.fetch", 30);
    timer.add("bnf.fetch", 10);
    timer.add("step.titled", 5, false);
    timer.add("step.titled", 7, true);
    expect(timer.spans()).toEqual({
      "bnf.fetch": { n: 2, ms: 40, max: 30 },
      "step.titled": { n: 2, ms: 12, max: 7, hits: 1 },
    });
  });

  it("always has hits for a boolean hit, even when it is 0", () => {
    const timer = createScanTimer(fakeClock().clock);
    timer.add("step.whole", 3, false);
    expect(timer.spans()["step.whole"]).toEqual({ n: 1, ms: 3, max: 3, hits: 0 });
  });

  it("rounds the spans to integers", () => {
    const timer = createScanTimer(fakeClock().clock);
    timer.add("rank", 1.4);
    timer.add("rank", 2.4);
    expect(timer.spans().rank).toEqual({ n: 2, ms: 4, max: 2 });
  });

  it("times a promise, also when it rejects, and gives the error back unchanged", async () => {
    const { clock, tick } = fakeClock();
    const timer = createScanTimer(clock);
    await expect(
      timer.time("bnf.fetch", async () => {
        tick(20);
        return 1;
      })
    ).resolves.toBe(1);
    const failure = new Error("offline");
    await expect(
      timer.time("bnf.fetch", () => {
        tick(5);
        return Promise.reject(failure);
      })
    ).rejects.toBe(failure);
    expect(timer.spans()).toEqual({
      "bnf.fetch": { n: 2, ms: 25, max: 20 },
      "bnf.fetch.failed": { n: 1, ms: 5, max: 5 },
    });
  });

  it("calls the work at once, and gives a synchronous throw back as it is", () => {
    const { clock, tick } = fakeClock();
    const timer = createScanTimer(clock);
    const work = vi.fn(async () => 1);
    void timer.time("series", work);
    expect(work).toHaveBeenCalledTimes(1);

    const failure = new Error("boom");
    expect(() =>
      timer.time("series", () => {
        tick(4);
        throw failure;
      })
    ).toThrow(failure);
    expect(timer.spans()["series.failed"]).toEqual({ n: 1, ms: 4, max: 4 });
  });

  it("times synchronous work, and passes on its error", () => {
    const { clock, tick } = fakeClock();
    const timer = createScanTimer(clock);
    expect(
      timer.timeSync("rank", () => {
        tick(3);
        return 7;
      })
    ).toBe(7);
    const failure = new Error("boom");
    expect(() =>
      timer.timeSync("rank", () => {
        tick(2);
        throw failure;
      })
    ).toThrow(failure);
    expect(timer.spans().rank).toEqual({ n: 2, ms: 5, max: 3 });
  });

  it("uses performance.now by default", () => {
    const timer = createScanTimer();
    expect(timer.now()).toBeGreaterThanOrEqual(0);
  });
});
