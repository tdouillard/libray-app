import { afterEach, describe, expect, it, vi } from "vitest";
import { CatalogueError } from "../shelfCatalogue";
import { parseSruPage, swisscovery, swisscoveryIsbnUrl, swisscoveryRecordOfIsbn, swisscoveryUrl } from "./swisscovery";
import blacksadXml from "./__fixtures__/swisscovery-blacksad.xml?raw";
import dongenXml from "./__fixtures__/swisscovery-dongen.xml?raw";
import espadonXml from "./__fixtures__/swisscovery-espadon.xml?raw";
import labyrinthesXml from "./__fixtures__/swisscovery-labyrinthes.xml?raw";
import tessonXml from "./__fixtures__/swisscovery-tesson.xml?raw";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** An SRU answer with the given body, as the catalogue sends it. */
const answer = (xml: string, status = 200) => ({ ok: status < 400, status, text: async () => xml });
const emptyAnswer = '<searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/"><version>1.2</version><numberOfRecords>0</numberOfRecords></searchRetrieveResponse>';

type Field = [tag: string, subfields: Record<string, string>];
const LEADER = "01075nam a2200277 c 4500";
/** 008 with the language "fre" in positions 35 to 37. */
const CONTROL_008 = `${"0".repeat(35)}fre d`;

/** One MARC 21 record, with the given leader and fields (every indicator 1). */
const marc = (fields: Field[], leader = LEADER) =>
  `<record xmlns="http://www.loc.gov/MARC21/slim"><leader>${leader}</leader><controlfield tag="008">${CONTROL_008}</controlfield>${fields
    .map(
      ([tag, subs]) =>
        `<datafield ind1=" " ind2="1" tag="${tag}">${Object.entries(subs)
          .map(([code, text]) => `<subfield code="${code}">${text}</subfield>`)
          .join("")}</datafield>`
    )
    .join("")}</record>`;

/** An SRU answer holding the given MARC records. */
const sru = (...records: string[]) =>
  `<searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/"><version>1.2</version><numberOfRecords>${records.length}</numberOfRecords><records>${records
    .map((record) => `<record><recordSchema>marcxml</recordSchema><recordPacking>xml</recordPacking><recordData>${record}</recordData></record>`)
    .join("")}</records></searchRetrieveResponse>`;

const bookFields = (isbn: string, title: string, extra: Field[] = []): Field[] => [
  ["020", { a: isbn }],
  ["100", { a: "Thilliez, Franck" }],
  ["245", { a: title }],
  ...extra,
];

describe("swisscoveryUrl: the search of the words", () => {
  it("asks one clause per word, joined with 'and' (a quoted phrase finds nothing)", () => {
    const query = new URL(swisscoveryUrl(["labyrinthes", "thilliez"])).searchParams;
    expect(query.get("query")).toBe("alma.all_for_ui=labyrinthes and alma.all_for_ui=thilliez");
    expect(query.get("operation")).toBe("searchRetrieve");
    expect(query.get("recordSchema")).toBe("marcxml");
    expect(query.get("maximumRecords")).toBe("20");
  });
});

describe("parseSruPage: the books of an answer", () => {
  it("reads the ISBN, title, author, publisher, year, language and series of a book", () => {
    const [record] = parseSruPage(labyrinthesXml);
    expect(record).toMatchObject({
      isbn: "9782265155558",
      title: "Labyrinthes",
      series: "Fleuve noir",
      author: "Franck Thilliez",
      authors: ["Franck Thilliez"],
      publisher: "Fleuve noir",
      year: 2022,
      french: true,
    });
  });

  it("removes the sorting marks of a title and keeps its word", () => {
    expect(parseSruPage(tessonXml)).toEqual([
      expect.objectContaining({ isbn: "9782709668644", title: "Un tesson d'éternité", publisher: "JC Lattès", author: "Valérie Tong Cuong" }),
    ]);
  });

  it("gives a volume of a series its series, its number and its own title (Blacksad 3 'Ame rouge')", () => {
    const record = parseSruPage(blacksadXml).find((book) => book.isbn === "9782205055641");
    expect(record).toMatchObject({
      title: "Ame rouge",
      series: "Blacksad",
      volume: 3,
      authors: ["Juan Díaz Canales", "Juanjo Guarnido"],
      french: true,
    });
    expect(record?.collected).toBeUndefined();
  });

  it("reads a part of a series from 245 $a, $n and $p: the series is $a, the number $n, the title $p", () => {
    const record = parseSruPage(espadonXml).find((book) => book.isbn === "9782870970027");
    expect(record).toMatchObject({ title: "La poursuite fantastique", series: "Le secret de l'Espadon", volume: 1 });
  });

  it("keeps an intégrale as collected, with no volume", () => {
    const record = parseSruPage(espadonXml).find((book) => book.isbn === "9782870971970");
    expect(record).toMatchObject({ title: "Le secret de l'Espadon", collected: true, volume: undefined });
  });

  it("gives no series to a record with no series statement: its title is not a series", () => {
    const record = parseSruPage(tessonXml)[0];
    expect(record.series).toBeUndefined();
    expect(record.volume).toBeUndefined();
  });

  it("reads the authors from 100 and 700 as 'Forename Surname', and a name with a sorting mark", () => {
    const [record] = parseSruPage(dongenXml).filter((book) => book.isbn === "9782757213407");
    expect(record.authors).toEqual(["Anita Hopmans", "Kees van Dongen", "Nicolas Neumann"]);
    expect(record.author).toBe("Anita Hopmans, Kees van Dongen, Nicolas Neumann");
  });

  it("leaves out a record with no ISBN: seven records in the answer, one without 020, and one ISBN listed twice", () => {
    const books = parseSruPage(espadonXml);
    expect(books.every((book) => /^\d{13}$/.test(book.isbn))).toBe(true);
    expect(books).toHaveLength(5);
  });

  it("leaves out a record whose ISBN is not valid", () => {
    const records = parseSruPage(sru(marc(bookFields("2870970058", "SX1 contre-attaque")), marc(bookFields("9782000000006", "Titre valide"))));
    expect(records.map((record) => record.title)).toEqual(["Titre valide"]);
  });

  it("gives each ISBN once", () => {
    // The fixture holds "Rote Seele" twice with the same ISBN.
    const isbns = parseSruPage(blacksadXml).map((book) => book.isbn);
    expect(isbns.length).toBe(new Set(isbns).size);
  });

  it("gives nothing for an answer with no record", () => {
    expect(parseSruPage(emptyAnswer)).toEqual([]);
  });

  it("rejects a refused query (diagnostics) as a failure of the request, not an overload", () => {
    const refused =
      '<searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/"><diagnostics><diagnostic><message>Unsupported index</message></diagnostic></diagnostics></searchRetrieveResponse>';
    expect(() => parseSruPage(refused)).toThrow(CatalogueError);
    expect(() => parseSruPage(refused)).toThrow("Unsupported index");
  });

  it("rejects an answer that is not XML", () => {
    expect(() => parseSruPage("<html><body>Service unavailable")).toThrow(CatalogueError);
  });
});

describe("parseSruPage: the volumes and the series", () => {
  it("reads 't. 2', '[1], édition 2014' and '12, Ed. 1985' as volumes, and 'S163' (another numbering) as none", () => {
    const series = (value: string) => sru(marc(bookFields("9782000000006", "Titre", [["490", { a: "Serie", v: value }]])));
    expect(parseSruPage(series("t. 2"))[0]).toMatchObject({ series: "Serie", volume: 2 });
    expect(parseSruPage(series("[1], édition 2014"))[0]).toMatchObject({ volume: 1 });
    expect(parseSruPage(series("12, Ed. 1985"))[0]).toMatchObject({ volume: 12 });
    expect(parseSruPage(series("S163"))[0]).toMatchObject({ series: "Serie", volume: undefined });
  });

  it("gives no volume and flags a range of volumes ('1-3') as collected", () => {
    const [record] = parseSruPage(sru(marc(bookFields("9782000000006", "Le secret", [["490", { a: "Les aventures", v: "1-3" }]]))));
    expect(record).toMatchObject({ series: "Les aventures", volume: undefined, collected: true });
  });

  it("keeps the series of a record with no number (490 without $v) and no volume", () => {
    const [record] = parseSruPage(sru(marc(bookFields("9782000000006", "Tesson", [["490", { a: "Roman" }]]))));
    expect(record).toMatchObject({ series: "Roman", volume: undefined, collected: undefined });
  });

  it("takes the series of 490 only: an 830 added entry is not a series of the record", () => {
    const [record] = parseSruPage(sru(marc(bookFields("9782000000006", "Titre", [["830", { a: "Poches", v: "424" }]]))));
    expect(record.series).toBeUndefined();
    expect(record.volume).toBeUndefined();
  });
});

describe("parseSruPage: the ISBN and the kind of record", () => {
  it("reads an ISBN-10 with an X, and an ISBN followed by a note", () => {
    const isbns = parseSruPage(
      sru(
        marc(bookFields("220505564X", "Ame rouge")),
        marc([["020", { a: "9782205055641 (broché) : 19,90 €" }], ["245", { a: "Autre" }]])
      )
    ).map((record) => record.isbn);
    expect(isbns).toEqual(["9782205055641"]);
  });

  it("leaves out an article, a component part, and music (the leader tells)", () => {
    const article = marc(bookFields("9782000000006", "Un article"), "00000nab a2200000 c 4500");
    const music = marc(bookFields("9782000000020", "Une partition"), "00000ncj a2200000 c 4500");
    const monograph = marc(bookFields("9782000000037", "Un livre"), "00000nam a2200000 c 4500");
    expect(parseSruPage(sru(article, music, monograph)).map((record) => record.title)).toEqual(["Un livre"]);
  });

  it("leaves out a record with no title", () => {
    expect(parseSruPage(sru(marc([["020", { a: "9782000000006" }]])))).toEqual([]);
  });

  it("marks a book with no author as to be checked", () => {
    const [record] = parseSruPage(sru(marc([["020", { a: "9782000000006" }], ["245", { a: "Sans auteur" }]])));
    expect(record).toMatchObject({ title: "Sans auteur", needsCheck: true, author: undefined });
  });
});

describe("swisscovery.search", () => {
  it("returns the books of the answer for the words of the text", async () => {
    const fetch = vi.fn(async () => answer(tessonXml));
    vi.stubGlobal("fetch", fetch);
    const records = await swisscovery.search("un tesson d'eternite");

    expect(records.map((record) => record.isbn)).toEqual(["9782709668644"]);
    const [url] = fetch.mock.calls[0] as unknown as [string];
    expect(new URL(url).searchParams.get("query")).toBe("alma.all_for_ui=tesson and alma.all_for_ui=eternite");
  });

  it("retries once with the first half of the words when the full text finds nothing", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(answer(emptyAnswer)).mockResolvedValueOnce(answer(labyrinthesXml));
    vi.stubGlobal("fetch", fetch);
    const records = await swisscovery.search("labyrinthes franck thilliez");

    const queries = fetch.mock.calls.map(([url]) => new URL(String(url)).searchParams.get("query"));
    expect(queries).toEqual([
      "alma.all_for_ui=labyrinthes and alma.all_for_ui=franck and alma.all_for_ui=thilliez",
      "alma.all_for_ui=labyrinthes and alma.all_for_ui=franck",
    ]);
    expect(records).toHaveLength(2);
  });

  it("gives an empty list for a text with no word, without any request", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await swisscovery.search("  -- ")).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects an HTTP error, as overloaded when the catalogue is", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer("", 503)));
    const error = await swisscovery.search("blacksad").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CatalogueError);
    expect(error).toMatchObject({ status: 503, overloaded: true });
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
    const pending = swisscovery.search("blacksad ame rouge", controller.signal).catch((caught: unknown) => caught);
    controller.abort();
    const thrown = await pending;
    expect(thrown).toHaveProperty("name", "AbortError");
    expect(thrown).not.toBeInstanceOf(CatalogueError);
  });
});

describe("swisscovery by ISBN (the lookup of one book)", () => {
  it("asks the catalogue's ISBN index, with the ISBN alone", () => {
    const url = new URL(swisscoveryIsbnUrl("9782265155558"));
    expect(url.searchParams.get("query")).toBe("alma.isbn=9782265155558");
    expect(url.searchParams.get("maximumRecords")).toBe("5");
  });

  it("gives the record that carries the ISBN asked for", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(labyrinthesXml, { status: 200 })));
    const record = await swisscoveryRecordOfIsbn("9782265155558");
    expect(record).toMatchObject({ isbn: "9782265155558" });
    expect(record?.title).toBeTruthy();
  });

  it("gives nothing when the answer holds no record with that ISBN (another book is never used)", async () => {
    // The answer is the Labyrinthes record; the ISBN asked is the one of another book (Tesson).
    vi.stubGlobal("fetch", vi.fn(async () => new Response(labyrinthesXml, { status: 200 })));
    expect(await swisscoveryRecordOfIsbn("9782709668644")).toBeNull();
  });

  it("gives nothing for an empty answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('<?xml version="1.0"?><srw:searchRetrieveResponse xmlns:srw="http://www.loc.gov/zing/srw/"><srw:numberOfRecords>0</srw:numberOfRecords></srw:searchRetrieveResponse>', { status: 200 }))
    );
    expect(await swisscoveryRecordOfIsbn("9782265155558")).toBeNull();
  });

  it("rejects an HTTP error, so the lookup reports the source as failed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    await expect(swisscoveryRecordOfIsbn("9782265155558")).rejects.toHaveProperty("name", "CatalogueError");
  });
});

