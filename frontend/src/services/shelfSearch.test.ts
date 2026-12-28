import { afterEach, describe, expect, it, vi } from "vitest";
import { createGate } from "./catalogueGate";
import {
  createCatalogueGates,
  createShelfSearcher,
  findCandidates,
  looksLikeTitle,
  tolerantQuery,
  parseBnfRecords,
  scoreRecord,
  spineLabel,
  type CatalogueRecord,
  type DetectedSpine,
  type ShelfMatch,
} from "./shelfSearch";
import { createScanTimer } from "./scanTimer";
import { setSourceRows } from "./sources/registry";
import type { SourceRow } from "./sources/types";

const kept = vi.hoisted(() => ({ cachedPage: vi.fn(async (): Promise<string | null> => null), keepPage: vi.fn() }));
vi.mock("./catalogueCache", () => kept);

afterEach(() => {
  kept.cachedPage.mockReset().mockResolvedValue(null);
  kept.keepPage.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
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

/** Answers each request by its URL; an Error makes that request fail. */
function stubByUrl(answer: (url: string) => string | Error) {
  const fetchMock = vi.fn(async (url: string) => {
    const reply = answer(url);
    if (reply instanceof Error) throw reply;
    return { ok: true, text: async () => reply };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** The series queries of a scan are the ones naming the series with `bib.anywhere` or in the title. */
const isSeriesQuery = (url: string) => url.includes("bib.anywhere") || url.includes("bib.title%20all%20%22jeremiah%22");

const record = (changes: Partial<CatalogueRecord>): CatalogueRecord => ({ isbn: "9782800115948", title: "Strike", french: true, ...changes });

/** Lets the background requests and their callbacks run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Texts read on a shelf, where "jeremiah" and "hermann" come up on three spines. */
const JEREMIAH_TEXTS = ["JEREMIAH 13 STRIKE HERMANN", "JEREMIAH 12 TU PIGES HERMANN", "JEREMIAH 14 KURDY HERMANN"];
const STRIKE_SPINE: DetectedSpine = { title: "Strike", volume: 13, series: "Jeremiah", author: "Hermann" };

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
  it("takes the publisher given by the reader into account, but not as a search word", () => {
    const strike = record({ title: "Strike", series: "Jeremiah", volume: 13, author: "Hermann", publisher: "Dupuis" });
    expect(scoreRecord({ title: "Strike", publisher: "Dupuis" }, strike)).toBeGreaterThan(
      scoreRecord({ title: "Strike", publisher: "Dupuis" }, { ...strike, publisher: "Hachette" })
    );
  });
  it("does not replace an English book by its translation, but accepts a French edition with an English title", () => {
    // The author read on the spine adds 0.08: the translation is not sure, see shelfRank.test.ts.
    expect(scoreRecord({ title: "Rory Stewart The Marches" }, record({ title: "Les Marches", author: "Rory Stewart" }))).toBeLessThan(0.85);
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

  it("groups two editions of one book, and is only likely of the first: the spine does not tell which", async () => {
    stubCatalogues({ bnf: bnfXml(STRIKE, album("9782010094279", "Strike", "13", "Hachette")) });
    const match = await findCandidates({ title: "HERMANN JEREMIAH 13 STRIKE" });
    expect(match.confidence).toBe("likely");
    expect(match.candidates).toHaveLength(1);
    expect(match.candidates[0].editions).toHaveLength(1);
  });

  it("is not sure of a title without its author, series, volume or publisher", async () => {
    const fields = (author: string): Fields => [["010", { a: "9782800115948" }], ["101", { a: "fre" }], ["200", { a: "Histoire naturelle" }], ["700", { a: author }]];
    stubCatalogues({ bnf: bnfXml(fields("Buffon")) });
    // Two distinctive words of the title, all read, are evidence enough to be likely (never sure without the author).
    expect((await findCandidates({ title: "HISTOIRE NATURELLE" })).confidence).toBe("likely");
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

  it("retries with the title and the author, then with pairs of words, when the whole text finds nothing", async () => {
    const fetchMock = stubCatalogues({});
    await findCandidates({ title: "SIRENES BAGDAD KHADRO" });
    // The fielded question comes right after the whole text; the pairs are asked later, with the spellings, and
    // Open Library is asked together with the fielded question, so its request may come in between.
    const asked = fetchMock.mock.calls.map(([url]) => decodeURIComponent(url));
    expect(asked.filter((url) => url.includes("bnf.fr"))[1]).toContain('(bib.title all "bagdad khadro" and bib.author all "sirenes")');
    expect(asked.some((url) => url.includes('(bib.anywhere all "sirenes bagdad") or (bib.anywhere all "sirenes khadro")'))).toBe(true);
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
    // Open Library is asked together with the BnF requests of its step, so it is not always the last request.
    const openLibraryUrl = fetchMock.mock.calls.map(([url]) => String(url)).find((url) => url.includes("openlibrary.org"));
    expect(openLibraryUrl).toContain("editions.key");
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

describe("createShelfSearcher", () => {
  it("asks once for identical requests, also when they are concurrent, and retries a failed one", async () => {
    const fetchMock = stubCatalogues({ bnf: bnfXml(STRIKE) });
    const searcher = createShelfSearcher();
    const [first, second] = await Promise.all([searcher.quick(STRIKE_SPINE), searcher.quick(STRIKE_SPINE)]);
    expect(first.confidence).toBe("sure");
    expect(second.confidence).toBe("sure");
    expect((await searcher.thorough(STRIKE_SPINE)).confidence).toBe("sure");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const flaky = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ok: true, text: async () => bnfXml(STRIKE) });
    vi.stubGlobal("fetch", flaky);
    const retrying = createShelfSearcher();
    await expect(retrying.quick(STRIKE_SPINE)).rejects.toThrow("offline");
    expect((await retrying.quick(STRIKE_SPINE)).confidence).toBe("sure");
    expect(flaky).toHaveBeenCalledTimes(2);
  });

  it("records the time of its requests, its ranking and its steps when given a timer", async () => {
    stubCatalogues({ bnf: bnfXml(STRIKE) });
    const timer = createScanTimer();
    const searcher = createShelfSearcher(undefined, undefined, timer);
    expect((await searcher.quick(STRIKE_SPINE)).confidence).toBe("sure");
    expect((await searcher.thorough(STRIKE_SPINE)).confidence).toBe("sure");
    const spans = timer.spans();
    expect(spans["bnf.fetch"]).toMatchObject({ n: 1 });
    expect(spans["bnf.parse"]).toMatchObject({ n: 1 });
    expect(spans["bnf.wait"]).toMatchObject({ n: 1 });
    expect(spans["bnf.cached"]).toMatchObject({ n: 1 });
    expect(spans["pool.wait"]).toMatchObject({ n: 2 });
    expect(spans.rank.n).toBeGreaterThan(0);

    stubCatalogues({ bnf: bnfXml() });
    const quiet = createScanTimer();
    await createShelfSearcher(undefined, undefined, quiet).thorough({ title: "Alpha Beta" });
    expect(quiet.spans()["step.whole"]).toEqual({ n: 1, ms: expect.any(Number), max: expect.any(Number), hits: 0 });
  });

  it("starts one series request once three texts read the same word", async () => {
    const fetchMock = stubByUrl(() => withTotal(1, bnfXml(STRIKE)));
    const searcher = createShelfSearcher();
    searcher.learn(JEREMIAH_TEXTS.slice(0, 2));
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();

    searcher.learn(JEREMIAH_TEXTS);
    searcher.learn(JEREMIAH_TEXTS);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(fetchMock.mock.calls[0][0])).toContain('(bib.anywhere all "jeremiah hermann")');
  });

  it("starts at most four series requests per scan", async () => {
    const fetchMock = stubByUrl(() => withTotal(1, bnfXml()));
    const searcher = createShelfSearcher();
    const words = ["alphas", "bravos", "charlies", "deltas", "echoes", "foxtrot", "hotels", "indias", "julietts", "kilowatt"];
    searcher.learn([1, 2, 3].flatMap((n) => [0, 2, 4, 6, 8].map((i) => `${words[i]} ${words[i + 1]} ${n}`)));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("starts no request for a word that comes up alone", async () => {
    const fetchMock = stubByUrl(() => withTotal(1, bnfXml()));
    createShelfSearcher().learn(["Lyon Archives", "Histoire de Lyon", "Lyon secret", "Peinture lyonnaise"]);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("decides alone from a complete pool, without another request", async () => {
    const fetchMock = stubByUrl((url) => (isSeriesQuery(url) ? withTotal(1, bnfXml(STRIKE)) : bnfXml()));
    const searcher = createShelfSearcher();
    searcher.learn(JEREMIAH_TEXTS);
    const match = await searcher.quick(STRIKE_SPINE);
    expect(match.confidence).toBe("sure");
    expect(match.candidates[0].isbn).toBe("9782800115948");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not decide sure alone from an incomplete pool", async () => {
    // 500 records in the catalogue, only three pages of them read: other editions may be missing.
    const fetchMock = stubByUrl((url) => (isSeriesQuery(url) ? withTotal(500, bnfXml(STRIKE)) : bnfXml()));
    const searcher = createShelfSearcher();
    searcher.learn(JEREMIAH_TEXTS);
    const match = await searcher.quick(STRIKE_SPINE);
    expect(match.confidence).toBe("likely");
    expect(match.candidates).toHaveLength(1);
    // Three pages of the series, then the spine's own request.
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(decodeURIComponent(fetchMock.mock.calls[1][0])).toContain("startRecord=2");
  });

  it("does not let a failed series request stop quick, nor leave an unhandled rejection", async () => {
    stubByUrl((url) => (isSeriesQuery(url) ? new Error("offline") : bnfXml(STRIKE)));
    const searcher = createShelfSearcher();
    searcher.learn(JEREMIAH_TEXTS);
    const match = await searcher.quick(STRIKE_SPINE);
    expect(match.candidates).toHaveLength(1);

    stubByUrl(() => new Error("offline"));
    const offline = createShelfSearcher();
    offline.learn(JEREMIAH_TEXTS);
    await flush();
    await expect(offline.quick(STRIKE_SPINE)).rejects.toThrow("offline");
  });

  it("gives up on a late BnF answer after 8 s, and thorough gets it from the cache", async () => {
    vi.useFakeTimers();
    let reply!: (value: unknown) => void;
    const fetchMock = vi.fn(() => new Promise((resolve) => (reply = resolve)));
    vi.stubGlobal("fetch", fetchMock);
    const searcher = createShelfSearcher();

    const late = searcher.quick(STRIKE_SPINE);
    await vi.advanceTimersByTimeAsync(8000);
    await expect(late).resolves.toEqual({ confidence: "none", candidates: [] });

    reply({ ok: true, text: async () => bnfXml(STRIKE) });
    expect((await searcher.thorough(STRIKE_SPINE)).confidence).toBe("sure");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps at most ten BnF requests running at once", async () => {
    vi.useFakeTimers();
    const replies: Array<() => void> = [];
    const fetchMock = vi.fn(() => new Promise((resolve) => replies.push(() => resolve({ ok: true, text: async () => bnfXml() }))));
    vi.stubGlobal("fetch", fetchMock);
    const searcher = createShelfSearcher();

    const titles = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet", "Kilo", "Lima"];
    const runs = titles.map((title) => searcher.quick({ title: `${title} Zulu` }));
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(10);

    replies.shift()?.();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(11);

    await vi.advanceTimersByTimeAsync(8000);
    await expect(Promise.all(runs)).resolves.toHaveLength(12);
    // The requests still waiting are sent and answered here, so that none of them runs in the next test.
    while (replies.length > 0) {
      replies.shift()?.();
      await vi.advanceTimersByTimeAsync(1);
    }
  });

  it("rejects pending calls with an AbortError when the scan is aborted", async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))
      )
    );
    const searcher = createShelfSearcher(controller.signal);
    const running = searcher.thorough(STRIKE_SPINE);
    controller.abort();
    await expect(running).rejects.toHaveProperty("name", "AbortError");
    await expect(searcher.quick(STRIKE_SPINE)).rejects.toHaveProperty("name", "AbortError");
  });

  it("shares the BnF limit between searchers given the same gates", async () => {
    let running = 0;
    let most = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const bnf = url.includes("bnf.fr");
        if (bnf) {
          running += 1;
          most = Math.max(most, running);
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (bnf) running -= 1;
        return bnf ? { ok: true, text: async () => bnfXml() } : { ok: true, json: async () => ({ docs: [] }) };
      })
    );
    const gates = createCatalogueGates();
    const first = createShelfSearcher(undefined, gates);
    const second = createShelfSearcher(undefined, gates);
    const titles = ["Alpha Beta", "Gamma Delta", "Epsilon Zeta", "Eta Theta", "Iota Kappa", "Lambda Muse", "Nicolas Xavier", "Omicron Pierre", "Rhodes Sigma", "Tauber Upsilon", "Phidias Chimera", "Psyche Omega"];
    await Promise.all([
      ...titles.slice(0, 6).map((title) => first.thorough({ title })),
      ...titles.slice(6).map((title) => second.thorough({ title })),
    ]);
    // Twelve searches want a BnF slot at once: two searchers with their own limits would reach twenty.
    expect(most).toBe(10);
  });

  it("gives the shared slots back when a searcher is stopped", async () => {
    let hang = true;
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise((resolve, reject) => {
          if (!hang) {
            resolve({ ok: true, text: async () => bnfXml(STRIKE), json: async () => ({ docs: [] }) });
            return;
          }
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        })
    );
    vi.stubGlobal("fetch", fetchMock);
    const gates = createCatalogueGates();
    const controller = new AbortController();
    const stopped = createShelfSearcher(controller.signal, gates);
    const titles = ["Alpha Beta", "Gamma Delta", "Epsilon Zeta", "Eta Theta", "Iota Kappa", "Lambda Muse", "Nicolas Xavier", "Omicron Pierre", "Rhodes Sigma", "Tauber Upsilon"];
    const running = titles.map((title) => stopped.thorough({ title }).catch(() => undefined));
    // All ten BnF slots are taken by requests that never answer.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(10));
    controller.abort();
    await Promise.all(running);

    hang = false;
    const other = createShelfSearcher(undefined, gates);
    expect((await other.thorough(STRIKE_SPINE)).confidence).toBe("sure");
  });
});

describe("rough readings (OCR): the catalogue answers, the text is ranked loosely, a rough match is never sure", () => {
  const MALGRE: Fields = [["010", { a: "9782800115948" }], ["101", { a: "fre" }], ["200", { a: "Malgré tout" }], ["210", { c: "Dargaud" }], ["700", { a: "Lafebre", b: "Jordi" }]];
  const HOKA: Fields = [["010", { a: "9782010094279" }], ["101", { a: "fre" }], ["200", { a: "Hoka hey !" }], ["210", { c: "Éditions i" }], ["700", { a: "Neyef" }]];
  const TANANARIVE: Fields = [
    ["010", { a: "9782344073025" }], ["101", { a: "fre" }], ["200", { a: "Tananarive" }], ["700", { a: "Vallée", b: "Sylvain" }], ["701", { a: "Eacersall", b: "Mark" }],
  ];

  it("finds the book with a misspelt word of its title, when the author is read: likely, never sure", async () => {
    stubCatalogues({ bnf: bnfXml(MALGRE) });
    const match = await findCandidates({ title: "Mahogre tout JORDI LAFEBRE" });
    expect(match.candidates[0]).toMatchObject({ title: "Malgré tout", author: "Jordi Lafebre" });
    expect(match.confidence).toBe("likely");
  });

  it("splits a glued word the way the catalogue indexes it: 'HOKAHEY' is 'Hoka hey', with or without the author", async () => {
    stubByUrl((url) => (decodeURIComponent(url).includes("hoka hey") ? bnfXml(HOKA) : bnfXml()));
    const withAuthor = await findCandidates({ title: "HOKAHEY!× NEYEF" });
    expect(withAuthor.candidates[0]).toMatchObject({ title: "Hoka hey !" });
    expect(withAuthor.confidence).toBe("likely");
    expect((await findCandidates({ title: "HOKAHEY!×" })).candidates[0]).toMatchObject({ title: "Hoka hey !" });
  });

  it("proposes the only book of two authors read when the title is not, and never as sure", async () => {
    const both: Fields = [["010", { a: "9782800115948" }], ["101", { a: "fre" }], ["200", { a: "Leave them alone" }], ["700", { a: "Seiter", b: "Roger" }], ["701", { a: "Regnault", b: "Vincent" }]];
    const one: Fields = [["010", { a: "9782010094279" }], ["101", { a: "fre" }], ["200", { a: "Autre histoire" }], ["700", { a: "Seiter", b: "Roger" }]];
    stubCatalogues({ bnf: bnfXml(both, one) });
    const match = await findCandidates({ title: "SEITER REGNAULT" });
    expect(match.candidates.map((c) => c.title)).toEqual(["Leave them alone"]);
    expect(match.confidence).toBe("likely");

    stubCatalogues({ bnf: bnfXml(TANANARIVE) });
    expect(await findCandidates({ title: "VALLEE EACERSALL" })).toMatchObject({ confidence: "likely", candidates: [{ title: "Tananarive" }] });
  });

  it("reads a word cut short by the OCR ('JER' for Jeremiah) as a prefix, in a query with the other words", async () => {
    const secte = album("9782800115948", "La secte", "6");
    stubByUrl((url) => (decodeURIComponent(url).includes("secte jer*") ? bnfXml(secte) : bnfXml()));
    const match = await findCandidates({ title: "ANN LA SECTE JER" });
    expect(match.candidates[0]).toMatchObject({ title: "La secte", series: "Jeremiah", volume: 6 });
    expect(match.confidence).toBe("likely");
  });

  it("searches a publisher misspelt by the OCR ('Glonat' for Glénat) with each other word", async () => {
    const flic: Fields = [["010", { a: "9782344073025" }], ["101", { a: "fre" }], ["200", { a: "Un flic sous l'Occupation" }], ["210", { c: "Glénat" }]];
    stubByUrl((url) => (decodeURIComponent(url).includes("glenat") ? bnfXml(flic) : bnfXml()));
    const match = await findCandidates({ title: "Glonat un flic sus'ocupation tone t" });
    expect(match.candidates[0]).toMatchObject({ title: "Un flic sous l'Occupation" });
    expect(match.confidence).toBe("likely");
  });

  it("splits words joined by a capital: 'FillesNues' is 'filles nues', and the publisher confirms", async () => {
    const filles: Fields = [["010", { a: "9782800115948" }], ["101", { a: "fre" }], ["200", { a: "Deux filles nues" }], ["210", { c: "Albin Michel" }], ["700", { a: "Luz" }]];
    stubCatalogues({ bnf: bnfXml(filles) });
    const match = await findCandidates({ title: "FillesNues Albin Michel Deux" });
    expect(match.candidates[0]).toMatchObject({ title: "Deux filles nues" });
    expect(match.confidence).toBe("sure");
  });

  it("asks at most six steps for a spine, its alternatives included, and the last chance ones after them", async () => {
    const fetchMock = stubCatalogues({});
    await findCandidates({ title: "Zorglub Pid Glonat Abcdefgh", alternatives: ["Zorglub Pid Glonat Xyzuvwrs", "Zorglub Qux Glonat Hijklmno"] });
    // The three titles share six steps: the whole text, the title and author, the pairs, and three spellings. Then each
    // title asks its last chance steps: the truncated words, and Open Library (not a BnF request).
    // The authority file is asked for the first and the last two words, and no more: two requests of its own.
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls.filter((url) => url.includes("idref.fr"))).toHaveLength(2);
    expect(urls.filter((url) => !url.includes("idref.fr"))).toHaveLength(6 + 3 + 3);
    expect(urls.filter((url) => url.includes("openlibrary.org"))).toHaveLength(3);
  });
});

/** Holds every catalogue request until the test answers it, in the order the test chooses. */
function holdCatalogues() {
  const asked: Array<{ url: string; answer: (body: string, docs?: unknown[]) => void }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (url: string, init: RequestInit) =>
        new Promise((resolve, reject) => {
          asked.push({
            url: decodeURIComponent(url),
            answer: (body, docs = []) => resolve({ ok: true, text: async () => body, json: async () => ({ docs }) }),
          });
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        })
    )
  );
  return asked;
}

/** Answers the requests still open with empty answers, until the search is over. */
async function answerUntilDone<T>(search: Promise<T>, asked: ReturnType<typeof holdCatalogues>): Promise<T> {
  let done = false;
  search.then(
    () => (done = true),
    () => (done = true)
  );
  while (!done) {
    await flush();
    for (const call of asked) call.answer(bnfXml());
  }
  return search;
}

describe("thorough steps: asked together, judged in the order of the steps", () => {
  const SPINE: DetectedSpine = { title: "Alpha Beta Gamma 1984" };
  const ALPHA = album("9782800115948", "Alpha beta gamma", "1", "Dupuis");
  const BETA = album("9782010094279", "Alpha beta gamma", "1", "Hachette");

  it("asks the next step once the answer before it does not settle the match: one request at a time", async () => {
    const asked = holdCatalogues();
    const search = createShelfSearcher().thorough(SPINE);
    await flush();
    expect(asked.map((call) => call.url)).toEqual([expect.stringContaining('(bib.anywhere all "alpha beta gamma 1984")')]);

    asked[0].answer(bnfXml());
    await flush();
    // The next step is asked alone: its answer decides whether the steps after it are asked at all.
    expect(asked).toHaveLength(2);
    expect(asked[1].url).toContain('(bib.anywhere all "alpha beta gamma")');
    await answerUntilDone(search, asked);
  });

  it("gives the same match whatever the order of the answers", async () => {
    const body = (url: string) => (url.includes('bib.anywhere all "alpha beta gamma"') ? bnfXml(ALPHA) : url.includes("bib.author all") ? bnfXml(BETA) : bnfXml());
    const results: ShelfMatch[] = [];
    for (const reversed of [false, true]) {
      const asked = holdCatalogues();
      const search = createShelfSearcher().thorough(SPINE);
      await flush();
      asked[0].answer(bnfXml());
      await flush();
      const later = reversed ? asked.slice(1).reverse() : asked.slice(1);
      for (const call of later) call.answer(body(call.url));
      results.push(await answerUntilDone(search, asked));
    }
    expect(results[0].candidates.length).toBeGreaterThan(0);
    expect(results[1]).toEqual(results[0]);
  });

  it("drops the requests of the steps it does not need, before they are sent", async () => {
    // Open Library's gate never opens: its request can only stay queued.
    const gates = { bnf: createGate(1), openLibrary: createGate(0), idref: createGate(1) };
    const asked = holdCatalogues();
    const spine: DetectedSpine = { title: "Strike 1984", volume: 13, series: "Jeremiah", author: "Hermann" };
    const search = createShelfSearcher(undefined, gates).thorough(spine);
    await flush();
    // The titled request answers nothing: the whole text is asked, and the others wait behind it for the one BnF slot.
    asked[0].answer(bnfXml());
    await flush();
    expect(asked).toHaveLength(2);
    asked[1].answer(bnfXml(STRIKE));

    const match = await search;
    expect(match.confidence).toBe("sure");
    // The requests still waiting behind the whole text are dropped, and never sent once the slot is free. The series
    // that the sure match names is asked for the other spines, as before: it is not one of these.
    await flush();
    expect(asked.map((call) => call.url).filter((url) => !url.includes('(bib.anywhere all "jeremiah")'))).toHaveLength(2);
  });

  it("counts and keeps an answer only when its step is needed when judged", async () => {
    const asked = holdCatalogues();
    const spine: DetectedSpine = { title: "Strike 1984", volume: 13, series: "Jeremiah", author: "Hermann" };
    const timer = createScanTimer();
    const search = createShelfSearcher(undefined, undefined, timer).thorough(spine);
    await flush();
    asked[0].answer(bnfXml());
    await flush();
    // Open Library is asked with the whole text, but the whole text settles the match before Open Library is judged.
    const openLibrary = asked.find((call) => call.url.includes("openlibrary.org"));
    asked.find((call) => call.url.includes("bib.anywhere all"))?.answer(bnfXml(STRIKE));
    const match = await search;
    expect(match).toMatchObject({ confidence: "sure", candidates: [{ isbn: "9782800115948" }] });
    expect(timer.spans()["step.openLibrary"]).toBeUndefined();

    openLibrary?.answer("", [{ title: "Strike", author_name: ["Hermann"], isbn: ["9791034755812"] }]);
    await flush();
    expect(match.candidates.map((candidate) => candidate.isbn)).toEqual(["9782800115948"]);
  });

  it("stops at the first step that settles the match: the later steps are not judged", async () => {
    const asked = holdCatalogues();
    const timer = createScanTimer();
    const search = createShelfSearcher(undefined, undefined, timer).thorough({ title: "Strike 1984", volume: 13, series: "Jeremiah", author: "Hermann" });
    await flush();
    asked[0].answer(bnfXml());
    await flush();
    const whole = asked.find((call) => call.url.includes("bib.anywhere all"));
    whole?.answer(bnfXml(STRIKE));
    await answerUntilDone(search, asked);
    expect(timer.spans()["step.whole"]).toMatchObject({ n: 1, hits: 1 });
    expect(timer.spans()["step.titleAuthor"]).toBeUndefined();
    expect(timer.spans()["step.pairs"]).toBeUndefined();
  });

  it("gives up everything at once when the scan is aborted during the steps, without an unhandled rejection", async () => {
    const asked = holdCatalogues();
    const controller = new AbortController();
    const search = createShelfSearcher(controller.signal).thorough(SPINE);
    await flush();
    asked[0].answer(bnfXml());
    await flush();
    expect(asked.length).toBeGreaterThan(1);
    controller.abort();
    await expect(search).rejects.toHaveProperty("name", "AbortError");
    await flush();
  });
});

describe("catalogue requests: timeouts, overload and the gate", () => {
  it("gives a request of 100 records or more 30 s, and an ordinary one 15 s", async () => {
    vi.useFakeTimers();
    const aborted: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (url: string, init: RequestInit) =>
          new Promise((_, reject) =>
            init.signal?.addEventListener("abort", () => {
              aborted.push(decodeURIComponent(url));
              reject(new DOMException("aborted", "AbortError"));
            })
          )
      )
    );
    const searcher = createShelfSearcher();
    // Three texts read the same two words: their series is asked once, with 200 records.
    searcher.learn(JEREMIAH_TEXTS);
    // Not awaited: the steps time out one after the other, under the fake clock.
    searcher.thorough({ title: "Alpha Beta" }).catch(() => undefined);
    const isSeries = (url: string) => url.includes("maximumRecords=200");

    await vi.advanceTimersByTimeAsync(14999);
    expect(aborted).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(aborted.length).toBeGreaterThan(0);
    expect(aborted.some(isSeries)).toBe(false);
    await vi.advanceTimersByTimeAsync(15000);
    expect(aborted.some(isSeries)).toBe(true);
  });

  it("a refusal to wait (429) is asked again by the BnF gate, a plain failure is not, and an abort is at once", async () => {
    const gates = { bnf: createGate(10, { limit: 4, recoverMs: 10000 }), openLibrary: createGate(2), idref: createGate(2) };
    // Retry-After 0: the back-off is over at once, so the test does not wait for it.
    const fetchStatus = (status: number) =>
      vi.fn(async (url: string) => ({ ok: status < 400, status, url, headers: { get: (name: string) => (name === "Retry-After" ? "0" : null) }, text: async () => "" }));

    const refused = fetchStatus(429);
    vi.stubGlobal("fetch", refused);
    await createShelfSearcher(undefined, gates).quick({ title: "Alpha Beta" }).catch(() => undefined);
    // The first request and its three retries: then the request counts as a failure.
    expect(refused.mock.calls.filter(([url]) => String(url).includes("catalogue.bnf.fr"))).toHaveLength(4);

    const missing = fetchStatus(404);
    vi.stubGlobal("fetch", missing);
    await createShelfSearcher(undefined, gates).quick({ title: "Gamma Delta" }).catch(() => undefined);
    expect(missing.mock.calls.filter(([url]) => String(url).includes("catalogue.bnf.fr"))).toHaveLength(1);

    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))))
    );
    const running = createShelfSearcher(controller.signal, gates).quick({ title: "Epsilon Zeta" }).catch(() => undefined);
    await flush();
    controller.abort();
    await running;
  });
});

describe("spineLabel", () => {
  it("shows the series before the title, and keeps a volume 0", () => {
    expect(spineLabel({ title: "Strike", series: "Jeremiah", volume: 13 })).toBe("Jeremiah 13 · Strike");
    expect(spineLabel({ title: "Strike", volume: 0 })).toBe("Strike 0");
    expect(spineLabel({ title: "Vagabond", series: "vagabond", volume: 3 })).toBe("Vagabond 3");
    expect(spineLabel({ title: "Vagabond" })).toBe("Vagabond");
  });
});

describe("looksLikeTitle", () => {
  it("tells words from OCR noise", () => {
    expect(looksLikeTitle("QUI EST RENARD BLEU")).toBe(true);
    expect(looksLikeTitle("ew a wean")).toBe(false);
  });
});

describe("the shared catalogue cache", () => {
  const answer = bnfXml(STRIKE);
  const spine = { title: "Jeremiah Strike", volume: 13 };

  it("uses a kept answer without asking the BnF", async () => {
    const fetchMock = stubCatalogues({ bnf: answer });
    kept.cachedPage.mockResolvedValue(answer);
    const match = await createShelfSearcher().quick(spine);
    expect(match.candidates[0]).toMatchObject({ title: "Strike", volume: 13 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(kept.keepPage).not.toHaveBeenCalled();
  });

  it("asks the BnF when nothing is kept, and has the answer kept for next time", async () => {
    const fetchMock = stubCatalogues({ bnf: answer });
    await createShelfSearcher().quick(spine);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(kept.keepPage).toHaveBeenCalledWith(expect.stringContaining("jeremiah"), 50);
  });

  it("does not have a failed answer kept", async () => {
    stubCatalogues({ bnf: new Error("down") });
    await expect(createShelfSearcher().quick(spine)).rejects.toThrow();
    expect(kept.keepPage).not.toHaveBeenCalled();
  });
});

/** Answers each BnF request by its query (decoded) and its first record; an Error makes the request fail. */
function stubByQuery(answer: (cql: string, start: number) => string | Error) {
  const fetchMock = vi.fn(async (url: string) => {
    const parsed = new URL(url);
    const reply = answer(parsed.searchParams.get("query") ?? "", Number(parsed.searchParams.get("startRecord") ?? 1));
    if (reply instanceof Error) throw reply;
    return { ok: true, text: async () => reply, json: async () => ({ docs: [] }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** A valid ISBN-13 for a 12-digit stem. */
const isbn13 = (stem: string) => {
  const sum = [...stem].reduce((total, digit, i) => total + Number(digit) * (i % 2 === 0 ? 1 : 3), 0);
  return stem + String((10 - (sum % 10)) % 10);
};

/** A French novel as the BnF answers it: its ISBN, title, author ("Anna Stuart"), publisher and year. */
const novel = (isbn: string, title: string, author: string, publisher: string, year: string): Fields => {
  const space = author.lastIndexOf(" ");
  return [
    ["010", { a: isbn }],
    ["101", { a: "fre" }],
    ["200", { a: title }],
    ["210", { c: publisher, d: `DL ${year}` }],
    ["700", { a: author.slice(space + 1), b: author.slice(0, space) }],
  ];
};

describe("c. a name on the spine: the books of that author, as a question", () => {
  const SAGE = novel(isbn13("978229041166"), "La sage-femme d'Auschwitz", "Anna Stuart", "J'ai lu", "2024");
  const BERLIN = novel(isbn13("978229041142"), "La sage-femme de Berlin", "Anna Stuart", "J'ai lu", "2025");
  const ROY = [
    ["010", { a: isbn13("978382284501") }],
    ["101", { a: "eng" }],
    ["200", { a: "Roy Stuart V" }],
    ["210", { c: "Taschen", d: "2008" }],
    ["700", { a: "Stuart", b: "Roy" }],
  ] as Fields;

  it("offers the novels of Anna Stuart for 'ANNA STUART', never the photo books of Roy Stuart", async () => {
    const fetchMock = stubByQuery((cql) => (cql === 'bib.author all "anna stuart"' ? bnfXml(SAGE, BERLIN) : cql.includes("bib.anywhere") ? bnfXml(ROY) : bnfXml()));
    const match = await findCandidates({ title: "ANNA STUART" });
    expect(fetchMock.mock.calls.some(([url]) => new URL(url).searchParams.get("query") === 'bib.author all "anna stuart"')).toBe(true);
    expect(match.confidence).toBe("unsure");
    expect(match.candidates.map((candidate) => candidate.title)).toEqual(["La sage-femme de Berlin", "La sage-femme d'Auschwitz"]);
    expect(match.candidates.every((candidate) => candidate.author === "Anna Stuart")).toBe(true);
  });

  it("asks for the author only when nothing convincing is found: a sure book is not replaced", async () => {
    const fetchMock = stubByQuery((cql) => (cql.includes('"jeremiah"') ? bnfXml(STRIKE) : bnfXml()));
    const match = await findCandidates({ title: "Strike", series: "Jeremiah", volume: 13, author: "Hermann" });
    expect(match.confidence).toBe("sure");
    expect(fetchMock.mock.calls.some(([url]) => new URL(url).searchParams.get("query")?.startsWith("bib.author all"))).toBe(false);
  });
});

describe("f. one misspelt word: the tolerant query finds the book", () => {
  const POCKET = novel(isbn13("978226633257"), "Labyrinthes", "Franck Thilliez", "Pocket", "2023");
  const LIBRA = novel(isbn13("978236111234"), "Labyrinthes", "Franck Thilliez", "Éditions Libra diffusio", "2023");

  it("builds one query with all the words but one, each one in turn", () => {
    const query = tolerantQuery(["labyrinthes", "frank", "thilliez"]);
    expect(query).toContain('(bib.anywhere all "labyrinthes thilliez")');
    expect(query).toContain('(bib.anywhere all "labyrinthes frank")');
    expect(query).toContain('(bib.anywhere all "thilliez frank")');
    expect(tolerantQuery(["labyrinthes"])).toBeUndefined();
  });

  it("finds 'labyrinthes frank thilliez' with the Pocket edition first, when the exact query finds nothing", async () => {
    const fetchMock = stubByQuery((cql) => (cql.includes('"labyrinthes thilliez"') ? bnfXml(LIBRA, POCKET) : bnfXml()));
    const match = await findCandidates({ title: "labyrinthes frank thilliez" });
    expect(match).toMatchObject({ confidence: "likely", candidates: [{ title: "Labyrinthes", author: "Franck Thilliez", publisher: "Pocket" }] });
    // The exact query, the spellings and the tolerant query: never more than the five extra requests of a spine.
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(20);
  });
});

describe("a spine that reads a name of a series, or one word: the title index, and the books of a name after the titles", () => {
  const LAW: Fields = [
    ["010", { a: isbn13("978273062222") }],
    ["101", { a: "fre" }],
    ["200", { a: "Droit des affaires" }],
    ["210", { c: "Ellipses", d: "DL 2011" }],
    ["700", { a: "Potter", b: "Harry" }],
  ];

  it("answers 'HARRY POTTER' with the novels of the series before the law books by a Harry Potter", async () => {
    // Only the collected edition of the series is found by the title: not enough to be sure, so the author is asked too.
    const collected: Fields = [
      ["010", { a: isbn13("978207051999") }],
      ["101", { a: "fre" }],
      ["200", { a: "Harry Potter", i: "intégrale" }],
      ["210", { c: "Gallimard", d: "DL 2005" }],
      ["461", { t: "Harry Potter" }],
      ["700", { a: "Rowling", b: "J. K." }],
    ];
    const fetchMock = stubByQuery((cql) => {
      if (cql === 'bib.author all "harry potter"') return bnfXml(LAW);
      if (cql.includes("harry potter")) return bnfXml(collected);
      return bnfXml();
    });
    const match = await findCandidates({ title: "HARRY POTTER" });
    expect(fetchMock.mock.calls.some(([url]) => new URL(url).searchParams.get("query") === 'bib.author all "harry potter"')).toBe(true);
    expect(match.candidates[0]).toMatchObject({ title: "intégrale", series: "Harry Potter" });
    expect(match.candidates.findIndex((candidate) => candidate.title === "Droit des affaires")).toBeGreaterThan(0);
    expect(match.confidence).toBe("unsure");
  });

  it("reads one word of letters as a title: the title index, two pages, so that the book of the second page is offered", async () => {
    const other = (stem: string, title: string, author: string): Fields => [
      ["010", { a: isbn13(stem) }],
      ["101", { a: "fre" }],
      ["200", { a: title }],
      ["210", { c: "Éd", d: "DL 2000" }],
      ["700", { a: author.split(" ")[1], b: author.split(" ")[0] }],
    ];
    const fetchMock = stubByQuery((cql, start) => {
      if (cql !== 'bib.title all "labyrinthes"') return bnfXml();
      if (start === 1) return bnfXml(other("978200000001", "Labyrinthes", "Jeff Saward"), other("978200000002", "Les labyrinthes", "Claude Lefèvre"), other("978200000003", "Labyrinthes", "Michel Tréguier"));
      if (start === 51) return bnfXml(LIBRA_THILLIEZ, POCKET_THILLIEZ);
      return bnfXml();
    });
    const match = await findCandidates({ title: "LABYRINTHES" });
    const asked = fetchMock.mock.calls.map(([url]) => new URL(url).searchParams.get("query"));
    expect(asked.filter((query) => query === 'bib.title all "labyrinthes"').length).toBe(2);
    expect(match.candidates.slice(0, 5).map((candidate) => candidate.author)).toContain("Franck Thilliez");
    // The Thilliez novel has two editions: among the books that score the same, the widespread one is first.
    expect(match.candidates[0]).toMatchObject({ author: "Franck Thilliez", title: "Labyrinthes" });
  });
});
const LIBRA_THILLIEZ: Fields = [
  ["010", { a: isbn13("978236111234") }],
  ["101", { a: "fre" }],
  ["200", { a: "Labyrinthes" }],
  ["210", { c: "Éditions Libra diffusio", d: "DL 2023" }],
  ["700", { a: "Thilliez", b: "Franck" }],
];
const POCKET_THILLIEZ: Fields = [
  ["010", { a: isbn13("978226633257") }],
  ["101", { a: "fre" }],
  ["200", { a: "Labyrinthes" }],
  ["210", { c: "Pocket", d: "DL 2023" }],
  ["700", { a: "Thilliez", b: "Franck" }],
];

/**
 * Answers the BnF by its query (`cql`, the first record of each page) and the authority file (IdRef, JSON) by its
 * query. An IdRef answer is the names it finds for the query.
 */
function stubScan(bnf: (cql: string) => string, idref: (query: string) => string[]) {
  const fetchMock = vi.fn(async (url: string) => {
    const parsed = new URL(url);
    if (parsed.host.includes("idref.fr")) {
      const body = JSON.stringify({ response: { docs: idref(parsed.searchParams.get("q") ?? "").map((name) => ({ affcourt_z: name })) } });
      return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
    }
    const reply = bnf(parsed.searchParams.get("query") ?? "");
    return { ok: true, status: 200, text: async () => reply, json: async () => ({ docs: [] }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const idrefCalls = (fetchMock: ReturnType<typeof stubScan>) => fetchMock.mock.calls.filter(([url]) => String(url).includes("idref.fr"));

describe("a misspelt name on the spine: the authority file gives the author, and his or her books are offered", () => {
  const TROIS = novel(isbn13("978225324883"), "Trois", "Valérie Perrin", "Le livre de poche", "2023");
  const OUBLIES = novel(isbn13("978222650700"), "Les oubliés du dimanche", "Valérie Perrin", "Albin Michel", "2025");
  const VALERIE = novel(isbn13("978240701195"), "Valérie", "Émile Gines", "Éditions Saint-Honoré", "2019");

  it("'VALERIE PERRN': the novels of Valérie Perrin are offered as a question, before the books titled 'Valérie'", async () => {
    const fetchMock = stubScan(
      (cql) => (cql === 'bib.author all "valerie perrin"' ? bnfXml(TROIS, OUBLIES) : cql.includes("valerie") ? bnfXml(VALERIE) : bnfXml()),
      (query) => (query.includes("valerie~") && query.includes("perrn~") ? ["Perrin, Valérie"] : [])
    );
    const match = await findCandidates({ title: "VALERIE PERRN" });
    expect(match.confidence).toBe("unsure");
    const authors = match.candidates.map((candidate) => candidate.author);
    expect(authors.slice(0, 2)).toEqual(["Valérie Perrin", "Valérie Perrin"]);
    expect(authors.indexOf("Émile Gines")).toBeGreaterThan(authors.lastIndexOf("Valérie Perrin"));
    expect(idrefCalls(fetchMock)).toHaveLength(1);
  });

  it("with other words left, they are asked with the corrected name: likely at most, never sure", async () => {
    const PUZZLE = novel(isbn13("978226633300"), "Puzzle", "Franck Thilliez", "Pocket", "2013");
    stubScan(
      (cql) => (cql.includes("franck") && cql.includes("puzzle") ? bnfXml(PUZZLE) : bnfXml()),
      (query) => (query.includes("frank~") ? ["Thilliez, Franck"] : [])
    );
    const match = await findCandidates({ title: "FRANK THILIEZ PUZZLE" });
    expect(match).toMatchObject({ confidence: "likely", candidates: [{ title: "Puzzle", author: "Franck Thilliez" }] });
  });

  it("asks the authority file once for a name, for the whole scan: a second spine with the same name finds it in the cache", async () => {
    const fetchMock = stubScan(
      () => bnfXml(),
      () => []
    );
    const searcher = createShelfSearcher();
    await searcher.thorough({ title: "VALERIE PERRN" });
    await searcher.thorough({ title: "VALERIE PERRN" });
    expect(idrefCalls(fetchMock)).toHaveLength(1);
  });

  it("does not hang on a silent authority file: each name waits 6 s, and after two late answers it is not asked again", async () => {
    vi.useFakeTimers();
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (!url.includes("idref.fr")) return Promise.resolve({ ok: true, status: 200, text: async () => bnfXml(), json: async () => ({ docs: [] }) });
        asked.push(url);
        return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      })
    );
    const searcher = createShelfSearcher();
    const names = ["VALERIE PERRN", "FRANCK THILIEZ", "SORT CRALANDON"];
    for (const [index, title] of names.entries()) {
      const search = searcher.thorough({ title });
      await vi.advanceTimersByTimeAsync(index < 2 ? 6100 : 100);
      await expect(search).resolves.toMatchObject({ confidence: "none" });
    }
    expect(asked).toHaveLength(2);
  });
});

describe("'plu belle ches de le bande dessinée': the truncated words find the book the cut words hide", () => {
  const PLANCHES = novel(isbn13("979102040310"), "Les 100 plus belles planches de la bande dessinée", "Vincent Bernière", "Beaux-arts éditions", "2016");
  const PLUS = novel(isbn13("978220311953"), "Plus belle la série", "Émilie Harel", "Casterman", "2017");

  it("finds the book first, and asks it as a question, not as the likely book", async () => {
    stubByQuery((cql) => {
      if (cql.includes('bell*') && cql.includes('plu*')) return bnfXml(PLANCHES);
      return cql.includes("plu") || cql.includes("belle") ? bnfXml(PLUS) : bnfXml();
    });
    const match = await findCandidates({ title: "plu belle ches de le bande dessinée" });
    expect(match.candidates[0]).toMatchObject({ title: "Les 100 plus belles planches de la bande dessinée" });
    expect(match.confidence).toBe("unsure");
  });
});

describe("only other books of the author", () => {
  it("do not end the search: the book Open Library knows still comes first", async () => {
    const other: Fields = [["010", { a: "978-2-08-201020-7" }], ["101", { a: "fre" }], ["200", { a: "Au pays du mésangeai" }], ["700", { a: "Hautala", b: "Hannu" }]];
    const fetchMock = stubCatalogues({
      bnf: bnfXml(other),
      openLibrary: [{ title: "Quand l'hiver s'empare de la taïga finlandaise", author_name: ["Hannu Hautala"], isbn: ["9789511112655"] }],
    });

    const match = await findCandidates({ title: "Hannu Hautala Quand l'hiver s'empare de la Taïga finlandaise" });

    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("openlibrary.org"))).toBe(true);
    expect(match.candidates[0].title).toBe("Quand l'hiver s'empare de la taïga finlandaise");
  });
});

describe("the last request also finds a title with one word misread, and an author glued in one word", () => {
  const VOYAGES = novel(isbn13("978201945451"), "Les 50 voyages à faire dans sa vie", "Philippe Gloaguen", "Hachette", "2019");
  const BELLE_MORT = novel(isbn13("979109047658"), "La belle mort", "Mathieu Bablet", "Ankama", "2017");

  it("'LES 50 VOVAGES À FAIRE DANS SA VIE': every word but one, in the titles, the short number included", async () => {
    stubScan((cql) => (cql.includes('(bib.title all "50 faire dans vie")') ? bnfXml(VOYAGES) : bnfXml()), () => []);
    const match = await findCandidates({ title: "LES 50 VOVAGES À FAIRE DANS SA VIE" });
    expect(match.candidates[0]?.title).toBe("Les 50 voyages à faire dans sa vie");
  });

  it("'LA RELLE MORT MATHIEUBABLET': the first name and the surname are cut apart", async () => {
    stubScan((cql) => (cql.includes('(bib.author all "mathieu bablet")') ? bnfXml(BELLE_MORT) : bnfXml()), () => []);
    const match = await findCandidates({ title: "LA RELLE MORT MATHIEUBABLET" });
    expect(match.candidates[0]?.title).toBe("La belle mort");
  });
});

describe("special editions", () => {
  const edition = (isbn: string, year: string, statement?: string): Fields => [
    ...novel(isbn, "Hoka hey !", "Neyef", "Rue de Sèvres", year),
    ...(statement ? [["205", { a: statement }] as Fields[number]] : []),
  ];
  const ORDINARY = edition(isbn13("978281020229"), "2022");

  it.each(["Éd. à tirage limité", "Éd. noir et blanc", "Éd. en gros caractères", "Édition collector"])("the ordinary edition comes before a newer one marked '%s'", async (statement) => {
    stubScan(() => bnfXml(edition(isbn13("978237650117"), "2024", statement), ORDINARY), () => []);
    const match = await findCandidates({ title: "HOKA HEY! NEYEF" });
    expect(match.candidates[0]).toMatchObject({ isbn: isbn13("978281020229") });
    expect(match.candidates[0].editions).toHaveLength(1);
  });

  it("a plain new edition is not special: the newest still comes first", async () => {
    stubScan(() => bnfXml(ORDINARY, edition(isbn13("978237650117"), "2024", "Nouvelle édition")), () => []);
    const match = await findCandidates({ title: "HOKA HEY! NEYEF" });
    expect(match.candidates[0].isbn).toBe(isbn13("978237650117"));
  });
});

describe("the switches of the sources in the shelf search", () => {
  afterEach(() => setSourceRows([]));

  const row = (id: string, enabled: boolean, patch: Partial<SourceRow> = {}): SourceRow => ({ id, name: id, enabled, definition: null, daily_limit: null, cache_days: 7, has_key: false, ...patch });

  it("asks neither the BnF nor Open Library when they are switched off, and never the added sources", async () => {
    setSourceRows([
      row("bnf", false),
      row("openlibrary", false),
      // The names of IdRef are asked for a two-word spine: it is off here, to keep the test on the catalogues.
      row("idref", false),
      row("mine", true, {
        name: "Mine",
        definition: {
          transport: "browser",
          format: "json",
          headers: {},
          operations: { search: { method: "GET", url: "https://added.test/s?q={query}", items: "", fields: { title: "title" } } },
        },
      }),
    ]);
    const fetchMock = stubByUrl(() => bnfXml(STRIKE));

    const match = await findCandidates({ title: "Strike", series: "Jeremiah", volume: 13 });

    const hosts = fetchMock.mock.calls.map(([url]) => new URL(url).hostname);
    expect(hosts.some((host) => host.includes("bnf.fr") || host.includes("openlibrary"))).toBe(false);
    expect(hosts).not.toContain("added.test");
    expect(match.candidates).toEqual([]);
  });

  it("a switched-off BnF is not even read from the shared cache", async () => {
    setSourceRows([row("bnf", false), row("openlibrary", false), row("idref", false)]);
    const fetchMock = stubByUrl(() => bnfXml(STRIKE));
    const searcher = createShelfSearcher();

    await searcher.thorough({ title: "Strike", series: "Jeremiah", volume: 13 });

    expect(kept.cachedPage).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("bnf.fr"))).toBe(false);
  });
});
