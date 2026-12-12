import { isbn13To10 } from "./isbn";
import { hub } from "./hub";
import BOOKSTORE_HTML from "./__fixtures__/leslibraires-9782413091851.html?raw";
import { buildBookFormFromMetadata, cleanBnfCreator, lookupBookByIsbn, lookupBookReport } from "./bookLookup";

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

function mockProviders(handlers: {
  openLibrary?: unknown;
  openLibrarySearch?: unknown;
  bnf?: string | ((url: string) => string);
  failOpenLibrary?: boolean;
  /** HTML the bookstore_page RPC answers (null = the bookstore has no page either). */
  bookstore?: string | null;
}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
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
      return new Response(JSON.stringify(handlers.bookstore ?? null), { status: 200 });
    }
    throw new Error(`unexpected url ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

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
      expect(trace.at(-1)).toEqual({ name: "Leslibraires.fr", status: "not-found", url: undefined });
    });

    it("does not ask the bookstore when a catalogue found the book", async () => {
      const fetchMock = mockProviders({ failOpenLibrary: true, bnf: BNF_XML, bookstore: BOOKSTORE_HTML });

      await lookupBookReport("9782344059487");

      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/rpc/bookstore_page"))).toBe(false);
    });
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
