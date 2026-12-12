import { lookupBookReport, parseSudocUnimarc } from "./bookLookup";
import SUDOC_BD from "./__fixtures__/sudoc-9782413091851.xml?raw";
import SUDOC_ANTHOLOGY from "./__fixtures__/sudoc-9782488807012.xml?raw";

describe("parseSudocUnimarc", () => {
  it("reads a numbered BD tome: title, volume from 461$v, series, creators and roles", () => {
    const result = parseSudocUnimarc(SUDOC_BD);

    expect(result).toMatchObject({
      title: "Les songes du roi griffu - Les frères ennemis",
      volume: "3",
      editorCollection: "Les songes du roi griffu",
      publisher: "Delcourt",
      year: 2026,
      // 070 (author) -> writer, 440 (illustrator) -> artist, 730 translators are not used here.
      writer: "Cyrielle Blaire",
      artist: "Maïlis Colombié",
      author: "Cyrielle Blaire, Maïlis Colombié",
      tags: ["Bandes dessinées"],
      url: "https://www.sudoc.fr/297963163",
    });
    expect(result?.description).toBeUndefined();
    expect(result?.originalTitle).toBeUndefined();
  });

  it("reads an anthology: genre subtitle dropped, no volume, scenarists and illustrators split", () => {
    const result = parseSudocUnimarc(SUDOC_ANTHOLOGY);

    expect(result?.title).toBe("Le phare");
    expect(result?.volume).toBeUndefined();
    expect(result?.publisher).toBe("Astrolabe");
    expect(result?.year).toBe(2026);
    expect(result?.url).toBe("https://www.sudoc.fr/301853975");
    expect(result?.tags).toEqual(["Bandes dessinées"]);

    // 070 authors are the writers, 440 illustrators the artists; the translator (730) is left out.
    expect(result?.writer).toContain("James Tynion");
    expect(result?.writer).toContain("Serge Lehman");
    expect(result?.artist).toContain("Filipe Andrade");
    expect(result?.artist).toContain("Frederik Peeters");
    expect(result?.author).not.toContain("Maxime Le Dain");
    expect(result?.writer).not.toContain("Filipe Andrade");

    // The 330 abstract is kept.
    expect(result?.description).toMatch(/^Deux voyageurs sont traqués/);
    expect(result?.description).toContain("l'Atlantique"); // &apos; decoded by the XML parser
  });

  it("returns null when the record has no title", () => {
    expect(parseSudocUnimarc('<?xml version="1.0"?><record><controlfield tag="001">1</controlfield></record>')).toBeNull();
  });

  it("strips UNIMARC non-sorting markers from the title", () => {
    const xml = `<record><datafield tag="200"><subfield code="a">\u0098Le\u009C phare</subfield></datafield></record>`;
    expect(parseSudocUnimarc(xml)?.title).toBe("Le phare");
  });
});

describe("lookupBookReport with Sudoc", () => {
  beforeEach(() => {
    // jsdom never loads images: simulate "no cover" instantly.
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

  /** Open Library and the BnF know nothing; the Sudoc answers with the given handlers. */
  function mockCatalogues(sudoc: { isbnStatus?: number; isbnBody?: string; recordXml?: string }) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("openlibrary.org")) {
        return new Response(JSON.stringify({ docs: [] }), { status: 200 });
      }
      if (url.includes("catalogue.bnf.fr")) {
        return new Response("<r/>", { status: 200 });
      }
      if (url.includes("sudoc.fr/services/isbn2ppn/")) {
        return new Response(sudoc.isbnBody ?? "", { status: sudoc.isbnStatus ?? 200 });
      }
      if (url.endsWith(".xml") && url.includes("sudoc.fr/")) {
        return new Response(sudoc.recordXml ?? "", { status: 200 });
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("takes the title from Sudoc when Open Library and the BnF find nothing", async () => {
    const fetchMock = mockCatalogues({
      isbnBody: JSON.stringify({ sudoc: { query: { isbn: "9782488807012", result: { ppn: "301853975" } } } }),
      recordXml: SUDOC_ANTHOLOGY,
    });

    const { result, trace } = await lookupBookReport("9782488807012");

    expect(result).toMatchObject({ title: "Le phare", publisher: "Astrolabe", year: 2026, sources: ["Sudoc"] });
    expect(result?.description).toMatch(/^Deux voyageurs/);
    expect(trace).toContainEqual({ name: "Sudoc", status: "found", url: "https://www.sudoc.fr/301853975" });

    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls).toContain("https://www.sudoc.fr/services/isbn2ppn/9782488807012&format=text/json");
    expect(urls).toContain("https://www.sudoc.fr/301853975.xml");
  });

  it("reports Sudoc as not-found when isbn2ppn answers 404", async () => {
    mockCatalogues({ isbnStatus: 404, isbnBody: "not found" });

    const { result, trace } = await lookupBookReport("9782488807012");

    expect(result).toBeNull();
    expect(trace).toContainEqual({ name: "Sudoc", status: "not-found" });
  });

  it("reports Sudoc as not-found when isbn2ppn answers JSON with an error key", async () => {
    mockCatalogues({ isbnBody: JSON.stringify({ sudoc: { error: "Aucun résultat" } }) });

    const { trace } = await lookupBookReport("9782488807012");

    expect(trace).toContainEqual({ name: "Sudoc", status: "not-found" });
  });

  it("reports Sudoc as error on a server failure", async () => {
    mockCatalogues({ isbnStatus: 503, isbnBody: "down" });

    const { trace } = await lookupBookReport("9782488807012");

    expect(trace).toContainEqual({ name: "Sudoc", status: "error" });
  });
});
