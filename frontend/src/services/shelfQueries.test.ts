import { afterEach, describe, expect, it, vi } from "vitest";
import { createShelfSearcher, findCandidates, type DetectedSpine } from "./shelfSearch";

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

/** The same answer, with the number of records the catalogue holds for the query. */
const withTotal = (total: number, xml: string) => xml.replace("<srw:records>", `<srw:numberOfRecords>${total}</srw:numberOfRecords><srw:records>`);

const album = (isbn: string, title: string, volume: string, publisher = "Dupuis"): Fields => [
  ["010", { a: isbn }],
  ["101", { a: "fre" }],
  ["200", { a: title }],
  ["210", { c: publisher, d: "cop. 1988" }],
  ["461", { t: "Jeremiah .", v: volume }],
  ["700", { a: "Hermann" }],
];
const STRIKE = album("9782800115948", "Strike", "13");
const KURDY = album("9782010094279", "Kurdy Malloy", "35");
const STRIKE_SPINE: DetectedSpine = { title: "Strike", volume: 13, series: "Jeremiah", author: "Hermann" };

/** Answers each request by its URL (decoded); an Error makes that request fail. */
function stubByQuery(answer: (query: string) => string | Error) {
  const fetchMock = vi.fn(async (url: string) => {
    const reply = answer(decodeURIComponent(url));
    if (reply instanceof Error) throw reply;
    return { ok: true, text: async () => reply, json: async () => ({ docs: [] }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** The queries asked, decoded, in order. */
const asked = (fetchMock: { mock: { calls: unknown[][] } }) => fetchMock.mock.calls.map(([url]) => decodeURIComponent(String(url)));
/** Whether one of the queries asked holds this text. */
const asks = (fetchMock: { mock: { calls: unknown[][] } }, text: string) => asked(fetchMock).some((query) => query.includes(text));

describe("numbers that belong to the title", () => {
  it("searches the 3-digit number of a title ('VOL 714 POUR SYDNEY'), not only the words", async () => {
    const fetchMock = stubByQuery(() => bnfXml());
    await findCandidates({ title: "VOL 714 POUR SYDNEY" });
    expect(asked(fetchMock)[0]).toContain('(bib.anywhere all "714 pour sydney")');
  });

  it("keeps a 4-digit title ('1984') and a 3-digit one next to a short word ('KM. 357')", async () => {
    const fetchMock = stubByQuery(() => bnfXml());
    await findCandidates({ title: "1984 Orwell" });
    expect(asked(fetchMock)[0]).toContain('(bib.anywhere all "1984 orwell")');

    const other = stubByQuery(() => bnfXml());
    await findCandidates({ title: "KM. 357" });
    expect(asked(other)[0]).toContain('(bib.anywhere all "357")');
  });

  it("leaves out the number that is the volume of the spine", async () => {
    const fetchMock = stubByQuery(() => bnfXml());
    await findCandidates({ title: "Sydney 114", volume: 114 });
    expect(asked(fetchMock)[0]).toContain('bib.title all "sydney 114"');
  });

  it("takes a number too big for a volume as a word of the title", async () => {
    const fetchMock = stubByQuery(() => bnfXml());
    await findCandidates({ title: "VOL POUR SYDNEY", volume: 714 });
    expect(asked(fetchMock)[0]).toContain('(bib.anywhere all "pour sydney 714")');
  });

  it("asks the words without the number when the number finds nothing ('VOL 714 POUR SYDNEY')", async () => {
    const pourSydney = album("9782800115948", "Pour Sydney", "1");
    const fetchMock = stubByQuery((query) => (query.includes('"pour sydney"') && !query.includes("714") ? bnfXml(pourSydney) : bnfXml()));
    const match = await findCandidates({ title: "VOL 714 POUR SYDNEY" });
    expect(asks(fetchMock, '(bib.anywhere all "pour sydney")')).toBe(true);
    expect(match.candidates[0]).toMatchObject({ title: "Pour Sydney" });
  });

  it("does not let a collection number ('folio 939') block the search of the title", async () => {
    const fetchMock = stubByQuery((query) => (query.includes('"pour sydney"') && !query.includes("939") ? bnfXml(album("9782800115948", "Pour Sydney", "1")) : bnfXml()));
    const match = await findCandidates({ title: "Pour Sydney folio 939" });
    expect(asks(fetchMock, '(bib.anywhere all "pour sydney 939")')).toBe(true);
    expect(asks(fetchMock, '(bib.anywhere all "pour sydney")')).toBe(true);
    expect(match.candidates[0]).toMatchObject({ title: "Pour Sydney" });
  });
});

describe("title and author together", () => {
  it("asks the title and the author in one request, and is sure of the book found that way", async () => {
    const servais: Fields = [["010", { a: "9782800167145" }], ["101", { a: "fre" }], ["200", { a: "Les chemins de Compostelle" }], ["700", { a: "Servais" }]];
    const fetchMock = stubByQuery((query) => (query.includes('bib.author all "servais"') ? bnfXml(servais) : bnfXml()));
    const match = await findCandidates({ title: "CHEMINS COMPOSTELLE SERVAIS" });
    expect(asked(fetchMock).filter((url) => url.includes("bnf.fr"))[1]).toContain('(bib.title all "compostelle chemins" and bib.author all "servais")');
    expect(match).toMatchObject({ confidence: "sure", candidates: [{ title: "Les chemins de Compostelle", author: "Servais" }] });
    // Open Library is asked at the same time as the title and the author (one more request): only the BnF's are counted.
    expect(asked(fetchMock).filter((query) => query.includes("bnf.fr"))).toHaveLength(2);
  });

  it("holds the other splits of the words in the same request, the author being the first or the last word", async () => {
    const fetchMock = stubByQuery(() => bnfXml());
    await findCandidates({ title: "Belle Mort Bablet" });
    const titleAuthor = asked(fetchMock).find((query) => query.includes("bib.author all"));
    expect(titleAuthor).toContain('(bib.title all "belle mort" and bib.author all "bablet")');
    expect(titleAuthor).toContain('(bib.title all "belle" and bib.author all "mort bablet")');
    expect(titleAuthor?.length ?? 0).toBeLessThan(1500);
  });
});

describe("series", () => {
  it("keeps a volume of the series pool in thorough: the pool is seeded, nothing is lost", async () => {
    const fetchMock = stubByQuery((query) => (query.includes('"jeremiah hermann"') ? withTotal(1, bnfXml(STRIKE)) : bnfXml()));
    const searcher = createShelfSearcher();
    searcher.learn(["JEREMIAH 13 STRIKE HERMANN", "JEREMIAH 12 TU PIGES HERMANN", "JEREMIAH 14 KURDY HERMANN"]);
    const match = await searcher.thorough(STRIKE_SPINE);
    expect(match).toMatchObject({ confidence: "sure", candidates: [{ isbn: "9782800115948" }] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("widens to the whole series, once, when the spine has no number and the candidates share one series", async () => {
    // Both volumes fit the spine, but neither number is read: the user must pick, and the series is asked in full.
    const fetchMock = stubByQuery(() => bnfXml(STRIKE, KURDY));
    const match = await findCandidates({ title: "Jeremiah Hermann" });
    expect(match.confidence).toBe("unsure");
    expect(match.candidates).toHaveLength(2);
    const whole = fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("maximumRecords=100"));
    expect(whole).toHaveLength(1);
    expect(decodeURIComponent(whole[0])).toContain('bib.title all "jeremiah" and bib.author all "hermann"');
  });

  it("asks the series of a settled match found by a later request, so that the other spines find it", async () => {
    // The volume query finds nothing: the whole-text request finds the book, which confirms the series.
    const fetchMock = stubByQuery((query) => (query.includes('bib.title all "strike jeremiah hermann 13"') ? bnfXml() : bnfXml(STRIKE)));
    const searcher = createShelfSearcher();
    const match = await searcher.thorough(STRIKE_SPINE);
    expect(match.confidence).toBe("sure");
    await vi.waitFor(() => expect(asked(fetchMock).some((query) => query.includes('(bib.anywhere all "jeremiah")'))).toBe(true));
  });

  it("does not ask the series for a spine found by its first request", async () => {
    const fetchMock = stubByQuery(() => bnfXml(STRIKE));
    const match = await createShelfSearcher().thorough(STRIKE_SPINE);
    expect(match.confidence).toBe("sure");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
