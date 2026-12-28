import { isbn13To10 } from "./isbn";
import { hub } from "./hub";
import BOOKSTORE_HTML from "./__fixtures__/leslibraires-9782413091851.html?raw";
import { buildBookFormFromMetadata, cleanBnfCreator, fromCatalogueRecord, lookupBookByIsbn, lookupBookReport } from "./bookLookup";
import { setSourceRows } from "./sources/registry";
import type { SourceRow } from "./sources/types";
import { parseSruPage } from "./sources/swisscovery";
import labyrinthesXml from "./sources/__fixtures__/swisscovery-labyrinthes.xml?raw";
import isbnAnswers from "./sources/__fixtures__/inventaire-isbn-labyrinthes.json";

const BNF_XML = `<?xml version="1.0" encoding="UTF-8"?>
<srw:searchRetrieveResponse xmlns:srw="http://www.loc.gov/zing/srw/">
<srw:records><srw:record><srw:recordData>
<oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/" xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title>Goetz</dc:title>
<dc:creator>'Fane (1967-....)</dc:creator>
<dc:publisher>Glénat (Grenoble)</dc:publisher>
<dc:date>2026</dc:date>
<dc:description>Collection : Comix Buro</dc:description>
</oai_dc:dc>
</srw:recordData></srw:record></srw:records>
</srw:searchRetrieveResponse>`;

const EMPTY_SRU = '<?xml version="1.0"?><srw:searchRetrieveResponse xmlns:srw="http://www.loc.gov/zing/srw/"><srw:numberOfRecords>0</srw:numberOfRecords></srw:searchRetrieveResponse>';

function mockProviders(handlers: {
  openLibrary?: unknown;
  openLibrarySearch?: unknown;
  bnf?: string | ((url: string) => string);
  failOpenLibrary?: boolean;
  /** HTML the bookstore_page RPC answers (null = the bookstore has no page either). */
  bookstore?: string | null;
  /** swisscovery answer (SRU XML) by ISBN, and its HTTP status when it fails. */
  swisscovery?: string;
  swisscoveryStatus?: number;
  /** Inventaire answer for the by-uris requests, by the uris asked. */
  inventaire?: (uris: string[]) => unknown;
  /** The bookstore page request fails (HTTP error). */
  bookstoreError?: boolean;
  /** Any other address: its answer, or undefined to fall through to the handlers above. */
  other?: (url: string) => Response | undefined;
}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const elsewhere = handlers.other?.(url);
    if (elsewhere) return elsewhere;
    if (url.includes("openlibrary.org/search.json")) {
      return handlers.failOpenLibrary
        ? new Response("quota", { status: 429 })
        : new Response(JSON.stringify(handlers.openLibrarySearch ?? { docs: [] }), { status: 200 });
    }
    if (url.includes("openlibrary.org")) {
      return handlers.failOpenLibrary
        ? new Response("quota", { status: 429 })
        : new Response(JSON.stringify(handlers.openLibrary ?? {}), { status: 200 });
    }
    if (url.includes("catalogue.bnf.fr")) {
      const body = typeof handlers.bnf === "function" ? handlers.bnf(decodeURIComponent(url)) : handlers.bnf;
      return new Response(body ?? "<r/>", { status: 200 });
    }
    if (url.includes("sudoc.fr")) {
      return new Response("{}", { status: 404 });
    }
    if (url.includes("/rest/v1/rpc/bookstore_page")) {
      if (handlers.bookstoreError) return new Response("boom", { status: 500 });
      return new Response(JSON.stringify(handlers.bookstore ?? null), { status: 200 });
    }
    if (url.includes("swisscovery.slsp.ch")) {
      return new Response(handlers.swisscovery ?? EMPTY_SRU, { status: handlers.swisscoveryStatus ?? 200 });
    }
    if (url.includes("inventaire.io")) {
      const uris = (new URL(url).searchParams.get("uris") ?? "").split("|");
      return new Response(JSON.stringify(handlers.inventaire ? handlers.inventaire(uris) : { entities: {}, redirects: {}, notFound: uris }), {
        status: 200,
      });
    }
    throw new Error(`unexpected url ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** The bookstore page without the author lines (the title stays): a book whose author the bookstore does not give. */
const BOOKSTORE_NO_AUTHOR = BOOKSTORE_HTML.replaceAll('itemprop="author"', 'itemprop="writer"');

describe("lookupBookByIsbn", () => {
  beforeEach(() => {
    // jsdom never loads images: simulate "no cover on Open Library" instantly.
    vi.stubGlobal(
      "Image",
      class {
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onerror?.());
        }
      }
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("returns null without calling the network for an invalid ISBN", async () => {
    const fetchMock = mockProviders({});
    expect(await lookupBookByIsbn("123")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to the BnF when Open Library is rate limited", async () => {
    mockProviders({ failOpenLibrary: true, bnf: BNF_XML });

    const result = await lookupBookByIsbn("978-2-344-05948-7");

    expect(result).toMatchObject({
      title: "Goetz",
      author: "Fane",
      year: 2026,
      publisher: "Glénat",
      tags: ["Comix Buro"],
      sources: ["BnF"],
    });
  });

  it("merges providers, preferring Open Library and filling gaps from the BnF", async () => {
    const fetchMock = mockProviders({
      openLibrary: {
        "ISBN:9782344059487": {
          title: "Goetz (OL)",
          authors: [{ name: "Fane" }, { name: "Didier Cassegrain" }],
          cover: { large: "http://covers.openlibrary.org/b/id/1-L.jpg" },
        },
      },
      bnf: BNF_XML,
    });

    const result = await lookupBookByIsbn("9782344059487");

    expect(result).toMatchObject({
      title: "Goetz (OL)",
      author: "Fane, Didier Cassegrain",
      year: 2026,
      publisher: "Glénat",
      cover: "https://covers.openlibrary.org/b/id/1-L.jpg",
      sources: ["Open Library", "BnF"],
    });
    // Open Library + its search + BnF (Dublin Core for the record, UNIMARC for original title / collection) + Sudoc.
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("finds editions through the Open Library search endpoint", async () => {
    mockProviders({
      openLibrarySearch: {
        docs: [{ key: "/works/OL1W", title: "Last Hero Inuyashiki", author_name: ["Hiroya Oku"], cover_i: 7 }],
      },
    });

    const result = await lookupBookByIsbn("9791032718308");

    expect(result).toMatchObject({
      title: "Last Hero Inuyashiki",
      author: "Hiroya Oku",
      cover: "https://covers.openlibrary.org/b/id/7-L.jpg",
      sources: ["Open Library search"],
    });
  });

  it("retries the BnF with looser queries when the exact ISBN search is empty", async () => {
    const fetchMock = mockProviders({
      bnf: (url) => (url.includes("bib.anywhere") ? BNF_XML : "<r/>"),
    });

    const result = await lookupBookByIsbn("9782344059487");

    expect(result?.title).toBe("Goetz");
    const queries = fetchMock.mock.calls.map(([url]) => decodeURIComponent(String(url)));
    expect(queries.some((url) => url.includes(`bib.isbn adj "9782344059487" or bib.isbn adj "${isbn13To10("9782344059487")}"`))).toBe(true);
  });

  it("returns null when no provider knows the book", async () => {
    mockProviders({ openLibrary: {}, bnf: "<r/>" });
    expect(await lookupBookByIsbn("9782344059487")).toBeNull();
  });
});

describe("lookupBookReport", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "Image",
      class {
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onerror?.());
        }
      }
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reports found / not found / error per source, including the cover probe", async () => {
    mockProviders({ failOpenLibrary: true, bnf: BNF_XML });

    const { result, trace } = await lookupBookReport("9782344059487");

    expect(result?.title).toBe("Goetz");
    expect(trace).toEqual([
      { name: "Open Library", status: "error" },
      { name: "BnF", status: "found" },
      { name: "Sudoc", status: "not-found" },
      { name: "Open Library search", status: "error" },
      { name: "Epagine covers", status: "not-found" },
      { name: "Open Library covers", status: "not-found" },
    ]);
  });

  it("still reports the sources queried when nothing is found", async () => {
    mockProviders({ openLibrary: {}, bnf: "<r/>" });

    const { result, trace } = await lookupBookReport("9782344059487");

    expect(result).toBeNull();
    expect(trace).toEqual([
      { name: "Open Library", status: "not-found" },
      { name: "BnF", status: "not-found" },
      { name: "Sudoc", status: "not-found" },
      { name: "Open Library search", status: "not-found" },
      { name: "swisscovery", status: "not-found" },
      { name: "Inventaire", status: "not-found" },
    ]);
  });

  describe("bookstore fallback (signed in)", () => {
    beforeEach(() => {
      hub.session = { access_token: "token", refresh_token: "r", expires_at: Math.floor(Date.now() / 1000) + 3600 } as typeof hub.session;
    });
    afterEach(() => {
      hub.session = null;
    });

    it("asks the bookstore page when every catalogue comes back empty", async () => {
      const fetchMock = mockProviders({ openLibrary: {}, bnf: "<r/>", bookstore: BOOKSTORE_HTML });

      const { result, trace } = await lookupBookReport("9782413091851", { kind: "BD" });

      expect(result).toMatchObject({ title: "Les Songes du roi griffu - Les Frères ennemis", volume: "3", sources: ["Leslibraires.fr"] });
      expect(result?.cover).toMatch(/^https:/);
      expect(trace).toContainEqual(expect.objectContaining({ name: "Leslibraires.fr", status: "found" }));
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/rpc/bookstore_page"))).toBe(true);
    });

    it("reports the bookstore as not found when it has no page either", async () => {
      mockProviders({ openLibrary: {}, bnf: "<r/>", bookstore: null });

      const { result, trace } = await lookupBookReport("9782413091851");

      expect(result).toBeNull();
      expect(trace.filter((entry) => entry.name === "Leslibraires.fr")).toEqual([{ name: "Leslibraires.fr", status: "not-found", url: undefined }]);
    });

    it("asks swisscovery and Inventaire after the bookstore, only while the book has no author", async () => {
      mockProviders({ openLibrary: {}, bnf: "<r/>", bookstore: BOOKSTORE_NO_AUTHOR, swisscovery: EMPTY_SRU });

      const { trace } = await lookupBookReport("9782413091851", { kind: "BD" });

      const names = trace.map((entry) => entry.name);
      expect(names.indexOf("Leslibraires.fr")).toBeGreaterThan(names.indexOf("Sudoc"));
      expect(names.indexOf("swisscovery")).toBeGreaterThan(names.indexOf("Leslibraires.fr"));
      expect(names.indexOf("Inventaire")).toBeGreaterThan(names.indexOf("swisscovery"));
    });

    it("asks the free catalogues when the bookstore is unavailable (HTTP error), and still reports it", async () => {
      // The swisscovery answer is the record of 9782413091851: the same Labyrinthes answer, with this ISBN.
      const record = labyrinthesXml.replaceAll("9782265155558", "9782413091851");
      mockProviders({ openLibrary: {}, bnf: "<r/>", bookstoreError: true, swisscovery: record });

      const { result, trace } = await lookupBookReport("9782413091851");

      expect(trace).toContainEqual({ name: "Leslibraires.fr", status: "error" });
      expect(trace).toContainEqual({ name: "swisscovery", status: "found" });
      expect(result).toMatchObject({ sources: ["swisscovery"] });
      expect(result?.author).toBeTruthy();
    });

    it("keeps the bookstore's title: a free catalogue only fills the fields that are still empty", async () => {
      const record = labyrinthesXml.replaceAll("9782265155558", "9782413091851");
      mockProviders({ openLibrary: {}, bnf: "<r/>", bookstore: BOOKSTORE_NO_AUTHOR, swisscovery: record });

      const { result } = await lookupBookReport("9782413091851", { kind: "BD" });

      expect(result?.title).toBe("Les Songes du roi griffu - Les Frères ennemis");
      expect(result?.sources).toContain("Leslibraires.fr");
      expect(result?.sources).toContain("swisscovery");
      expect(result?.author).toBeTruthy();
    });

    it("does not ask the bookstore when a catalogue found the book", async () => {
      const fetchMock = mockProviders({ failOpenLibrary: true, bnf: BNF_XML, bookstore: BOOKSTORE_HTML });

      await lookupBookReport("9782344059487");

      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/rpc/bookstore_page"))).toBe(false);
    });
  });
});

describe("free catalogues by ISBN (fallback when the book lacks a title or an author)", () => {
  const LABYRINTHES = "9782265155558";
  // The ISBN the real Inventaire answers are for (a different edition of Labyrinthes).
  const INVENTAIRE_ISBN = "9782266332576";
  const titleOnlyInventaire = { [`ISBN:${INVENTAIRE_ISBN}`]: { title: "Labyrinthes" } };
  const labyrinthesRecord = parseSruPage(labyrinthesXml).find((record) => record.isbn === LABYRINTHES);
  // Open Library knows the title only: no author, no publisher, no year.
  const titleOnly = { [`ISBN:${LABYRINTHES}`]: { title: "Les Labyrinthes" } };
  // Inventaire, the real answers captured for 9782266332576 (by-uris, 2026-12-28); any other uri comes back notFound.
  const inventaireLabyrinthes = (uris: string[]) => {
    const parts = [isbnAnswers["isbn-9782266332576"], isbnAnswers["work-labyrinthes"], isbnAnswers["names-labyrinthes"]] as Array<{
      entities: Record<string, unknown>;
      redirects: Record<string, string>;
    }>;
    const entities: Record<string, unknown> = Object.assign({}, ...parts.map((part) => part.entities));
    const redirects: Record<string, string> = Object.assign({}, ...parts.map((part) => part.redirects));
    const known = (uri: string) => uri in entities || uri in redirects;
    // A redirected uri comes with the entity it redirects to, as the API answers it.
    const keys = uris.flatMap((uri) => (uri in redirects ? [redirects[uri]] : [])).concat(uris.filter((uri) => uri in entities));
    return {
      entities: Object.fromEntries([...new Set(keys)].filter((uri) => uri in entities).map((uri) => [uri, entities[uri]])),
      redirects: Object.fromEntries(uris.filter((uri) => uri in redirects).map((uri) => [uri, redirects[uri]])),
      notFound: uris.filter((uri) => !known(uri)),
    };
  };

  beforeEach(() => {
    vi.stubGlobal(
      "Image",
      class {
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onerror?.());
        }
      }
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const askedFreeCatalogues = (fetchMock: ReturnType<typeof mockProviders>) =>
    fetchMock.mock.calls.some(([url]) => /swisscovery\.slsp\.ch|inventaire\.io/.test(String(url)));

  it("is not asked when the catalogues gave a title and an author", async () => {
    const fetchMock = mockProviders({
      openLibrary: { [`ISBN:${LABYRINTHES}`]: { title: "Goetz", authors: [{ name: "Fane" }] } },
      bnf: BNF_XML,
    });

    const { trace } = await lookupBookReport(LABYRINTHES);

    expect(trace.map((entry) => entry.name)).not.toContain("swisscovery");
    expect(trace.map((entry) => entry.name)).not.toContain("Inventaire");
    expect(askedFreeCatalogues(fetchMock)).toBe(false);
  });

  it("fills a missing author from swisscovery, for the ISBN asked", async () => {
    const fetchMock = mockProviders({ openLibrary: titleOnly, swisscovery: labyrinthesXml });

    const { result, trace } = await lookupBookReport(LABYRINTHES);

    expect(result).toMatchObject({ title: "Les Labyrinthes", author: labyrinthesRecord?.author, sources: ["Open Library", "swisscovery"] });
    expect(trace).toContainEqual({ name: "swisscovery", status: "found" });
    // Once the title and the author are known, Inventaire is not asked.
    expect(trace.map((entry) => entry.name)).not.toContain("Inventaire");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("inventaire.io"))).toBe(false);
  });

  it("does not take the record of another book (its ISBN is not the one asked)", async () => {
    mockProviders({ openLibrary: { "ISBN:9782709668644": { title: "Un tesson d'éternité" } }, swisscovery: labyrinthesXml });

    const { result, trace } = await lookupBookReport("9782709668644");

    expect(trace).toContainEqual({ name: "swisscovery", status: "not-found" });
    expect(result?.author).toBeUndefined();
  });

  it("asks Inventaire when swisscovery knows nothing, and takes the author from the edition's work", async () => {
    const fetchMock = mockProviders({ openLibrary: titleOnlyInventaire, swisscovery: EMPTY_SRU, inventaire: inventaireLabyrinthes });

    const { result, trace } = await lookupBookReport(INVENTAIRE_ISBN);

    expect(result).toMatchObject({
      title: "Labyrinthes",
      author: "Franck Thilliez",
      publisher: "Pocket",
      year: 2023,
      sources: ["Open Library", "Inventaire"],
    });
    expect(trace).toEqual(
      expect.arrayContaining([
        { name: "swisscovery", status: "not-found" },
        { name: "Inventaire", status: "found", url: undefined },
      ])
    );
    expect(fetchMock.mock.calls.some(([url]) => decodeURIComponent(String(url)).includes(`isbn:${INVENTAIRE_ISBN}`))).toBe(true);
  });

  it("goes on to Inventaire when swisscovery fails, and still reports the failure", async () => {
    mockProviders({ openLibrary: titleOnlyInventaire, swisscoveryStatus: 500, inventaire: inventaireLabyrinthes });

    const { result, trace } = await lookupBookReport(INVENTAIRE_ISBN);

    expect(trace).toContainEqual({ name: "swisscovery", status: "error" });
    expect(result?.author).toBe("Franck Thilliez");
  });

  it("asks both free catalogues when no catalogue knows the book, and the trace says so", async () => {
    mockProviders({ openLibrary: {}, bnf: "<r/>" });

    const { result, trace } = await lookupBookReport(LABYRINTHES);

    expect(result).toBeNull();
    expect(trace.slice(-2)).toEqual([
      { name: "swisscovery", status: "not-found" },
      { name: "Inventaire", status: "not-found" },
    ]);
  });
});

describe("fromCatalogueRecord", () => {
  it("keeps the series first, as the BnF writes a numbered volume", () => {
    expect(
      fromCatalogueRecord({ isbn: "9782205147254", title: "Âme rouge", series: "Blacksad", volume: 3, french: true, publisher: "Dargaud", year: 2005 })
    ).toMatchObject({ title: "Blacksad - Âme rouge", volume: "3", publisher: "Dargaud", year: 2005 });
  });

  it("does not repeat a series that the title already starts with", () => {
    expect(fromCatalogueRecord({ isbn: "9782000000001", title: "Blacksad - L'intégrale", series: "Blacksad", french: true })).toMatchObject({
      title: "Blacksad - L'intégrale",
    });
  });

  it("gives nothing for a record without title", () => {
    expect(fromCatalogueRecord(null)).toBeNull();
  });
});

describe("cleanBnfCreator", () => {
  it.each([
    ["'Fane (1967-....)", "Fane"],
    ["Goscinny, René (1926-1977). Scénariste", "René Goscinny"],
    ["Uderzo, Albert (1927-2020)", "Albert Uderzo"],
  ])("%s -> %s", (raw, expected) => {
    expect(cleanBnfCreator(raw)).toBe(expected);
  });
});

describe("buildBookFormFromMetadata", () => {
  it("keeps current values when metadata is missing fields", () => {
    const form = buildBookFormFromMetadata({ title: "Goetz" }, { author: "Me", year: 2020, tags: ["x"], cover: "c" });
    expect(form).toMatchObject({ title: "Goetz", author: "Me", year: 2020, tags: ["x"], cover: "c" });
  });
});

describe("the sources switched off or added in the settings", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "Image",
      class {
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onerror?.());
        }
      }
    );
  });
  afterEach(() => {
    setSourceRows([]);
    vi.unstubAllGlobals();
  });

  const row = (id: string, enabled: boolean): SourceRow => ({ id, name: id, enabled, definition: null, daily_limit: null, cache_days: 7, has_key: false });
  const urlsOf = (fetchMock: ReturnType<typeof mockProviders>) => fetchMock.mock.calls.map(([input]) => String(input));
  /** An added source that answers the ISBN by a JSON record. */
  const addedByIsbn: SourceRow = {
    id: "mine",
    name: "Mine",
    enabled: true,
    definition: {
      transport: "browser",
      format: "json",
      headers: {},
      operations: { isbn: { method: "GET", url: "https://mine.test/isbn/{query}", items: "", fields: { title: "title", isbn: "isbn" } } },
    },
    daily_limit: null,
    cache_days: 7,
    has_key: false,
  };

  it("asks nothing when every built-in source is switched off", async () => {
    setSourceRows(["bnf", "openlibrary", "sudoc", "swisscovery", "inventaire"].map((id) => row(id, false)));
    const fetchMock = mockProviders({ bnf: BNF_XML });

    const report = await lookupBookReport("978-2-344-05948-7");

    expect(fetchMock).not.toHaveBeenCalled();
    expect(report).toEqual({ result: null, trace: [] });
  });

  it("does not ask nor trace a switched-off source, and keeps asking the others", async () => {
    setSourceRows(["bnf", "openlibrary", "sudoc"].map((id) => row(id, false)));
    const fetchMock = mockProviders({ swisscovery: labyrinthesXml });

    const report = await lookupBookReport("978-2-344-05948-7");

    const names = report.trace.map((entry) => entry.name);
    expect(names).not.toEqual(expect.arrayContaining(["BnF", "Open Library", "Open Library search", "Sudoc"]));
    expect(names).toContain("swisscovery");
    expect(urlsOf(fetchMock).some((url) => url.includes("catalogue.bnf.fr") || url.includes("openlibrary.org") || url.includes("sudoc.fr"))).toBe(false);
  });

  it("does not ask AniList for a manga when it is switched off", async () => {
    setSourceRows([row("anilist", false)]);
    const fetchMock = mockProviders({ bnf: BNF_XML });

    const report = await lookupBookReport("978-2-344-05948-7", { kind: "Manga" });

    expect(urlsOf(fetchMock).some((url) => url.includes("anilist"))).toBe(false);
    expect(report.trace.map((entry) => entry.name)).not.toContain("AniList");
  });

  it("an added source fills a missing title, after the built-in ones", async () => {
    setSourceRows([addedByIsbn]);
    mockProviders({
      other: (url) => (url.startsWith("https://mine.test/") ? new Response(JSON.stringify({ title: "Labyrinthes", isbn: "9782344059487" })) : undefined),
    });

    const report = await lookupBookReport("978-2-344-05948-7");

    expect(report.result).toMatchObject({ title: "Labyrinthes", sources: ["Mine"] });
    expect(report.trace).toContainEqual(expect.objectContaining({ name: "Mine", status: "found" }));
  });

  it("an added source is not asked when the book already has a title and an author", async () => {
    setSourceRows([addedByIsbn]);
    const fetchMock = mockProviders({ bnf: BNF_XML });

    const report = await lookupBookReport("978-2-344-05948-7");

    expect(report.result).toMatchObject({ title: "Goetz", author: "Fane" });
    expect(urlsOf(fetchMock).some((url) => url.includes("mine.test"))).toBe(false);
  });
});
