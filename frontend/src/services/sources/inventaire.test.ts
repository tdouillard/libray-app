import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CACHE_SIZE, MIN_SCORE, PAUSE_MS } from "./inventaire";
import type { TextSource } from "./types";
import type { CatalogueRecord } from "../shelfMatchTypes";
import blacksad from "./__fixtures__/inventaire-blacksad.json";
import sageFemme from "./__fixtures__/inventaire-sage-femme.json";
import annaStuart from "./__fixtures__/inventaire-search-anna-stuart.json";
import atomka from "./__fixtures__/inventaire-atomka.json";
import isbnAnswers from "./__fixtures__/inventaire-isbn-labyrinthes.json";

/** The module keeps the pause and the answers: each test loads a fresh one, and localStorage is cleared. */
let inventaire: TextSource;
let recordOfIsbn: (isbn: string, signal?: AbortSignal) => Promise<CatalogueRecord | null>;

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  ({ inventaire, inventaireRecordOfIsbn: recordOfIsbn } = await import("./inventaire"));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

interface Fixture {
  search: unknown;
  reverse: { uris: string[] };
  entities: Record<string, unknown>;
}

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const status = (code: number) => ({ ok: false, status: code, json: async () => ({}) });

/**
 * Inventaire as the fixtures answer it: the search, the editions of the work (reverse-claims), and the entities asked by
 * uri. Every request is logged, so a test can count them.
 */
function serve(fixture: Fixture, search: unknown = fixture.search) {
  return vi.fn(async (url: string) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/api/search")) return ok(search);
    if (parsed.pathname.endsWith("/entities/reverse-claims")) return ok({ uris: fixture.reverse.uris });
    if (parsed.pathname.endsWith("/entities/by-uris")) {
      const uris = (parsed.searchParams.get("uris") ?? "").split("|");
      const entities = Object.fromEntries(uris.filter((uri) => uri in fixture.entities).map((uri) => [uri, fixture.entities[uri]]));
      return ok({ entities, redirects: {} });
    }
    throw new Error(`unexpected request ${url}`);
  });
}

const requestsOf = (mock: ReturnType<typeof serve>) => mock.mock.calls.map(([url]) => new URL(String(url)).pathname.split("/").pop());
/** The words sent to the search endpoint, in the order of the requests. */
const searchesOf = (mock: { mock: { calls: unknown[][] } }) =>
  mock.mock.calls
    .map(([url]) => new URL(String(url)))
    .filter((url) => url.pathname.endsWith("/api/search"))
    .map((url) => url.searchParams.get("search"));

describe("inventaire: the records of the editions", () => {
  it("gives one record per edition with an ISBN, with its title, series, volume, authors, publisher, year and language", async () => {
    vi.stubGlobal("fetch", serve(blacksad as Fixture));
    const records = await inventaire.search("blacksad ame rouge");

    const french = records.find((record) => record.isbn === "9782205147254");
    expect(french).toMatchObject({
      title: "Âme Rouge",
      series: "Blacksad",
      volume: 3,
      author: "Juan Díaz Canales, Juanjo Guarnido",
      authors: ["Juan Díaz Canales", "Juanjo Guarnido"],
      publisher: "Dargaud",
      year: 2005,
      french: true,
      extra: "Blacksad - tome 3 - Ame rouge",
    });
  });

  it("reads the Italian edition as not French, and the edition without publisher without one", async () => {
    vi.stubGlobal("fetch", serve(blacksad as Fixture));
    const records = await inventaire.search("blacksad ame rouge");

    expect(records.find((record) => record.isbn === "9788888545691")).toMatchObject({ title: "Âme Rouge", french: false, publisher: undefined });
    expect(records.find((record) => record.isbn === "9782205055641")).toMatchObject({ publisher: undefined, extra: "Blacksad - Âme Rouge" });
  });

  it("keeps an intégrale (an edition of several works) as collected, with no series volume, and to be checked", async () => {
    vi.stubGlobal("fetch", serve(blacksad as Fixture));
    const records = await inventaire.search("blacksad ame rouge");

    expect(records.find((record) => record.isbn === "9782205073980")).toMatchObject({
      title: "Blacksad - L'intégrale",
      collected: true,
      needsCheck: true,
      author: "Juan Díaz Canales, Juanjo Guarnido",
    });
    expect(records.find((record) => record.isbn === "9782205073980")?.volume).toBeUndefined();
  });

  it("keeps a compilation of three novels as collected, and the edition of one novel as a single book", async () => {
    vi.stubGlobal("fetch", serve(atomka as Fixture));
    const records = await inventaire.search("atomka thilliez");

    expect(records.find((record) => record.isbn === "9782266262323")).toMatchObject({
      title: "Le Syndrome E - [Gataca] - Atom[ka]",
      collected: true,
      needsCheck: true,
    });
    const novel = records.find((record) => record.isbn === "9782265093560");
    expect(novel).toMatchObject({ title: "Atomka", year: 2012, french: true });
    expect(novel?.collected).toBeUndefined();
  });

  it("gives a title without series to a work without one (the title of its edition)", async () => {
    vi.stubGlobal("fetch", serve(sageFemme as Fixture));
    const [record] = await inventaire.search("sage-femme auschwitz anna stuart");

    expect(record).toMatchObject({
      isbn: "9782290396391",
      title: "La sage-femme d'Auschwitz",
      author: "Anna Stuart",
      year: 2024,
      french: true,
    });
    expect(record.series).toBeUndefined();
    expect(record.volume).toBeUndefined();
  });

  it("leaves out an edition without an ISBN", async () => {
    const fixture = structuredClone(blacksad) as Fixture;
    for (const [uri, entity] of Object.entries(fixture.entities)) {
      if (uri === "inv:5ff7506a618ed1f61bcf6d46400afaf3") delete (entity as { claims: Record<string, unknown> }).claims["wdt:P212"];
    }
    vi.stubGlobal("fetch", serve(fixture));
    const isbns = (await inventaire.search("blacksad ame rouge")).map((record) => record.isbn);

    expect(isbns).not.toContain("9782205147254");
    expect(isbns).toContain("9782205055641");
  });

  it("gives each ISBN once", async () => {
    vi.stubGlobal("fetch", serve(blacksad as Fixture));
    const isbns = (await inventaire.search("blacksad ame rouge")).map((record) => record.isbn);
    expect(new Set(isbns).size).toBe(isbns.length);
  });

  it("is a last resort source", () => {
    expect(inventaire.lastResort).toBe(true);
  });
});

describe("inventaire: the noise of the search", () => {
  it("reads only the works above the minimum score: the noise of the answer has no editions read", async () => {
    const fetch = serve(blacksad as Fixture);
    vi.stubGlobal("fetch", fetch);
    await inventaire.search("blacksad ame rouge");

    // The answer holds "Le Rouge et le Noir" (score 493) and others under the minimum: only "Âme Rouge" is read.
    expect(requestsOf(fetch).filter((name) => name === "reverse-claims")).toHaveLength(1);
  });

  it("drops a work with the words of the text but a score under the minimum", async () => {
    const low = structuredClone(blacksad.search) as { results: Array<{ _score: number }> };
    low.results[0]._score = MIN_SCORE - 1;
    const fetch = serve(blacksad as Fixture, low);
    vi.stubGlobal("fetch", fetch);

    expect(await inventaire.search("blacksad ame rouge")).toEqual([]);
    expect(requestsOf(fetch).filter((name) => name === "reverse-claims")).toHaveLength(0);
  });

  it("finds nothing for a text that no work holds, with no request for the editions", async () => {
    const fetch = serve(sageFemme as Fixture, annaStuart);
    vi.stubGlobal("fetch", fetch);
    // "anna stuart": the hits score high, but neither label nor description holds the words.
    expect(await inventaire.search("anna stuart")).toEqual([]);
    expect(requestsOf(fetch)).toEqual(["search"]);
  });

  it("retries once with the first half of the words for a text of 4 words or more, then reads one work (at most 5 requests)", async () => {
    // The full text finds nothing; the first half of its words finds the work.
    const fetch = vi
      .fn()
      .mockImplementationOnce(async () => ok({ results: [], total: 0 }))
      .mockImplementation(async (url: string) => serve(sageFemme as Fixture)(url));
    vi.stubGlobal("fetch", fetch);
    const records = await inventaire.search("sage-femme auschwitz anna stuart");

    expect(searchesOf(fetch)).toEqual(["sage femme auschwitz anna stuart", "sage femme auschwitz"]);
    expect(records.map((record) => record.isbn)).toEqual(["9782290396391"]);
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it("does not retry a text of 3 words: a retry is a search more", async () => {
    const fetch = serve(sageFemme as Fixture, { results: [], total: 0 });
    vi.stubGlobal("fetch", fetch);
    expect(await inventaire.search("sage femme auschwitz")).toEqual([]);
    expect(searchesOf(fetch)).toEqual(["sage femme auschwitz"]);
  });

  it("sends only the words of the text, without punctuation", async () => {
    const fetch = serve(sageFemme as Fixture);
    vi.stubGlobal("fetch", fetch);
    await inventaire.search("Sage-femme  d'Auschwitz, Anna (Stuart)");

    const [url] = fetch.mock.calls[0] as unknown as [string];
    expect(new URL(url).searchParams.get("search")).toBe("sage femme auschwitz anna stuart");
    expect(new URL(url).searchParams.get("lang")).toBe("fr");
  });
});

describe("inventaire: the answers that fail or are empty", () => {
  it("gives an empty list for an empty answer, after the search and its one retry", async () => {
    const fetch = serve(sageFemme as Fixture, { results: [], total: 0 });
    vi.stubGlobal("fetch", fetch);
    expect(await inventaire.search("un livre qui n'existe pas")).toEqual([]);
    expect(requestsOf(fetch)).toEqual(["search", "search"]);
  });

  it("gives an empty list for an empty text, without any request", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await inventaire.search("  ")).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects with the status of an HTTP error, as overloaded when the catalogue is", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => status(503)));
    const error = await inventaire.search("blacksad").catch((caught: unknown) => caught);
    expect(error).toHaveProperty("name", "CatalogueError");
    expect(error).toMatchObject({ status: 503, overloaded: true });
  });

  it("rejects a plain HTTP error (404) as a failure of the request", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => status(404)));
    const error = await inventaire.search("blacksad").catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: 404, overloaded: false });
  });

  it("rejects an answer that is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      }))
    );
    const error = await inventaire.search("blacksad").catch((caught: unknown) => caught);
    expect(error).toHaveProperty("name", "CatalogueError");
  });

  it("stops with the abort of the user, as an AbortError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))
      )
    );
    const controller = new AbortController();
    const pending = inventaire.search("blacksad ame rouge", controller.signal).catch((caught: unknown) => caught);
    controller.abort();
    const thrown = await pending;
    expect(thrown).toHaveProperty("name", "AbortError");
    expect(thrown).not.toHaveProperty("name", "CatalogueError");
  });
});

describe("inventaire: the pause after a 429", () => {
  const T0 = new Date("2026-12-28T10:00:00Z");

  it("gives an empty list for a 429 and keeps the end of the 30-minute pause in localStorage", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.stubGlobal("fetch", vi.fn(async () => status(429)));

    expect(await inventaire.search("blacksad ame rouge")).toEqual([]);
    expect(localStorage.getItem("inventaire.pausedUntil")).toBe(String(T0.getTime() + PAUSE_MS));
    expect(PAUSE_MS).toBe(30 * 60 * 1000);
  });

  it("makes no request at all while paused, for any text", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.stubGlobal("fetch", vi.fn(async () => status(429)));
    await inventaire.search("blacksad ame rouge");

    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.setSystemTime(T0.getTime() + PAUSE_MS - 1);
    expect(await inventaire.search("un tesson d'eternite")).toEqual([]);
    expect(await inventaire.search("blacksad ame rouge")).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the pause after a page reload: a new module, the same localStorage", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.stubGlobal("fetch", vi.fn(async () => status(429)));
    await inventaire.search("blacksad ame rouge");

    vi.resetModules();
    const reloaded = (await import("./inventaire")).inventaire;
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await reloaded.search("un tesson d'eternite")).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("asks again once the 30 minutes are over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.stubGlobal("fetch", vi.fn(async () => status(429)));
    await inventaire.search("blacksad ame rouge");

    const fetch = serve(blacksad as Fixture);
    vi.stubGlobal("fetch", fetch);
    vi.setSystemTime(T0.getTime() + PAUSE_MS);
    const records = await inventaire.search("blacksad ame rouge");
    expect(records.map((record) => record.isbn)).toContain("9782205147254");
    expect(fetch).toHaveBeenCalled();
  });

  it("pauses on a 429 of a later request too (the editions), and gives an empty list", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    const search = serve(blacksad as Fixture);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (new URL(url).pathname.endsWith("/by-uris") ? status(429) : search(url)))
    );

    expect(await inventaire.search("blacksad ame rouge")).toEqual([]);
    expect(localStorage.getItem("inventaire.pausedUntil")).toBe(String(T0.getTime() + PAUSE_MS));
  });

  it("rejects the other errors without pausing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => status(500)));
    await expect(inventaire.search("blacksad ame rouge")).rejects.toHaveProperty("name", "CatalogueError");
    expect(localStorage.getItem("inventaire.pausedUntil")).toBeNull();

    const fetch = serve(blacksad as Fixture);
    vi.stubGlobal("fetch", fetch);
    expect((await inventaire.search("blacksad ame rouge")).length).toBeGreaterThan(0);
    expect(fetch).toHaveBeenCalled();
  });

  it("holds for the page load when localStorage cannot be read or written", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    vi.stubGlobal("fetch", vi.fn(async () => status(429)));
    expect(await inventaire.search("blacksad ame rouge")).toEqual([]);

    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await inventaire.search("un tesson d'eternite")).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("inventaire: the answers kept for the page load", () => {
  it("answers a text searched again from memory, with no request", async () => {
    const fetch = serve(blacksad as Fixture);
    vi.stubGlobal("fetch", fetch);
    const first = await inventaire.search("blacksad ame rouge");
    const calls = fetch.mock.calls.length;

    expect(await inventaire.search("blacksad ame rouge")).toEqual(first);
    expect(fetch.mock.calls.length).toBe(calls);
  });

  it("uses the normalised words as the key: the same words in another form are the same answer", async () => {
    const fetch = serve(blacksad as Fixture);
    vi.stubGlobal("fetch", fetch);
    const first = await inventaire.search("blacksad ame rouge");
    const calls = fetch.mock.calls.length;

    expect(await inventaire.search("Blacksad,  Âme-Rouge !")).toEqual(first);
    expect(fetch.mock.calls.length).toBe(calls);
  });

  it("shares the request of callers asking for the same text at the same time", async () => {
    const fetch = serve(blacksad as Fixture);
    vi.stubGlobal("fetch", fetch);
    const [a, b] = await Promise.all([inventaire.search("blacksad ame rouge"), inventaire.search("blacksad ame rouge")]);

    expect(searchesOf(fetch)).toEqual(["blacksad ame rouge"]);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);
  });

  it("does not keep a failure: the next search asks again", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(status(500)).mockImplementation(async (url: string) => serve(blacksad as Fixture)(url));
    vi.stubGlobal("fetch", fetch);
    await expect(inventaire.search("blacksad ame rouge")).rejects.toHaveProperty("name", "CatalogueError");

    expect((await inventaire.search("blacksad ame rouge")).length).toBeGreaterThan(0);
    expect(searchesOf(fetch)).toEqual(["blacksad ame rouge", "blacksad ame rouge"]);
  });

  it("keeps the request going while one caller still waits: an abort of one caller does not break the other", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const inner = serve(blacksad as Fixture);
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      if (new URL(url).pathname.endsWith("/api/search")) await gate;
      expect(init.signal?.aborted).toBe(false);
      return inner(url);
    });
    vi.stubGlobal("fetch", fetch);

    const controller = new AbortController();
    const leaving = inventaire.search("blacksad ame rouge", controller.signal).catch((caught: unknown) => caught);
    const staying = inventaire.search("blacksad ame rouge");
    controller.abort();
    expect(await leaving).toHaveProperty("name", "AbortError");

    release();
    expect((await staying).length).toBeGreaterThan(0);
    expect(searchesOf(fetch)).toEqual(["blacksad ame rouge"]);
  });

  it("stops the request when its last caller aborts, and keeps nothing of it: the next search asks again", async () => {
    const fetch = vi.fn(
      (url: string, init: RequestInit) =>
        new Promise((resolve, reject) => {
          if (!new URL(url).pathname.endsWith("/api/search")) return resolve(serve(blacksad as Fixture)(url));
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        })
    );
    vi.stubGlobal("fetch", fetch);

    const controller = new AbortController();
    const pending = inventaire.search("blacksad ame rouge", controller.signal).catch((caught: unknown) => caught);
    controller.abort();
    expect(await pending).toHaveProperty("name", "AbortError");
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);

    const second = serve(blacksad as Fixture);
    vi.stubGlobal("fetch", second);
    expect((await inventaire.search("blacksad ame rouge")).length).toBeGreaterThan(0);
    expect(searchesOf(second)).toEqual(["blacksad ame rouge"]);
  });

  it("gives nothing for an aborted search started with an aborted signal, and makes no request", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const controller = new AbortController();
    controller.abort();
    await expect(inventaire.search("blacksad ame rouge", controller.signal)).rejects.toHaveProperty("name", "AbortError");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the last 50 texts: the 51st evicts the first one, which is asked again", async () => {
    const fetch = serve(sageFemme as Fixture, { results: [], total: 0 });
    vi.stubGlobal("fetch", fetch);
    expect(CACHE_SIZE).toBe(50);

    for (let index = 1; index <= CACHE_SIZE + 1; index += 1) await inventaire.search(`zz${index}`);
    expect(fetch).toHaveBeenCalledTimes(CACHE_SIZE + 1);

    await inventaire.search(`zz${CACHE_SIZE + 1}`);
    expect(fetch).toHaveBeenCalledTimes(CACHE_SIZE + 1);
    await inventaire.search("zz1");
    expect(fetch).toHaveBeenCalledTimes(CACHE_SIZE + 2);
  });
});

/** An answer of by-uris: the entities, the redirects and the uris not found, as the API gives them. */
interface ByUris {
  entities: Record<string, unknown>;
  redirects?: Record<string, string>;
  notFound?: string[];
}

/**
 * by-uris from answers: a uri the answers hold comes back under its own key; an `isbn:` uri with no redirect comes back
 * as the edition that carries the ISBN (the API does so too); anything else is notFound. `redirect` adds a redirection.
 */
function serveByUris(answers: ByUris[], redirect: Record<string, string> = {}) {
  const entities: Record<string, unknown> = Object.assign({}, ...answers.map((answer) => answer.entities));
  const redirects: Record<string, string> = Object.assign({}, ...answers.map((answer) => answer.redirects ?? {}), redirect);
  const carries = (entity: unknown, isbn: string) =>
    [...((entity as { claims?: Record<string, unknown[]> }).claims?.["wdt:P212"] ?? []), ...((entity as { claims?: Record<string, unknown[]> }).claims?.["wdt:P957"] ?? [])].some((value) =>
      String(value).replace(/[^0-9X]/gi, "").includes(isbn)
    );
  return vi.fn(async (url: string) => {
    const parsed = new URL(url);
    if (!parsed.pathname.endsWith("/entities/by-uris")) throw new Error(`unexpected request ${url}`);
    const found: Record<string, unknown> = {};
    const answered: Record<string, string> = {};
    const notFound: string[] = [];
    for (const uri of (parsed.searchParams.get("uris") ?? "").split("|")) {
      if (uri in redirects) {
        answered[uri] = redirects[uri];
        if (redirects[uri] in entities) found[redirects[uri]] = entities[redirects[uri]];
      } else if (uri in entities) {
        found[uri] = entities[uri];
      } else if (uri.startsWith("isbn:")) {
        const key = Object.keys(entities).find((entityUri) => carries(entities[entityUri], uri.slice(5)));
        if (key) found[key] = entities[key];
        else notFound.push(uri);
      } else {
        notFound.push(uri);
      }
    }
    return ok({ entities: found, redirects: answered, ...(notFound.length > 0 ? { notFound } : {}) });
  });
}

const labyrinthes: ByUris[] = [isbnAnswers["isbn-9782266332576"], isbnAnswers["work-labyrinthes"], isbnAnswers["names-labyrinthes"]] as ByUris[];

describe("inventaire by ISBN (the lookup of one book), with the real answers", () => {
  it("gives the record of 9782266332576 from the real answers: title, author, publisher, year", async () => {
    vi.stubGlobal("fetch", serveByUris(labyrinthes));
    expect(await recordOfIsbn("9782266332576")).toMatchObject({
      isbn: "9782266332576",
      title: "Labyrinthes",
      author: "Franck Thilliez",
      publisher: "Pocket",
      year: 2023,
      french: true,
    });
  });

  it("finds the edition by its ISBN claim, whatever key it is given under", async () => {
    const rekeyed = structuredClone(labyrinthes) as ByUris[];
    const [edition] = Object.keys(rekeyed[0].entities);
    rekeyed[0].entities = { "inv:some-other-key": rekeyed[0].entities[edition] };
    rekeyed[0].redirects = {};
    vi.stubGlobal("fetch", serveByUris(rekeyed));
    expect((await recordOfIsbn("9782266332576"))?.title).toBe("Labyrinthes");
  });

  it("finds the edition by its ISBN-10 claim (P957) when the ISBN-13 claim is missing", async () => {
    const onlyTen = structuredClone(labyrinthes) as ByUris[];
    for (const entity of Object.values(onlyTen[0].entities) as Array<{ claims: Record<string, unknown[]> }>) {
      delete entity.claims["wdt:P212"];
    }
    vi.stubGlobal("fetch", serveByUris(onlyTen));
    expect(await recordOfIsbn("9782266332576")).toMatchObject({ isbn: "9782266332576" });
  });

  it("gives nothing for the unknown 9782290411667 (the real notFound answer)", async () => {
    vi.stubGlobal("fetch", serveByUris([isbnAnswers["isbn-9782290411667"] as ByUris]));
    expect(await recordOfIsbn("9782290411667")).toBeNull();
  });

  it("does not use an edition that carries another ISBN (wrong-book protection)", async () => {
    // A redirection sends the unknown ISBN to the Labyrinthes edition: that edition does not carry it.
    vi.stubGlobal("fetch", serveByUris(labyrinthes, { "isbn:9782290411667": "inv:593a7ebbadc204c8b303d4a52475de33" }));
    expect(await recordOfIsbn("9782290411667")).toBeNull();
  });

  it("gives the series and volume of a volume of Blacksad", async () => {
    vi.stubGlobal("fetch", serveByUris([blacksad as ByUris]));
    expect(await recordOfIsbn("9782205147254")).toMatchObject({
      isbn: "9782205147254",
      series: "Blacksad",
      volume: 3,
      author: "Juan Díaz Canales, Juanjo Guarnido",
      publisher: "Dargaud",
      year: 2005,
    });
  });

  it("gives nothing, and sets the pause, on a 429; the next ISBN asks nothing while paused", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-28T10:00:00Z"));
    vi.stubGlobal("fetch", vi.fn(async () => status(429)));
    expect(await recordOfIsbn("9782266332576")).toBeNull();
    expect(localStorage.getItem("inventaire.pausedUntil")).toBe(String(Date.now() + PAUSE_MS));

    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await recordOfIsbn("9782266332576")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("rejects another HTTP error, so the lookup reports the source as failed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => status(500)));
    await expect(recordOfIsbn("9782266332576")).rejects.toHaveProperty("name", "CatalogueError");
  });
});
