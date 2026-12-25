import { afterEach, describe, expect, it, vi } from "vitest";
import { CatalogueError, LONG_TIMEOUT_MS, TIMEOUT_MS, get, isOverload, openLibraryRecords, parseBnfPage, readOpenLibraryTitle } from "./shelfCatalogue";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A fetch that never answers, and fails with an AbortError when its signal is aborted, as the browser does. */
const hangingFetch = () =>
  vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))
  );

/** A fetch answering with the given status (and no body). */
const statusFetch = (status: number) => vi.fn(async () => ({ ok: status < 400, status, text: async () => "" }));

describe("get: the timeout of a request", () => {
  it("gives an ordinary request 15 s, and a request of 100 records or more 30 s", async () => {
    vi.useFakeTimers();
    expect([TIMEOUT_MS, LONG_TIMEOUT_MS]).toEqual([15000, 30000]);
    vi.stubGlobal("fetch", hangingFetch());
    let ordinary: unknown;
    let long: unknown;
    get("https://catalogue.example/ordinary").catch((error: unknown) => (ordinary = error));
    get("https://catalogue.example/long", undefined, LONG_TIMEOUT_MS).catch((error: unknown) => (long = error));

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1);
    expect([ordinary, long]).toEqual([undefined, undefined]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ordinary).toMatchObject({ timeout: true, overloaded: true });
    expect(long).toBeUndefined();
    await vi.advanceTimersByTimeAsync(LONG_TIMEOUT_MS - TIMEOUT_MS);
    expect(long).toMatchObject({ timeout: true, overloaded: true });
  });
});

describe("get: the errors of a request", () => {
  it("tells an overloaded catalogue (429, 5xx, timeout, no network) from a plain failure (other statuses)", async () => {
    for (const status of [429, 500, 503]) {
      vi.stubGlobal("fetch", statusFetch(status));
      const error = await get("https://catalogue.example/x").catch((e: unknown) => e);
      expect(error).toBeInstanceOf(CatalogueError);
      expect(error).toMatchObject({ status, overloaded: true });
      expect(isOverload(error)).toBe(true);
    }
    for (const status of [400, 404]) {
      vi.stubGlobal("fetch", statusFetch(status));
      const error = await get("https://catalogue.example/x").catch((e: unknown) => e);
      expect(error).toMatchObject({ status, overloaded: false, message: `HTTP ${status}` });
      expect(isOverload(error)).toBe(false);
    }
  });

  it("reads a network failure as an overload, with the message of the failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const error = await get("https://catalogue.example/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CatalogueError);
    expect(error).toMatchObject({ message: "Failed to fetch", status: undefined, timeout: false, overloaded: true });
  });

  it("throws an abort by the user as it is, and not as a catalogue failure", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", hangingFetch());
    const controller = new AbortController();
    const error = get("https://catalogue.example/x", controller.signal).catch((e: unknown) => e);
    controller.abort();
    const thrown = await error;
    expect(thrown).toHaveProperty("name", "AbortError");
    expect(thrown).not.toBeInstanceOf(CatalogueError);
    expect(isOverload(thrown)).toBe(false);
  });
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

/** One BnF record with the ISBN, the French language and the given fields. */
const book = (isbn: string, fields: Fields): Fields => [["010", { a: isbn }], ["101", { a: "fre" }], ...fields];
const ISBN = { blacksad: "9782800167145", espadon: "9782800115948", formules: "9782010094279", nine: "9782344073025" };

/** The volume, title and series the BnF record gives (the first record of the answer). */
const read = (fields: Fields) => parseBnfPage(bnfXml(fields)).records[0];

describe("parseBnfPage: the title in 200$i when the series is in 200$a", () => {
  it("reads 'Ame rouge' as the title of Blacksad 3", () => {
    const record = read(book(ISBN.blacksad, [["200", { a: "Blacksad", h: "3", i: "Ame rouge" }], ["461", { t: "Blacksad ." }], ["700", { a: "Canales", b: "Juan Díaz" }]]));
    expect(record).toMatchObject({ title: "Ame rouge", series: "Blacksad", volume: 3 });
  });

  it("reads the series of a book without 461 from 200$a when 200$h gives the number", () => {
    const record = read(book(ISBN.blacksad, [["200", { a: "Blacksad", h: "3", i: "Ame rouge" }]]));
    expect(record).toMatchObject({ title: "Ame rouge", series: "Blacksad", volume: 3 });
  });

  it("keeps 200$a as the title of an album whose series is another name, and leaves 200$i in the extra text", () => {
    const record = read(
      book(ISBN.espadon, [
        ["200", { a: "Le secret de l'espadon", h: "Tome 1", i: "La poursuite fantastique" }],
        ["461", { t: "Les aventures de Blake et Mortimer", v: "1" }],
      ])
    );
    expect(record).toMatchObject({ title: "Le secret de l'espadon", series: "Les aventures de Blake et Mortimer", volume: 1 });
    expect(record.extra).toContain("La poursuite fantastique");
  });
});

describe("parseBnfPage: the volume", () => {
  it("takes the number of the series (461$v) over the 'Tome 1' of the album title", () => {
    const record = read(book(ISBN.formules, [["200", { a: "Les 3 formules du professeur Satō", h: "Tome 1" }], ["461", { t: "Blake et Mortimer", v: "11" }]]));
    expect(record).toMatchObject({ title: "Les 3 formules du professeur Satō", series: "Blake et Mortimer", volume: 11 });
  });

  it("takes the number of 200$h when 200$a is the series, and 461$v when 200$h is missing", () => {
    expect(read(book(ISBN.blacksad, [["200", { a: "Blacksad", h: "[4]" }], ["461", { t: "Blacksad", v: "9" }]])).volume).toBe(4);
    expect(read(book(ISBN.blacksad, [["200", { a: "Blacksad" }], ["461", { t: "Blacksad", v: "9" }]])).volume).toBe(9);
  });

  it("reads a Roman numeral, a fraction and a 'Tome N' in 200$i", () => {
    expect(read(book(ISBN.nine, [["200", { a: "Zheng Shi", h: "Tome II" }]])).volume).toBe(2);
    expect(read(book(ISBN.nine, [["200", { a: "Zheng Shi", h: "2/2" }]])).volume).toBe(2);
    expect(read(book(ISBN.nine, [["200", { a: "Zheng Shi", i: "Tome 7" }]])).volume).toBe(7);
  });

  it("reads the number from the 461 field of the series, even when another 461 holds the series name", () => {
    const record = read(book(ISBN.blacksad, [["200", { a: "Blacksad" }], ["461", { t: "Blacksad" }], ["461", { t: "Blacksad", v: "5" }]]));
    expect(record).toMatchObject({ series: "Blacksad", volume: 5 });
  });

  it("gives no volume to a range or a set, and flags it as collected", () => {
    const cases: Fields[] = [
      book(ISBN.blacksad, [["200", { a: "Blacksad", h: "1-3" }]]),
      book(ISBN.blacksad, [["200", { a: "Blacksad", h: "[1-2]" }]]),
      book(ISBN.formules, [["200", { a: "Les 3 formules", h: "Tome 1" }], ["461", { t: "Blake et Mortimer", v: "11-12" }]]),
      book(ISBN.blacksad, [["200", { a: "Blacksad", i: "Tomes 4 à 6" }]]),
      book(ISBN.blacksad, [["200", { a: "Blacksad : l'intégrale" }]]),
      book(ISBN.blacksad, [["200", { a: "Blacksad", i: "Coffret" }]]),
    ];
    for (const fields of cases) {
      expect(read(fields)).toMatchObject({ volume: undefined, collected: true });
    }
  });

  it("does not take a fraction as a range", () => {
    expect(read(book(ISBN.blacksad, [["200", { a: "Blacksad", h: "2/2" }]]))).toMatchObject({ volume: 2 });
    expect(read(book(ISBN.blacksad, [["200", { a: "Blacksad", h: "2/2" }]])).collected).toBeUndefined();
  });
});

describe("readOpenLibraryTitle", () => {
  it("reads the short code 'T05' and the volume of the title", () => {
    expect(readOpenLibraryTitle("Le Grand Jeu T05")).toEqual({ title: "Le Grand Jeu", volume: 5 });
  });

  it("leaves the edition note out of the title", () => {
    expect(readOpenLibraryTitle("Vagabond, Tome 3 (French Edition)", "Vagabond")).toEqual({ title: "Vagabond", volume: 3 });
    expect(readOpenLibraryTitle("Tome 3 (French Edition)", "Vagabond")).toEqual({ title: "Vagabond", volume: 3 });
  });

  it("keeps a title without volume as it is", () => {
    expect(readOpenLibraryTitle("Our Island Stories")).toEqual({ title: "Our Island Stories" });
  });

  it("is used for the records of Open Library", () => {
    const [record] = openLibraryRecords(
      [{ title: "Le Grand Jeu", author_name: ["Pecau"], isbn: [ISBN.espadon], editions: { docs: [{ title: "Le Grand Jeu T05", isbn: [ISBN.espadon], language: ["fre"] }] } }],
      "grand jeu"
    );
    expect(record).toMatchObject({ title: "Le Grand Jeu", volume: 5 });
  });
});
