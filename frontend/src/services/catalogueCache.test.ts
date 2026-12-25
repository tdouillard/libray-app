import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hub: { user: null as null | { id: string } },
  rest: vi.fn<(path: string, init: unknown) => Promise<unknown>>(),
}));
vi.mock("./hub", () => ({ hub: mocks.hub, rest: mocks.rest }));

type CatalogueCache = typeof import("./catalogueCache");

/* Loads catalogueCache afresh: its state (failures, the queue, the queries asked) is per page load. */
async function load(): Promise<CatalogueCache> {
  vi.resetModules();
  return import("./catalogueCache");
}

/* A promise the test settles by hand. */
function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/* Lets pending promise callbacks run. */
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

const CQL = '(bib.anywhere all "astérix gaulois")';
const apiError = (status: number) => Object.assign(new Error(`status ${status}`), { status });

beforeEach(() => {
  mocks.hub.user = { id: "u1" };
  mocks.rest.mockReset().mockResolvedValue(undefined);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("cachedPage", () => {
  it("returns the kept answer, asked with the RPC and the query's parameters", async () => {
    mocks.rest.mockResolvedValue("<srw:searchRetrieveResponse/>");
    const { cachedPage } = await load();

    await expect(cachedPage(CQL, 20)).resolves.toBe("<srw:searchRetrieveResponse/>");
    expect(mocks.rest).toHaveBeenCalledWith("/rpc/catalogue_page", {
      method: "POST",
      body: { cql: CQL, max_records: 20 },
    });
  });

  it("returns null without asking when signed out", async () => {
    mocks.hub.user = null;
    const { cachedPage } = await load();

    await expect(cachedPage(CQL, 20)).resolves.toBeNull();
    expect(mocks.rest).not.toHaveBeenCalled();
  });

  it("returns null without asking for an invalid query or page size", async () => {
    const { cachedPage } = await load();

    await expect(cachedPage("", 20)).resolves.toBeNull();
    await expect(cachedPage("a".repeat(1501), 20)).resolves.toBeNull();
    await expect(cachedPage("a", 0)).resolves.toBeNull();
    await expect(cachedPage("a", 201)).resolves.toBeNull();
    await expect(cachedPage("a", 1.5)).resolves.toBeNull();
    expect(mocks.rest).not.toHaveBeenCalled();
  });

  it("counts characters as the database does: 1500 code points are valid, even when they are 3000 UTF-16 units", async () => {
    mocks.rest.mockResolvedValue(null);
    const { cachedPage } = await load();

    await cachedPage("😀".repeat(1500), 20);
    expect(mocks.rest).toHaveBeenCalledTimes(1);
  });

  it("returns null when the answer is slower than 800 ms, and a late answer does not reach the search", async () => {
    const late = deferred<string>();
    mocks.rest.mockReturnValue(late.promise);
    const { cachedPage } = await load();

    const answer = cachedPage(CQL, 20);
    await vi.advanceTimersByTimeAsync(800);
    await expect(answer).resolves.toBeNull();
    late.resolve("<late/>");
  });

  it("returns null at once when the search is aborted", async () => {
    mocks.rest.mockReturnValue(new Promise(() => {}));
    const { cachedPage } = await load();
    const controller = new AbortController();

    const answer = cachedPage(CQL, 20, controller.signal);
    controller.abort();
    await expect(answer).resolves.toBeNull();
    await expect(cachedPage(CQL, 20, controller.signal)).resolves.toBeNull();
  });

  it("never rejects: a failed call gives null", async () => {
    mocks.rest.mockRejectedValue(new Error("network"));
    const { cachedPage } = await load();

    await expect(cachedPage(CQL, 20)).resolves.toBeNull();
  });

  it("never rejects: a call that throws synchronously gives null", async () => {
    mocks.rest.mockImplementation(() => {
      throw new Error("boom");
    });
    const { cachedPage } = await load();

    await expect(cachedPage(CQL, 20)).resolves.toBeNull();
  });

  it("treats a non-text answer (the RPC returned null) as unknown", async () => {
    mocks.rest.mockResolvedValue(null);
    const { cachedPage } = await load();

    await expect(cachedPage(CQL, 20)).resolves.toBeNull();
  });
});

describe("keepPage", () => {
  it("asks the database to keep the answer, with the same parameters", async () => {
    const { keepPage } = await load();

    keepPage(CQL, 20);
    await flush();
    expect(mocks.rest).toHaveBeenCalledWith("/rpc/keep_catalogue_page", {
      method: "POST",
      body: { cql: CQL, max_records: 20 },
    });
  });

  it("asks once per query and page size in a page load", async () => {
    const { keepPage } = await load();

    keepPage(CQL, 20);
    keepPage(CQL, 20);
    keepPage(CQL, 50);
    await flush();
    expect(mocks.rest).toHaveBeenCalledTimes(2);
  });

  it("does nothing when signed out, and asks once signed in", async () => {
    mocks.hub.user = null;
    const { keepPage } = await load();

    keepPage(CQL, 20);
    await flush();
    expect(mocks.rest).not.toHaveBeenCalled();

    mocks.hub.user = { id: "u1" };
    keepPage(CQL, 20);
    await flush();
    expect(mocks.rest).toHaveBeenCalledTimes(1);
  });

  it("does nothing for an invalid query", async () => {
    const { keepPage } = await load();

    keepPage("", 20);
    keepPage("a", 201);
    await flush();
    expect(mocks.rest).not.toHaveBeenCalled();
  });

  it("keeps at most 2 requests at once, and starts the next one as one ends", async () => {
    const pending = [deferred(), deferred(), deferred(), deferred(), deferred()];
    mocks.rest.mockImplementation(() => pending[mocks.rest.mock.calls.length - 1]?.promise ?? Promise.resolve());
    const { keepPage } = await load();

    for (let i = 0; i < 5; i += 1) keepPage(`query ${i}`, 20);
    await flush();
    expect(mocks.rest).toHaveBeenCalledTimes(2);

    pending[0].resolve(undefined);
    await flush();
    expect(mocks.rest).toHaveBeenCalledTimes(3);
    expect(mocks.rest.mock.calls[2][1]).toEqual({ method: "POST", body: { cql: "query 2", max_records: 20 } });
  });

  it("never rejects, even when the call fails", async () => {
    mocks.rest.mockRejectedValue(new Error("network"));
    const { keepPage } = await load();

    expect(() => keepPage(CQL, 20)).not.toThrow();
    await flush();
  });
});

describe("the last query, sent once more", () => {
  it("is sent again 40 s after the last keep call went out, and only once", async () => {
    const { keepPage } = await load();

    keepPage("scan last", 20);
    await flush();
    expect(mocks.rest).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(39_999);
    expect(mocks.rest).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.rest).toHaveBeenCalledTimes(2);
    expect(mocks.rest.mock.calls[1]).toEqual(["/rpc/keep_catalogue_page", { method: "POST", body: { cql: "scan last", max_records: 20 } }]);

    // Sent by the timer, it does not start another one.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(mocks.rest).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("counts 40 s from the last query that went out", async () => {
    const { keepPage } = await load();

    keepPage("first", 20);
    await vi.advanceTimersByTimeAsync(20_000);
    keepPage("second", 20);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.rest).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.rest).toHaveBeenCalledTimes(3);
    expect(mocks.rest.mock.calls[2][1]).toEqual({ method: "POST", body: { cql: "second", max_records: 20 } });
  });

  it("is not moved by a query that was already asked in this page load", async () => {
    const { keepPage } = await load();

    keepPage("once", 20);
    await vi.advanceTimersByTimeAsync(30_000);
    keepPage("once", 20);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.rest).toHaveBeenCalledTimes(2);
  });

  it("has no timer when nothing was sent", async () => {
    mocks.hub.user = null;
    const { keepPage } = await load();

    keepPage(CQL, 20);
    keepPage("", 20);
    await flush();
    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.rest).not.toHaveBeenCalled();
  });

  it("is not sent once the app has stopped asking", async () => {
    mocks.rest.mockRejectedValueOnce(apiError(404));
    const { keepPage } = await load();

    keepPage("gone", 20);
    await flush();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(mocks.rest).toHaveBeenCalledTimes(1);
  });
});

describe("stopping", () => {
  it("stops both calls after 3 failures in a row", async () => {
    mocks.rest.mockRejectedValue(new Error("network"));
    const { cachedPage, keepPage } = await load();

    await cachedPage("a", 20);
    await cachedPage("b", 20);
    await cachedPage("c", 20);
    expect(mocks.rest).toHaveBeenCalledTimes(3);

    await expect(cachedPage(CQL, 20)).resolves.toBeNull();
    keepPage(CQL, 20);
    await flush();
    expect(mocks.rest).toHaveBeenCalledTimes(3);
  });

  it("a success resets the count of failures", async () => {
    mocks.rest
      .mockRejectedValueOnce(new Error("network"))
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce("<ok/>")
      .mockRejectedValueOnce(new Error("network"))
      .mockRejectedValueOnce(new Error("network"))
      .mockRejectedValueOnce(new Error("network"));
    const { cachedPage } = await load();

    await cachedPage("a", 20);
    await cachedPage("b", 20);
    await expect(cachedPage("c", 20)).resolves.toBe("<ok/>");
    await cachedPage("d", 20);
    await cachedPage("e", 20);
    await cachedPage("f", 20);
    expect(mocks.rest).toHaveBeenCalledTimes(6);
    await cachedPage("g", 20);
    expect(mocks.rest).toHaveBeenCalledTimes(6);
  });

  it("stops at once when the function is missing (404, before the migration)", async () => {
    mocks.rest.mockRejectedValue(apiError(404));
    const { cachedPage, keepPage } = await load();

    await cachedPage("a", 20);
    keepPage(CQL, 20);
    await flush();
    await cachedPage("b", 20);
    expect(mocks.rest).toHaveBeenCalledTimes(1);
  });

  it("counts a keep failure with the cached-page failures", async () => {
    mocks.rest.mockRejectedValue(new Error("network"));
    const { cachedPage, keepPage } = await load();

    keepPage("a", 20);
    keepPage("b", 20);
    await flush();
    await cachedPage("c", 20);
    expect(mocks.rest).toHaveBeenCalledTimes(3);
  });

  it("asks again after the page is reloaded", async () => {
    mocks.rest.mockRejectedValue(apiError(404));
    const first = await load();
    await first.cachedPage("a", 20);

    mocks.rest.mockReset().mockResolvedValue("<ok/>");
    const reloaded = await load();
    await expect(reloaded.cachedPage(CQL, 20)).resolves.toBe("<ok/>");
  });
});
