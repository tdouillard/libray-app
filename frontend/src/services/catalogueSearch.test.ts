import { afterEach, describe, expect, it, vi } from "vitest";
import { resetSharedCatalogueGates } from "./catalogueGate";
import { searchCatalogues, type CatalogueSearchUpdate } from "./catalogueSearch";
import type { CatalogueRecord } from "./shelfMatchTypes";
import { setSourceRows } from "./sources/registry";
import type { SourceRow, TextSource } from "./sources/types";

afterEach(() => {
  resetSharedCatalogueGates();
  vi.unstubAllGlobals();
});

type Fields = Array<[tag: string, subfields: Record<string, string>]>;
const bnfXml = (...records: Fields[]) =>
  `<srw:searchRetrieveResponse xmlns:srw="http://www.loc.gov/zing/srw/" xmlns:mxc="info:lc/xmlns/marcxchange-v2"><srw:records>${records
    .map(
      (fields) =>
        `<srw:record><srw:recordData><mxc:record>${fields
          .map(
            ([tag, subs]) =>
              `<mxc:datafield tag="${tag}">${Object.entries(subs)
                .map(([code, text]) => `<mxc:subfield code="${code}">${text}</mxc:subfield>`)
                .join("")}</mxc:datafield>`
          )
          .join("")}</mxc:record></srw:recordData></srw:record>`
    )
    .join("")}</srw:records></srw:searchRetrieveResponse>`;
const EMPTY = bnfXml();

/** A valid ISBN-13 for a 12-digit stem. */
const isbn13 = (stem: string) => {
  const sum = [...stem].reduce((total, digit, i) => total + Number(digit) * (i % 2 === 0 ? 1 : 3), 0);
  return stem + String((10 - (sum % 10)) % 10);
};

/** A French book as the BnF answers it: ISBN, title, author ("Franck Thilliez"), publisher and year. */
const book = (isbn: string, title: string, author: string, publisher: string, year: string): Fields => {
  const space = author.lastIndexOf(" ");
  return [
    ["010", { a: isbn }],
    ["101", { a: "fre" }],
    ["200", { a: title }],
    ["210", { c: publisher, d: `DL ${year}` }],
    ["700", { a: author.slice(space + 1), b: author.slice(0, space) }],
  ];
};

/** The Thilliez novel in its editions, as the BnF has them: the large print one is the first of its answer. */
const LIBRA = book(isbn13("978236111234"), "Labyrinthes", "Franck Thilliez", "Éditions Libra diffusio", "2023");
const POCKET = book(isbn13("978226633257"), "Labyrinthes", "Franck Thilliez", "Pocket", "2023");
const FLEUVE = book(isbn13("978235184766"), "Labyrinthes", "Franck Thilliez", "Fleuve éditions", "2022");

type Reply = (cql: string, start: number) => string | Error;

/**
 * Answers the BnF by query and first record, and Open Library with `docs`. Every request is recorded: the queries
 * are the decoded `query` parameters, in the order they were sent.
 */
function stubCatalogues(bnf: Reply, openLibrary: unknown[] | Error = []) {
  const fetchMock = vi.fn(async (url: string) => {
    const parsed = new URL(url);
    if (parsed.hostname.includes("openlibrary")) {
      if (openLibrary instanceof Error) throw openLibrary;
      return { ok: true, status: 200, json: async () => ({ docs: openLibrary }), text: async () => "" };
    }
    const reply = bnf(parsed.searchParams.get("query") ?? "", Number(parsed.searchParams.get("startRecord") ?? 1));
    if (reply instanceof Error) throw reply;
    return { ok: true, status: 200, text: async () => reply, json: async () => ({}) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** The queries of the BnF requests sent so far, decoded. */
const queriesOf = (fetchMock: ReturnType<typeof stubCatalogues>) =>
  fetchMock.mock.calls.map(([url]) => new URL(url).searchParams.get("query") ?? "").filter((query) => query !== "");

describe("a. a misspelt word: every request goes at once, and the book is found from the other words", () => {
  it("asks the exact query, the title and author split and the tolerant query together, before any answer", async () => {
    const fetchMock = stubCatalogues(() => EMPTY);
    void searchCatalogues("labyrinthes frank thilliez");
    // The requests start once the BnF gate has a slot, a tick later: all of them are on their way before any answer.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const queries = queriesOf(fetchMock);
    expect(queries).toContain('(bib.anywhere all "labyrinthes frank thilliez")');
    expect(queries).toContain('bib.author all "labyrinthes frank thilliez"');
    // The tolerant query: every word but one, joined with "or" (the title and author split is the other one).
    expect(queries.some((query) => query.includes('(bib.anywhere all "labyrinthes thilliez")'))).toBe(true);
    expect(queries.some((query) => query.includes('(bib.title all "thilliez frank" and bib.author all "labyrinthes")'))).toBe(true);
  });

  it("finds the Thilliez novel through the other words, the Pocket edition first (the large print one is never first)", async () => {
    stubCatalogues((cql) => (cql.includes('"labyrinthes thilliez"') ? bnfXml(LIBRA, POCKET, FLEUVE) : EMPTY));
    const updates: CatalogueSearchUpdate[] = [];
    const final = await searchCatalogues("labyrinthes frank thilliez", { onUpdate: (update) => updates.push(update) });
    expect(final.candidates).toHaveLength(1);
    expect(final.candidates[0]).toMatchObject({ title: "Labyrinthes", author: "Franck Thilliez", publisher: "Pocket" });
    expect(final.candidates[0].editions?.map((edition) => edition.publisher)).toEqual(["Fleuve éditions", "Éditions Libra diffusio"]);
    // The list is sent as the answers come: the first one with the book, the last one with nothing pending.
    expect(updates.length).toBeGreaterThan(1);
    expect(updates.at(-1)).toMatchObject({ pending: [], failed: [] });
  });
});

describe("b. one word: the first pages of the title index are read, not only the first twenty records", () => {
  it("reads three pages of fifty records in parallel, and lists the book of the second page", async () => {
    const fetchMock = stubCatalogues((cql, start) => (cql === 'bib.title all "labyrinthes"' && start === 51 ? bnfXml(POCKET) : EMPTY));
    const final = await searchCatalogues("LABYRINTHES");
    const starts = fetchMock.mock.calls.map(([url]) => new URL(url).searchParams.get("startRecord") ?? "1");
    expect(starts).toEqual(expect.arrayContaining(["1", "51", "101"]));
    expect(final.candidates[0]).toMatchObject({ title: "Labyrinthes", publisher: "Pocket" });
  });

  it("lists at most twenty books, the best first", async () => {
    // Twenty-five books of one title, by 25 different authors (their surnames differ, so they are not one book).
    const many = Array.from({ length: 25 }, (_, i) => book(isbn13(`978${String(2000000 + i).padStart(9, "0")}`), "Labyrinthes", `Prenom Nom${i}`, "Éd", "2000"));
    stubCatalogues((cql, start) => (cql === 'bib.title all "labyrinthes"' && start === 1 ? bnfXml(...many) : EMPTY));
    const final = await searchCatalogues("LABYRINTHES");
    expect(final.candidates).toHaveLength(20);
  });
});

describe("c. a name alone: the books of that author, newest French editions first, and never another person", () => {
  const SAGE = book(isbn13("978229041166"), "La sage-femme d'Auschwitz", "Anna Stuart", "J'ai lu", "2024");
  const BERLIN = book(isbn13("978229041142"), "La sage-femme de Berlin", "Anna Stuart", "J'ai lu", "2025");
  const ORPHAN = book(isbn13("978229043046"), "L'orpheline d'Auschwitz", "Anna Stuart", "J'ai lu", "2026");
  const ROY = book(isbn13("978382284501"), "Roy Stuart V", "Roy Stuart", "Taschen", "2008");

  it("lists the novels of Anna Stuart, newest first, and not the photo books of Roy Stuart", async () => {
    stubCatalogues((cql) => {
      if (cql === 'bib.author all "anna stuart"') return bnfXml(SAGE, BERLIN, ORPHAN);
      return cql.includes("bib.anywhere") ? bnfXml(ROY, SAGE) : EMPTY;
    });
    const final = await searchCatalogues("ANNA STUART");
    expect(final.candidates.slice(0, 3).map((candidate) => candidate.title)).toEqual(["L'orpheline d'Auschwitz", "La sage-femme de Berlin", "La sage-femme d'Auschwitz"]);
    expect(final.candidates.slice(0, 3).every((candidate) => candidate.author === "Anna Stuart")).toBe(true);
    // The photo books of Roy Stuart only share a word: they may be listed, after the novels.
    expect(final.candidates.findIndex((candidate) => candidate.author === "Roy Stuart")).toBeGreaterThan(2);
  });

  it("lists only the books of the author named by the authority file, with a misspelt name corrected", async () => {
    const authors = vi.fn(async (name: string) => (name.toLowerCase().includes("thilliez") ? ["Thilliez, Franck"] : []));
    stubCatalogues((cql) => (cql.includes("bib.author") || cql.includes("bib.title") ? bnfXml(POCKET, FLEUVE, book(isbn13("978236000001"), "Labyrinthes", "Jeff Saward", "Flammarion", "2003")) : EMPTY));
    const final = await searchCatalogues("FRANK THILLIEZ", { authors });
    expect(authors).toHaveBeenCalledWith("frank thilliez", undefined);
    // Pocket and Fleuve are one book (the same title and author): one candidate, Pocket first, the other as its edition.
    expect(final.candidates[0]).toMatchObject({ title: "Labyrinthes", author: "Franck Thilliez", publisher: "Pocket" });
    expect(final.candidates[0].editions?.map((edition) => edition.publisher)).toEqual(["Fleuve éditions"]);
    // The other Labyrinthes of the answer (by Jeff Saward) are listed after the books of the author.
    expect(final.candidates.slice(1).every((candidate) => candidate.author !== "Franck Thilliez")).toBe(true);
  });
});

describe("the names read by the authority file: a misspelt name is asked again, corrected", () => {
  it("asks 'labyrinthes franck thilliez' once the authority file gives the spelling of the author", async () => {
    const authors = async (name: string) => (name.toLowerCase().includes("thilliez") ? ["Thilliez, Franck"] : []);
    const fetchMock = stubCatalogues((cql) => (cql.includes("franck") ? bnfXml(POCKET) : EMPTY));
    const final = await searchCatalogues("labyrinthes frank thilliez", { authors });
    // The name is corrected to the spelling of the authority file ("Franck"): the query with the corrected name finds the book.
    expect(queriesOf(fetchMock).some((query) => query.includes("franck") && query.includes("labyrinthes"))).toBe(true);
    expect(final.candidates[0]).toMatchObject({ title: "Labyrinthes", author: "Franck Thilliez", publisher: "Pocket" });
  });
});

describe("the catalogues: each one answers on its own, a failed one is listed", () => {
  it("lists the failed catalogue and keeps the answers of the others", async () => {
    const updates: CatalogueSearchUpdate[] = [];
    stubCatalogues(
      () => new Error("offline"),
      [{ title: "Labyrinthes", author_name: ["Franck Thilliez"], isbn: [isbn13("978226633257")], language: ["fre"] }]
    );
    const final = await searchCatalogues("labyrinthes thilliez", { onUpdate: (update) => updates.push(update) });
    expect(final.failed).toEqual(["BnF"]);
    expect(final.pending).toEqual([]);
    expect(final.candidates).toHaveLength(1);
    expect(updates.some((update) => update.pending.includes("BnF") && update.pending.includes("Open Library"))).toBe(true);
  });

  it("asks the caller's sources too, under their names", async () => {
    // Answers after the BnF, so that its answers are seen while it is still searched.
    const source: TextSource = {
      name: "Inventaire",
      search: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return [{ isbn: isbn13("978226633257"), title: "Labyrinthes", author: "Franck Thilliez", french: true } satisfies CatalogueRecord];
      },
    };
    stubCatalogues(() => EMPTY);
    const updates: CatalogueSearchUpdate[] = [];
    const final = await searchCatalogues("labyrinthes thilliez", { sources: [source], onUpdate: (update) => updates.push(update) });
    expect(updates.some((update) => update.pending.includes("Inventaire"))).toBe(true);
    expect(final.candidates[0]).toMatchObject({ title: "Labyrinthes", author: "Franck Thilliez" });
  });

  it("searches an ISBN by its ISBN, and an ISBN is never ranked as a title", async () => {
    const fetchMock = stubCatalogues((cql) => (cql.includes('bib.isbn adj "9782266332576"') ? bnfXml(POCKET) : EMPTY));
    const final = await searchCatalogues("9782266332576");
    expect(queriesOf(fetchMock)[0]).toContain('bib.isbn adj "9782266332576"');
    expect(final.candidates[0]).toMatchObject({ title: "Labyrinthes", publisher: "Pocket" });
  });

  it("asks the BnF and Open Library for both forms of a typed ISBN-10, and lists the book with its ISBN-13", async () => {
    const fetchMock = stubCatalogues(
      (cql) => (cql.includes('bib.isbn adj "2012100015"') ? bnfXml(book("9782012100015", "Titre", "Ada Lovelace", "Éd", "2012")) : EMPTY),
      [{ title: "Titre", author_name: ["Ada Lovelace"], isbn: ["9782012100015"], language: ["fre"] }]
    );
    const final = await searchCatalogues("2012100015");
    expect(queriesOf(fetchMock)).toContain('bib.isbn adj "9782012100015" or bib.isbn adj "2012100015"');
    const openLibraryQueries = fetchMock.mock.calls
      .map(([url]) => new URL(url))
      .filter((url) => url.hostname.includes("openlibrary"))
      .map((url) => url.searchParams.get("q"));
    expect(openLibraryQueries).toEqual(["isbn:9782012100015 OR isbn:2012100015"]);
    expect(final.candidates.map((candidate) => candidate.isbn)).toEqual(["9782012100015"]);
  });

  it("asks one form only for a 979 ISBN, which has no ISBN-10", async () => {
    const isbn = isbn13("979103230566");
    const fetchMock = stubCatalogues(() => EMPTY, []);
    await searchCatalogues(isbn);
    expect(queriesOf(fetchMock)).toEqual([`bib.isbn adj "${isbn}"`]);
    const openLibraryQueries = fetchMock.mock.calls
      .map(([url]) => new URL(url))
      .filter((url) => url.hostname.includes("openlibrary"))
      .map((url) => url.searchParams.get("q"));
    expect(openLibraryQueries).toEqual([`isbn:${isbn}`]);
  });

  it("rejects only when aborted", async () => {
    stubCatalogues(() => EMPTY);
    const controller = new AbortController();
    const search = searchCatalogues("ANNA STUART", { signal: controller.signal });
    controller.abort();
    await expect(search).rejects.toMatchObject({ name: "AbortError" });
    await expect(searchCatalogues("ANNA STUART", { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
});

/** A volume of a series as the BnF answers it: its own title (200 $i) under the series (200 $a and 461), and its number. */
const volume = (isbn: string, title: string, series: string, number: number, author: string, publisher: string, year: string): Fields => {
  const space = author.lastIndexOf(" ");
  return [
    ["010", { a: isbn }],
    ["101", { a: "fre" }],
    ["200", { a: series, i: title }],
    ["210", { c: publisher, d: `DL ${year}` }],
    ["461", { t: series, v: String(number) }],
    ["700", { a: author.slice(space + 1), b: author.slice(0, space) }],
  ];
};

/** The same answer, with the number of records the catalogue holds for the query. */
const withTotal = (total: number, xml: string) => xml.replace("<srw:records>", `<srw:numberOfRecords>${total}</srw:numberOfRecords><srw:records>`);

describe("the text is a title, a series or an author: one ranking, the evidence decides which kind comes first", () => {
  const HP1 = volume(isbn13("978207051111"), "à l'école des sorciers", "Harry Potter", 1, "J. K. Rowling", "Gallimard", "1998");
  const HP2 = volume(isbn13("978207051128"), "La chambre des secrets", "Harry Potter", 2, "J. K. Rowling", "Gallimard", "1999");
  const HP3 = volume(isbn13("978207051135"), "Le prisonnier d'Azkaban", "Harry Potter", 3, "J. K. Rowling", "Gallimard", "2000");
  const LAW = book(isbn13("978273062222"), "Droit des affaires", "Harry Potter", "Ellipses", "2011");

  it("'harry potter' lists the novels of the series first, not the law books by the historian of that name", async () => {
    stubCatalogues((cql) => (cql.includes('"harry potter"') ? bnfXml(LAW, HP3, HP1, HP2) : EMPTY));
    const final = await searchCatalogues("harry potter");
    expect(final.candidates.map((candidate) => candidate.series ?? candidate.title)).toEqual(["Harry Potter", "Harry Potter", "Harry Potter"]);
    expect(final.candidates.map((candidate) => candidate.volume)).toEqual([1, 2, 3]);
    expect(final.candidates.some((candidate) => candidate.title === "Droit des affaires")).toBe(false);
  });

  it("'michel vaillant' lists the volumes of the series in order, the number of each volume first", async () => {
    const vaillant = (number: number) => volume(isbn13(`978220${String(100000 + number)}`), `Titre ${number}`, "Michel Vaillant", number, "Jean Graton", "Dupuis", "1980");
    stubCatalogues((cql) => (cql.includes('"michel vaillant"') ? bnfXml(vaillant(30), vaillant(4), vaillant(12)) : EMPTY));
    const final = await searchCatalogues("michel vaillant");
    expect(final.candidates.map((candidate) => candidate.volume)).toEqual([4, 12, 30]);
  });

  it("'largo winch' reads the other pages of its series, in parallel, and lists the volumes in order", async () => {
    const winch = (number: number) => volume(isbn13(`978222${String(200000 + number)}`), `Tome ${number}`, "Largo Winch", number, "Jean Van Hamme", "Dupuis", "2000");
    const fetchMock = stubCatalogues((cql, start) => {
      if (!cql.includes('"largo winch"')) return EMPTY;
      if (start === 1) return withTotal(120, bnfXml(winch(3), winch(1)));
      if (start === 51) return withTotal(120, bnfXml(winch(2)));
      return EMPTY;
    });
    const final = await searchCatalogues("largo winch");
    const starts = fetchMock.mock.calls.map(([url]) => new URL(url).searchParams.get("startRecord") ?? "1");
    expect(starts).toEqual(expect.arrayContaining(["1", "51", "101"]));
    expect(final.candidates.map((candidate) => candidate.volume)).toEqual([1, 2, 3]);
  });

  it("'fred vargas' lists the novels of the author, when they are more than the books whose title has the words", async () => {
    const titles = ["Pars vite et reviens tard", "L'homme aux cercles bleus", "Sous les vents de Neptune"];
    const vargas = (title: string, i: number) => book(isbn13(`978202${String(300000 + i)}`), title, "Fred Vargas", "Viviane Hamy", String(2001 + i));
    stubCatalogues((cql) => (cql.includes('"fred vargas"') ? bnfXml(...titles.map((title, i) => vargas(title, i)), LAW) : EMPTY));
    const final = await searchCatalogues("fred vargas");
    expect(final.candidates.slice(0, 3).map((candidate) => candidate.author)).toEqual(["Fred Vargas", "Fred Vargas", "Fred Vargas"]);
    // Newest first among the novels of one score: the editions tie, the year decides.
    expect(final.candidates.slice(0, 3).map((candidate) => candidate.title)).toEqual(["Sous les vents de Neptune", "L'homme aux cercles bleus", "Pars vite et reviens tard"]);
  });
});

describe("a word alone that is also the name of a series: the series is listed in order only when it outnumbers the books", () => {
  it("'LABYRINTHES': the novels with that title come first when two volumes of a series only share the name", async () => {
    const tome = (number: number) => volume(isbn13(`978250${String(100000 + number)}`), `Tome ${number}`, "Labyrinthes", number, "Jean Dupont", "Glénat", "2010");
    stubCatalogues((cql) => (cql.includes('"labyrinthes"') ? bnfXml(tome(2), tome(1), POCKET, FLEUVE, LIBRA) : EMPTY));
    const final = await searchCatalogues("LABYRINTHES");
    expect(final.candidates[0]).toMatchObject({ title: "Labyrinthes", author: "Franck Thilliez" });
  });
});

describe("last resort sources", () => {
  const answer = (record: object) => vi.fn(async () => [record as never]);
  const book = { isbn: "9782266332576", title: "Labyrinthes", author: "Franck Thilliez", authors: ["Franck Thilliez"], french: true };
  const quiet = () => vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));

  it("are not asked when another catalogue has the book", async () => {
    quiet();
    const last = answer(book);
    await searchCatalogues("labyrinthes franck thilliez", { sources: [{ name: "last", lastResort: true, search: last }, { name: "first", search: answer(book) }] });
    expect(last).not.toHaveBeenCalled();
  });

  it("are asked when the others have nothing good", async () => {
    quiet();
    const last = answer(book);
    const { candidates } = await searchCatalogues("labyrinthes franck thilliez", { sources: [{ name: "last", lastResort: true, search: last }] });
    expect(last).toHaveBeenCalledOnce();
    expect(candidates[0].isbn).toBe(book.isbn);
  });
});

describe("a misspelt title: its right spelling is searched too", () => {
  const DOUCE = book(isbn13("978207019667"), "Chanson douce", "Leïla Slimani", "Gallimard", "2016");
  const GUITARE = book(isbn13("978284228111"), "Chanson de guitare", "Nick Freeth", "Place des Victoires", "2002");

  it("finds the book, and puts it first", async () => {
    stubCatalogues((cql) => (cql === 'bib.title all "chanson douce"' ? bnfXml(DOUCE) : bnfXml(GUITARE)));
    const spellings = vi.fn(async () => ["Chanson douce"]);
    const final = await searchCatalogues("chanson douse", { spellings });
    expect(spellings).toHaveBeenCalledTimes(1);
    expect(final.candidates[0].title).toBe("Chanson douce");
    expect(final.pending).toEqual([]);
  });

  it("is not asked for when a book has every word typed", async () => {
    stubCatalogues(() => bnfXml(DOUCE));
    const spellings = vi.fn(async () => []);
    await searchCatalogues("chanson douce slimani", { spellings });
    expect(spellings).not.toHaveBeenCalled();
  });

  it("changes nothing when the service fails", async () => {
    stubCatalogues(() => bnfXml(GUITARE));
    const final = await searchCatalogues("chanson douse", { spellings: async () => Promise.reject(new Error("offline")) });
    expect(final.candidates.map((candidate) => candidate.title)).toEqual(["Chanson de guitare"]);
    expect(final.pending).toEqual([]);
  });
});

it("the book whose title is the whole text comes before a shorter title", async () => {
  const PRINCE = book(isbn13("978295000001"), "Prince", "Tony Lourenço", "Autre", "2024");
  const PETIT = book(isbn13("978207040850"), "Le petit prince", "Antoine Saint-Exupéry", "Gallimard", "1999");
  stubCatalogues(() => bnfXml(PRINCE, PETIT));
  const final = await searchCatalogues("le petit prince");
  expect(final.candidates[0].title).toBe("Le petit prince");
});

describe("the switches of the catalogues", () => {
  afterEach(() => setSourceRows([]));

  it("a catalogue switched off is not asked, and never listed as pending or failed", async () => {
    const off: SourceRow = { id: "bnf", name: "BnF", enabled: false, definition: null, daily_limit: null, cache_days: 7, has_key: false };
    setSourceRows([off]);
    const fetchMock = stubCatalogues(() => bnfXml(LIBRA), []);
    const pending: string[] = [];

    const result = await searchCatalogues("Labyrinthes", { onUpdate: (update) => pending.push(...update.pending) });

    const hosts = fetchMock.mock.calls.map(([url]) => new URL(url).hostname);
    expect(hosts).not.toContain("catalogue.bnf.fr");
    expect(hosts.some((host) => host.includes("openlibrary"))).toBe(true);
    expect(pending).not.toContain("BnF");
    expect(result.pending).toEqual([]);
    expect(result.failed).not.toContain("BnF");
  });
});
