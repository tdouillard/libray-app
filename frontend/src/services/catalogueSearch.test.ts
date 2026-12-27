import { afterEach, describe, expect, it, vi } from "vitest";
import { searchCatalogues, type CatalogueSearchUpdate } from "./catalogueSearch";
import type { CatalogueRecord } from "./shelfMatchTypes";
import type { TextSource } from "./sources/types";

afterEach(() => {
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
  it("asks the exact query, the title and author split and the tolerant query together, before any answer", () => {
    const fetchMock = stubCatalogues(() => EMPTY);
    void searchCatalogues("labyrinthes frank thilliez");
    // Nothing has been answered yet: all the BnF requests are already on their way.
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
    expect(final.candidates.map((candidate) => candidate.title)).toEqual(["L'orpheline d'Auschwitz", "La sage-femme de Berlin", "La sage-femme d'Auschwitz"]);
    expect(final.candidates.every((candidate) => candidate.author === "Anna Stuart")).toBe(true);
  });

  it("lists only the books of the author named by the authority file, with a misspelt name corrected", async () => {
    const authors = vi.fn(async (name: string) => (name.toLowerCase().includes("thilliez") ? ["Thilliez, Franck"] : []));
    stubCatalogues((cql) => (cql.includes("bib.author") || cql.includes("bib.title") ? bnfXml(POCKET, FLEUVE, book(isbn13("978236000001"), "Labyrinthes", "Jeff Saward", "Flammarion", "2003")) : EMPTY));
    const final = await searchCatalogues("FRANK THILLIEZ", { authors });
    expect(authors).toHaveBeenCalledWith("frank thilliez", undefined);
    // Pocket and Fleuve are one book (the same title and author): one candidate, Pocket first, the other as its edition.
    expect(final.candidates).toHaveLength(1);
    expect(final.candidates[0]).toMatchObject({ title: "Labyrinthes", author: "Franck Thilliez", publisher: "Pocket" });
    expect(final.candidates[0].editions?.map((edition) => edition.publisher)).toEqual(["Fleuve éditions"]);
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

  it("rejects only when aborted", async () => {
    stubCatalogues(() => EMPTY);
    const controller = new AbortController();
    const search = searchCatalogues("ANNA STUART", { signal: controller.signal });
    controller.abort();
    await expect(search).rejects.toMatchObject({ name: "AbortError" });
    await expect(searchCatalogues("ANNA STUART", { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
});
