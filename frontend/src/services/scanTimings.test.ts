import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createScanTimer } from "./scanTimer";
import type { ShelfReadEvents, ShelfReader } from "./shelfScanTypes";
import type { DetectedSpine, ShelfMatch, ShelfSearcher } from "./shelfSearch";

const mocks = vi.hoisted(() => ({
  hub: { user: null as null | { id: string } },
  rest: vi.fn<(path: string, init: unknown) => Promise<unknown>>(),
}));
vi.mock("./hub", () => ({ hub: mocks.hub, rest: mocks.rest }));

import { logScanTiming, photoTiming, timeReader, timeSearcher, type ScanTiming } from "./scanTimings";

const photo = new Blob(["photo"]);
const none: ShelfMatch = { confidence: "none", candidates: [] };
const sure: ShelfMatch = { confidence: "sure", candidates: [{ isbn: "9782344059487", title: "SECRET TITLE", french: true, score: 1 }] };

/** A clock the test moves by hand, in ms. */
function fakeClock() {
  let now = 0;
  return {
    clock: () => now,
    tick: (ms: number) => {
      now += ms;
    },
  };
}

/** The body sent by the last call to `rest`. */
const sentBody = () => (mocks.rest.mock.calls[0][1] as { body: Record<string, unknown> }).body;

const FACTS = {
  outcome: "done" as const,
  engine: "models" as const,
  photos: 2,
  spines: 12,
  books: 9,
  statuses: { found: 5, likely: 1, choose: 2, notFound: 3, duplicate: 1, ignored: 0 },
  hidden: true,
};

beforeEach(() => {
  mocks.hub.user = { id: "u1" };
  mocks.rest.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("timeReader", () => {
  it("forwards every event with the same arguments", async () => {
    const original = {
      signal: new AbortController().signal,
      onStage: vi.fn(),
      onSpines: vi.fn(),
      onReading: vi.fn(),
      onUnclear: vi.fn(),
      onRead: vi.fn(),
      onEngine: vi.fn(),
    };
    const spine: DetectedSpine = { title: "ONE" };
    const reader: ShelfReader = async (_photo, events) => {
      events.onStage?.({ step: "download", percent: 50 });
      events.onStage?.({ step: "search" });
      events.onSpines([{ id: "a" }]);
      events.onReading?.("a");
      events.onUnclear?.("b");
      events.onRead("a", [spine]);
      events.onEngine?.("models");
    };

    await timeReader(reader, createScanTimer(fakeClock().clock))(photo, original);

    expect(original.onStage.mock.calls).toEqual([[{ step: "download", percent: 50 }], [{ step: "search" }]]);
    expect(original.onSpines).toHaveBeenCalledWith([{ id: "a" }]);
    expect(original.onReading).toHaveBeenCalledWith("a");
    expect(original.onUnclear).toHaveBeenCalledWith("b");
    expect(original.onRead).toHaveBeenCalledWith("a", [spine]);
    expect(original.onEngine).toHaveBeenCalledWith("models");
  });

  it("stays harmless when the events are absent", async () => {
    const reader: ShelfReader = async (_photo, events) => {
      events.onStage?.({ step: "search" });
      events.onReading?.("a");
      events.onUnclear?.("a");
      events.onEngine?.("tesseract");
      events.onSpines([]);
    };
    await expect(timeReader(reader, createScanTimer(fakeClock().clock))(photo, { onSpines: vi.fn(), onRead: vi.fn() })).resolves.toBeUndefined();
  });

  it("marks the moments of the reading, and times each spine from its reading to its first answer", async () => {
    const { clock, tick } = fakeClock();
    const timer = createScanTimer(clock);
    const reader: ShelfReader = async (_photo, events: ShelfReadEvents) => {
      tick(10);
      events.onStage?.({ step: "download", percent: 0 });
      tick(10);
      events.onStage?.({ step: "search" });
      tick(5);
      events.onSpines([{ id: "a" }, { id: "b" }]);
      events.onReading?.("a");
      tick(30);
      events.onRead("a", [{ title: "ONE" }]);
      tick(20);
      events.onRead("a", [{ title: "ONE, corrected" }]);
      events.onReading?.("b");
      tick(40);
      events.onUnclear?.("b");
      events.onRead("c", []);
    };
    const events = { onSpines: vi.fn(), onRead: vi.fn() };

    await timeReader(reader, timer)(photo, events);

    expect(timer.at("turn")).toBe(0);
    expect(timer.at("download")).toBe(10);
    expect(timer.at("detect")).toBe(20);
    expect(timer.at("spines")).toBe(25);
    expect(timer.at("firstRead")).toBe(55);
    expect(timer.at("readDone")).toBe(115);
    expect(timer.spans()["spine.read"]).toEqual({ n: 2, ms: 70, max: 40 });
  });

  it("marks the end of a reading that fails, and lets the failure through", async () => {
    const { clock, tick } = fakeClock();
    const timer = createScanTimer(clock);
    const failure = new Error("boom");
    const reader: ShelfReader = async () => {
      tick(7);
      throw failure;
    };
    await expect(timeReader(reader, timer)(photo, { onSpines: vi.fn(), onRead: vi.fn() })).rejects.toBe(failure);
    expect(timer.at("readDone")).toBe(7);
  });
});

describe("timeSearcher", () => {
  it("times quick and thorough, a sure or likely match being a hit, and forwards learn", async () => {
    const { clock, tick } = fakeClock();
    const timer = createScanTimer(clock);
    const inner: ShelfSearcher = {
      learn: vi.fn(),
      quick: vi.fn(async () => {
        tick(4);
        return sure;
      }),
      thorough: vi.fn(async () => {
        tick(9);
        return none;
      }),
    };
    const searcher = timeSearcher(inner, timer);
    const spine: DetectedSpine = { title: "ONE" };

    searcher.learn(["ONE"]);
    expect(inner.learn).toHaveBeenCalledWith(["ONE"]);
    await expect(searcher.quick(spine)).resolves.toBe(sure);
    await searcher.quick(spine);
    await expect(searcher.thorough(spine)).resolves.toBe(none);
    expect(inner.quick).toHaveBeenCalledWith(spine);

    expect(timer.spans()).toEqual({
      quick: { n: 2, ms: 8, max: 4, hits: 2 },
      thorough: { n: 1, ms: 9, max: 9, hits: 0 },
    });
  });

  it("counts a failed search as a miss, and lets its error through", async () => {
    const timer = createScanTimer(fakeClock().clock);
    const failure = new Error("offline");
    const inner: ShelfSearcher = { learn: vi.fn(), quick: vi.fn(), thorough: vi.fn(() => Promise.reject(failure)) };
    await expect(timeSearcher(inner, timer).thorough({ title: "ONE" })).rejects.toBe(failure);
    expect(timer.spans().thorough).toEqual({ n: 1, ms: 0, max: 0, hits: 0 });
  });
});

describe("photoTiming", () => {
  it("builds the row of a photo from its marks, and the stages between them", () => {
    const { clock, tick } = fakeClock();
    const timer = createScanTimer(clock);
    tick(100);
    timer.mark("turn", true);
    tick(400);
    timer.mark("download", true);
    tick(100);
    timer.mark("spines");
    timer.add("spine.read", 50);
    tick(1000);
    timer.mark("readDone");
    tick(250);

    const row = photoTiming(timer, FACTS);

    expect(row).toMatchObject({
      kind: "photo",
      outcome: "done",
      engine: "models",
      photos: 2,
      spines: 12,
      books: 9,
      queued_ms: 100,
      prepare_ms: 500,
      read_ms: 1000,
      search_ms: 250,
      total_ms: 1850,
    });
    expect(row.details).toEqual({
      marks: { download: 500 },
      spans: { "spine.read": { n: 1, ms: 50, max: 50 } },
      statuses: { found: 5, likely: 1, choose: 2, notFound: 3, duplicate: 1, ignored: 0 },
      hidden: true,
    });
  });

  it("gives null for a stage whose marks are missing", () => {
    const { clock, tick } = fakeClock();
    const timer = createScanTimer(clock);
    tick(30);
    timer.mark("turn", true);
    tick(70);

    expect(photoTiming(timer, { ...FACTS, outcome: "stopped" })).toMatchObject({
      outcome: "stopped",
      queued_ms: 30,
      prepare_ms: null,
      read_ms: null,
      search_ms: null,
      total_ms: 100,
    });
  });
});

describe("logScanTiming", () => {
  const row: ScanTiming = {
    kind: "photo",
    outcome: "done",
    engine: "ai",
    photos: 1,
    spines: 3,
    books: 2,
    queued_ms: 4.6,
    prepare_ms: 2.4,
    read_ms: null,
    search_ms: 10,
    total_ms: -3.6,
    details: { spans: {} },
  };

  it("sends the row to scan_timings, with the app version, the agent and the known device facts", () => {
    Object.defineProperty(navigator, "hardwareConcurrency", { value: 8, configurable: true });
    Object.defineProperty(navigator, "connection", { value: { effectiveType: "4g" }, configurable: true });
    try {
      logScanTiming(row);

      expect(mocks.rest).toHaveBeenCalledWith(
        "/scan_timings",
        expect.objectContaining({ method: "POST", headers: { Prefer: "return=minimal" } })
      );
      const body = sentBody();
      expect(body).toMatchObject({
        kind: "photo",
        outcome: "done",
        engine: "ai",
        photos: 1,
        spines: 3,
        books: 2,
        queued_ms: 5,
        prepare_ms: 2,
        read_ms: null,
        search_ms: 10,
        total_ms: 0,
      });
      expect(body.details).toEqual({ spans: {}, device: { cores: 8, connection: "4g" } });
      expect(typeof body.app_version).toBe("string");
      expect(body.app_version).not.toBe("");
      expect(body).not.toHaveProperty("user_email");
    } finally {
      delete (navigator as { hardwareConcurrency?: number }).hardwareConcurrency;
      delete (navigator as { connection?: unknown }).connection;
    }
  });

  it("sends nothing when nobody is signed in", () => {
    mocks.hub.user = null;
    logScanTiming(row);
    expect(mocks.rest).not.toHaveBeenCalled();
  });

  it("does not throw when the request fails, and does not hold the scan", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    mocks.rest.mockRejectedValueOnce(new Error("down"));
    expect(() => logScanTiming(row)).not.toThrow();
    await vi.waitFor(() => expect(info).toHaveBeenCalled());

    mocks.rest.mockImplementationOnce(() => {
      throw new Error("sync down");
    });
    expect(() => logScanTiming(row)).not.toThrow();
  });

  it("never puts a title, a text read on a spine or a picture in a row", async () => {
    const { clock, tick } = fakeClock();
    const timer = createScanTimer(clock);
    const spine: DetectedSpine = { title: "SECRET TITLE", image: "data:image/jpeg;base64,SECRETPIXELS" };
    const inner: ShelfSearcher = { learn: vi.fn(), quick: vi.fn(async () => sure), thorough: vi.fn(async () => none) };
    const reader: ShelfReader = async (_photo, events) => {
      events.onSpines([{ id: "a", image: spine.image }]);
      events.onReading?.("a");
      tick(5);
      events.onRead("a", [spine]);
    };
    const events = { onSpines: vi.fn(), onRead: vi.fn() };
    await timeReader(reader, timer)(photo, events);
    await timeSearcher(inner, timer).quick(spine);

    logScanTiming(photoTiming(timer, FACTS));

    expect(JSON.stringify(mocks.rest.mock.calls)).not.toContain("SECRET");
  });
});
