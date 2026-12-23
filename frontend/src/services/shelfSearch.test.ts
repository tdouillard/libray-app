import { afterEach, describe, expect, it, vi } from "vitest";
import { findCandidates, looksLikeTitle, parseBnfRecords, scoreRecord, type CatalogueRecord } from "./shelfSearch";

afterEach(() => vi.unstubAllGlobals());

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

const album = (isbn: string, title: string, volume: string, publisher = "Dupuis"): Fields => [
  ["010", { a: isbn }],
  ["101", { a: "fre" }],
  ["200", { a: title }],
  ["210", { c: publisher, d: "cop. 1988" }],
  ["461", { t: "Jeremiah .", v: volume }],
  ["700", { a: "Hermann" }],
];
const STRIKE = album("2-8001-1594-7", "Strike", "13");

/** Answers the BnF and Open Library requests; an Error makes that catalogue fail. */
function stubCatalogues({ bnf = bnfXml(), openLibrary = [] as unknown[] }: { bnf?: string | Error; openLibrary?: unknown[] | Error }) {
  const fetchMock = vi.fn(async (url: string) => {
    const answer = url.includes("bnf.fr") ? bnf : openLibrary;
    if (answer instanceof Error) throw answer;
    return { ok: true, text: async () => answer, json: async () => ({ docs: answer }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const record = (changes: Partial<CatalogueRecord>): CatalogueRecord => ({ isbn: "9782800115948", title: "Strike", french: true, ...changes });

describe("parseBnfRecords", () => {
  it("reads the series, volume and publisher, and skips records without an ISBN", () => {
    const records = parseBnfRecords(bnfXml(STRIKE, [["200", { a: "Strike" }]]));
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      isbn: "9782800115948", title: "Strike", series: "Jeremiah", volume: 13, author: "Hermann", publisher: "Dupuis", year: 1988, french: true,
    });
  });
});

describe("scoreRecord", () => {
  const kurdy = record({ title: "Kurdy Malloy et mama Olga", series: "Jeremiah", volume: 35, author: "Hermann", publisher: "Dupuis" });

  it("trusts the album title over a misread number", () => {
    const spine = { title: "JEREMIAN 38, KURDY MALLOY DUPUIS" };
    const tuPiges = { ...kurdy, title: "Tu piges ?", volume: 38 };
    expect(scoreRecord(spine, kurdy)).toBeGreaterThan(0.8);
    expect(scoreRecord({ title: "JEREMIAN 88 KURDY MALLOY" }, kurdy)).toBeGreaterThan(scoreRecord({ title: "JEREMIAN 88 KURDY MALLOY" }, tuPiges));
  });
  it("rejects another volume of the series", () => {
    const vagabond = record({ title: "Vagabond", volume: 4 });
    expect(scoreRecord({ title: "Vagabond", volume: 3 }, vagabond)).toBeLessThan(0.55);
    expect(scoreRecord({ title: "Vagabond", volume: 3 }, { ...vagabond, volume: 3 })).toBeGreaterThan(0.8);
  });
  it("prefers the exact series over a longer name", () => {
    const spine = { title: "Vagabond", volume: 3 };
    expect(scoreRecord(spine, record({ title: "Vagabond", volume: 3 }))).toBeGreaterThan(
      scoreRecord(spine, record({ title: "Kenshin le vagabond", volume: 3 })) + 0.2
    );
  });
  it("prefers the publisher printed on the spine", () => {
    const spine = { title: "HERMANN STRIKE DUPUIS" };
    expect(scoreRecord(spine, record({ publisher: "Dupuis" }))).toBeGreaterThan(scoreRecord(spine, record({ publisher: "Hachette" })) + 0.15);
  });
  it("does not replace an English book by its translation, but accepts a French edition with an English title", () => {
    expect(scoreRecord({ title: "Rory Stewart The Marches" }, record({ title: "Les Marches", author: "Rory Stewart" }))).toBeLessThan(0.8);
    expect(scoreRecord({ title: "The Promised Neverland", volume: 2 }, record({ title: "The Promised Neverland", volume: 2 }))).toBeGreaterThan(1);
  });
  it("prefers the edition named on the spine", () => {
    const spine = { title: "Vagabond", volume: 3, hint: "VIZBIG" };
    expect(scoreRecord(spine, record({ title: "Vagabond VIZBIG Edition", volume: 3, french: false }))).toBeGreaterThan(
      scoreRecord(spine, record({ title: "Vagabond", volume: 3 }))
    );
  });
});

describe("findCandidates", () => {
  it("is sure of a single good match and does not ask Open Library", async () => {
    const fetchMock = stubCatalogues({ bnf: bnfXml(STRIKE) });
    const match = await findCandidates({ title: "HERMANN JEREMIAH 13 STRIKE" });
    expect(match.confidence).toBe("sure");
    expect(match.candidates[0].isbn).toBe("9782800115948");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("leaves the choice between two editions to the user", async () => {
    stubCatalogues({ bnf: bnfXml(STRIKE, album("9782010094279", "Strike", "13", "Hachette")) });
    const match = await findCandidates({ title: "HERMANN JEREMIAH 13 STRIKE" });
    expect(match.confidence).toBe("unsure");
    expect(match.candidates).toHaveLength(2);
  });

  it("is not sure of a title without its author, series, volume or publisher", async () => {
    const fields = (author: string): Fields => [["010", { a: "9782800115948" }], ["101", { a: "fre" }], ["200", { a: "Histoire naturelle" }], ["700", { a: author }]];
    stubCatalogues({ bnf: bnfXml(fields("Buffon")) });
    expect((await findCandidates({ title: "HISTOIRE NATURELLE" })).confidence).toBe("unsure");
    expect((await findCandidates({ title: "BUFFON HISTOIRE NATURELLE" })).confidence).toBe("sure");
  });

  it("is not sure when much of the text has nothing to do with the book", async () => {
    stubCatalogues({ bnf: bnfXml([["010", { a: "9782800115948" }], ["101", { a: "fre" }], ["200", { a: "Cuore" }]]) });
    expect((await findCandidates({ title: "orow cuore" })).confidence).toBe("unsure");
  });

  it("is not sure of a volume whose number was not read", async () => {
    stubCatalogues({ bnf: bnfXml([["010", { a: "9782344073025" }], ["200", { a: "Zheng Shi", h: "2" }], ["700", { a: "Delitte" }]]) });
    expect((await findCandidates({ title: "ZHENG SHI DELITTE" })).confidence).toBe("unsure");
  });

  it("retries with pairs of words when the whole text finds nothing", async () => {
    const fetchMock = stubCatalogues({});
    await findCandidates({ title: "SIRENES BAGDAD KHADRO" });
    const second = decodeURIComponent(fetchMock.mock.calls[1][0]);
    expect(second).toContain('(bib.anywhere all "sirenes bagdad") or (bib.anywhere all "sirenes khadro")');
  });

  it("falls back to the edition picked by Open Library, never to the first ISBN of a work", async () => {
    const fetchMock = stubCatalogues({
      openLibrary: [
        {
          title: "Our Island Stories",
          author_name: ["Corinne Fowler"],
          isbn: ["9789754062373", "9780141999838"],
          editions: { docs: [{ title: "Our Island Stories", isbn: ["9780141999838"], language: ["eng"] }] },
        },
        { title: "Our Island Stories", isbn: ["9789754062373", "9782344059487"] },
      ],
    });
    const match = await findCandidates({ title: "Our Island Stories Corinne Fowler" });
    expect(match.candidates.map((c) => c.isbn)).toEqual(["9780141999838"]);
    expect(fetchMock.mock.calls.at(-1)?.[0]).toContain("editions.key");
    expect(match.confidence).toBe("unsure");
  });

  it("is not sure of an Open Library book whose author is not on the spine", async () => {
    stubCatalogues({ openLibrary: [{ title: "Vagabond Vol. 3", author_name: ["Someone Else"], isbn: ["9798897229918"] }] });
    const match = await findCandidates({ title: "Vagabond", volume: 3 });
    expect(match.candidates).toHaveLength(1);
    expect(match.confidence).toBe("unsure");
  });

  it("uses one catalogue when the other is down, and throws when nothing was found", async () => {
    stubCatalogues({ bnf: new Error("offline"), openLibrary: [{ title: "Hedgelands", author_name: ["Christopher Hart"], isbn: ["9781915294203"] }] });
    expect((await findCandidates({ title: "HEDGELANDS Christopher Hart" })).candidates).toHaveLength(1);
    stubCatalogues({ bnf: new Error("offline") });
    await expect(findCandidates({ title: "Berserk Miura" })).rejects.toThrow("offline");
  });

  it("returns nothing for unrelated records", async () => {
    stubCatalogues({ bnf: bnfXml(STRIKE) });
    expect(await findCandidates({ title: "Dragon Ball Toriyama" })).toEqual({ confidence: "none", candidates: [] });
  });
});

describe("looksLikeTitle", () => {
  it("tells words from OCR noise", () => {
    expect(looksLikeTitle("QUI EST RENARD BLEU")).toBe(true);
    expect(looksLikeTitle("ew a wean")).toBe(false);
  });
});
