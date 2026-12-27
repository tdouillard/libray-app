import { afterEach, describe, expect, it, vi } from "vitest";
import { CatalogueError } from "../shelfCatalogue";
import { MIN_SCORE, inventaire } from "./inventaire";
import blacksad from "./__fixtures__/inventaire-blacksad.json";
import sageFemme from "./__fixtures__/inventaire-sage-femme.json";
import annaStuart from "./__fixtures__/inventaire-search-anna-stuart.json";
import atomka from "./__fixtures__/inventaire-atomka.json";

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Fixture {
  search: unknown;
  reverse: { uris: string[] };
  entities: Record<string, unknown>;
}

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });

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

  it("retries once with the first half of the words, then reads one work (at most 5 requests)", async () => {
    // The full text finds nothing; the first half of its words finds the work.
    const fetch = vi
      .fn()
      .mockImplementationOnce(async () => ok({ results: [], total: 0 }))
      .mockImplementation(async (url: string) => serve(sageFemme as Fixture)(url));
    vi.stubGlobal("fetch", fetch);
    const records = await inventaire.search("sage-femme auschwitz anna stuart");

    const searches = fetch.mock.calls.map(([url]) => new URL(String(url))).filter((url) => url.pathname.endsWith("/api/search"));
    expect(searches.map((url) => url.searchParams.get("search"))).toEqual(["sage femme auschwitz anna stuart", "sage femme auschwitz"]);
    expect(records.map((record) => record.isbn)).toEqual(["9782290396391"]);
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(5);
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
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
    const error = await inventaire.search("blacksad").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CatalogueError);
    expect(error).toMatchObject({ status: 503, overloaded: true });
  });

  it("rejects a plain HTTP error (404) as a failure of the request", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));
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
    expect(error).toBeInstanceOf(CatalogueError);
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
    expect(thrown).not.toBeInstanceOf(CatalogueError);
  });
});
