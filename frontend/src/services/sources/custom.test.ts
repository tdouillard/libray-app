import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CatalogueError } from "../catalogueError";
import { askSource, toCatalogueRecords, toSeriesTotal, toTextSource } from "./custom";
import type { CustomSource, SourceDefinition, SourceOperation } from "./types";

const mocks = vi.hoisted(() => ({ rest: vi.fn() }));
vi.mock("../hub", async (importOriginal) => ({ ...(await importOriginal<typeof import("../hub")>()), rest: mocks.rest }));

const operation = (patch: Partial<SourceOperation>): SourceOperation => ({ method: "GET", url: "https://added.test/s", items: "", fields: {}, ...patch });

const definition = (patch: Partial<SourceDefinition>): SourceDefinition => ({
  transport: "browser",
  format: "json",
  headers: {},
  operations: {},
  ...patch,
});

const source = (def: SourceDefinition, patch: Partial<CustomSource> = {}): CustomSource => ({
  id: "mine",
  name: "Mine",
  enabled: true,
  definition: def,
  daily_limit: null,
  cache_days: 7,
  has_key: false,
  ...patch,
});

/** The fetch stub: every call answers `body` (a Response is made for each call). */
function stubFetch(body: string | (() => Response) = "[]") {
  const fetchMock = vi.fn(async () => (typeof body === "function" ? body() : new Response(body, { status: 200 })));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const sentTo = (fetchMock: ReturnType<typeof stubFetch>, call = 0) => {
  const [url, init] = fetchMock.mock.calls[call] as unknown as [string, RequestInit];
  return { url, init };
};

beforeEach(() => {
  mocks.rest.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("askSource, sent by the browser", () => {
  it("encodes the query in a GET address, with $& kept as text", async () => {
    const fetchMock = stubFetch();
    const query = 'a&b=c d/é "x" $& $$';
    const def = definition({ operations: { search: operation({ url: "https://added.test/s?q={query}" }) } });

    await askSource(source(def), "search", query);

    const { url, init } = sentTo(fetchMock);
    expect(url).toBe(`https://added.test/s?q=${encodeURIComponent(query)}`);
    expect(url).not.toContain('"');
    expect(init.method).toBe("GET");
  });

  it("puts the query in a POST body as a JSON string, and sends the headers of the definition", async () => {
    const fetchMock = stubFetch();
    const query = 'He said "hi" \\ and $& $1';
    const def = definition({
      headers: { "X-Client": "libray" },
      operations: { search: operation({ method: "POST", url: "https://added.test/search", body: '{"q":"{query}","n":2}' }) },
    });

    await askSource(source(def), "search", query);

    const { url, init } = sentTo(fetchMock);
    expect(url).toBe("https://added.test/search");
    expect(JSON.parse(String(init.body))).toEqual({ q: query, n: 2 });
    expect(init.headers).toEqual({ "X-Client": "libray", "Content-Type": "application/json" });
  });

  it("does not read $& in a query as a replacement pattern", async () => {
    const fetchMock = stubFetch();
    const def = definition({ operations: { search: operation({ method: "POST", url: "https://added.test/s", body: '{"q":"{query}"}' }) } });

    await askSource(source(def), "search", "$&");

    expect(JSON.parse(String(sentTo(fetchMock).init.body))).toEqual({ q: "$&" });
  });

  it("rejects as aborted when the search was already stopped", async () => {
    stubFetch();
    const controller = new AbortController();
    controller.abort();
    const def = definition({ operations: { search: operation({}) } });

    const failure = await askSource(source(def), "search", "x", controller.signal).catch((error: Error) => error.name);
    expect(failure).toBe("AbortError");
  });

  it("downloads a CSV file once for every question, and again after a failure", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue(new Response("isbn,title\n", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const def = definition({ format: "csv", operations: { isbn: operation({ url: "https://csv.test/books.csv" }) } });
    const mine = source(def);

    await expect(askSource(mine, "isbn", "9782344059487")).rejects.toBeInstanceOf(CatalogueError);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await askSource(mine, "isbn", "9782344059487");
    await askSource(mine, "isbn", "9782800115948");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("askSource, sent by the database", () => {
  it("calls the source_fetch RPC with the id, the capability and the query", async () => {
    mocks.rest.mockResolvedValueOnce({ status: 200, body: "[]" });
    const def = definition({ transport: "server", operations: { search: operation({}) } });

    await expect(askSource(source(def), "search", "Strike")).resolves.toEqual([]);

    expect(mocks.rest).toHaveBeenCalledWith("/rpc/source_fetch", {
      method: "POST",
      body: { source_id: "mine", capability: "search", query: "Strike" },
    });
  });

  it("turns a 429 answer of the catalogue into a CatalogueError with that status", async () => {
    mocks.rest.mockResolvedValueOnce({ status: 429, body: "" });
    const def = definition({ transport: "server", operations: { search: operation({}) } });

    const failure = await askSource(source(def), "search", "Strike").catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(CatalogueError);
    expect(failure).toMatchObject({ status: 429 });
  });

  it("fails when the database sends no answer", async () => {
    mocks.rest.mockResolvedValueOnce(null);
    const def = definition({ transport: "server", operations: { search: operation({}) } });

    await expect(askSource(source(def), "search", "Strike")).rejects.toBeInstanceOf(CatalogueError);
  });
});

describe("the shapes the app works with", () => {
  it("keeps the records that have an ISBN and a title, for a search", () => {
    const records = toCatalogueRecords([
      { isbn: "9782344059487", title: "Goetz" },
      { title: "No ISBN" },
      { isbn: "9782800115948" },
    ]);
    expect(records.map((record) => record.isbn)).toEqual(["9782344059487"]);
  });

  it("takes the largest count of volumes of a series, or none", () => {
    expect(toSeriesTotal([{ volumes: 10 }, { volumes: 12 }])).toBe(12);
    expect(toSeriesTotal([{ title: "no count" }])).toBeNull();
  });

  it("is a last resort only when the source has a daily limit", () => {
    expect(toTextSource(source(definition({}), { daily_limit: null })).lastResort).toBe(false);
    expect(toTextSource(source(definition({}), { daily_limit: 20 })).lastResort).toBe(true);
  });
});
