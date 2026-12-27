import { extractVolume, stripVolume } from "./bookLookup";
import { normalizeIsbn } from "./isbn";
import type { CatalogueRecord } from "./shelfMatchTypes";
import { coverage, keywords, tokensOf } from "./shelfText";

/** The catalogues the shelf search asks: how a request is made and how an answer becomes records. */

/** The BnF usually answers in 1 to 5 seconds: a request for 20 records or fewer gives up after this long. */
export const TIMEOUT_MS = 15000;
/** Requests of 100 records or more really take about 20 seconds. */
export const LONG_TIMEOUT_MS = 30000;

export const abortError = () => new DOMException("The search was aborted.", "AbortError");

/** The BnF SRU request of a CQL query: `limit` records from the record `start`, in UNIMARC. */
export const bnfUrl = (cql: string, limit: number, start = 1) =>
  `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=${encodeURIComponent(cql)}` +
  `&recordSchema=unimarcxchange&maximumRecords=${limit}` +
  (start > 1 ? `&startRecord=${start}` : "");

/**
 * A catalogue request that failed. It is overloaded when the catalogue asks to slow down (429), fails (5xx), is too
 * slow (timeout) or does not answer at all (no status). Any other status is a plain failure of the request.
 */
export class CatalogueError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly timeout = false
  ) {
    super(message);
    this.name = "CatalogueError";
  }

  get overloaded(): boolean {
    return this.timeout || this.status === undefined || this.status === 429 || this.status >= 500;
  }
}

export const isOverload = (error: unknown) => error instanceof CatalogueError && error.overloaded;

/**
 * Fetches a catalogue URL, giving up after `timeoutMs`. An abort by the user is thrown as it is (an AbortError),
 * a timeout or a network failure as a CatalogueError.
 */
export async function get(url: string, signal?: AbortSignal, timeoutMs = TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  signal?.addEventListener("abort", abort);
  try {
    let response: Response;
    try {
      response = await fetch(url, { signal: controller.signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (timedOut) throw new CatalogueError(`timeout after ${timeoutMs} ms`, undefined, true);
      throw new CatalogueError(error instanceof Error ? error.message : "network error");
    }
    if (!response.ok) throw new CatalogueError(`HTTP ${response.status}`, response.status);
    return response;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export const isFrenchIsbn = (isbn: string) => /^(9782|97910)/.test(isbn);

/** One BnF answer: its records, how many records it holds, and how many the catalogue has for the query. */
export interface BnfPage {
  records: CatalogueRecord[];
  /** Records in the answer, with or without a usable ISBN. */
  fetched: number;
  total?: number;
}

/** Maps a BnF UNIMARC answer to records; the ones without a valid ISBN are left out. */
export function parseBnfRecords(xml: string): CatalogueRecord[] {
  return parseBnfPage(xml).records;
}

/** A volume label as the BnF writes it: "Tome 1", "[4]", "2/2", "Tomes 1 à 3", "Tome II". */
const VOLUME_LABEL = /^(?:(?:tomes?|t\.?|vols?\.?|volumes?)\s*)?\[?\d+(?:\s*(?:-|–|à|\/)\s*\d+)?\]?$|^(?:tomes?|vols?\.?|volumes?|t\.)\s*[ivxlc]+$/i;
/** Several volumes in one book: "1-3", "[1-2]", "11-12", "Tomes 1 à 3". */
const SEVERAL = /\d\s*(?:-|–|à)\s*\d/;
/** An intégrale, a box set or a collected edition: several volumes, never one of them. */
const COLLECTED = /int[ée]grale|coffret|fourreau|[œoe]+uvres compl[èe]tes/i;

const ROMAN = new Map([["I", 1], ["V", 5], ["X", 10], ["L", 50], ["C", 100]]);
function romanNumber(text: string): number {
  const values = text.toUpperCase().split("").map((letter) => ROMAN.get(letter) ?? 0);
  return values.reduce((total, value, i) => (value < (values[i + 1] ?? 0) ? total - value : total + value), 0);
}

/** What a volume label says: its number, or that it names several volumes ("1-3" is no volume). */
function readVolume(text: string | undefined): { volume?: number; collected: boolean } {
  const value = (text ?? "").trim();
  if (SEVERAL.test(value)) return { collected: true };
  const digits = value.match(/\d+/)?.[0];
  if (digits) return { volume: Number(digits), collected: false };
  const roman = value.match(/^(?:tomes?|vols?\.?|volumes?|t\.)?\s*([ivxlc]+)$/i);
  return { volume: roman ? romanNumber(roman[1]) : undefined, collected: false };
}

/** Same name after normalising: "Blacksad" and "Blacksad ." are the same series. */
const sameName = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && tokensOf(a).join(" ") === tokensOf(b).join(" ");

export function parseBnfPage(xml: string): BnfPage {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const isField = (node: Element) => node.localName === "datafield";
  const nodes = Array.from(doc.getElementsByTagNameNS("*", "record")).filter((node) => Array.from(node.children).some(isField));
  const totalText = doc.getElementsByTagNameNS("*", "numberOfRecords")[0]?.textContent;
  const cleanText = (value: string) => value.normalize("NFC").replace(/[\u0088\u0089\u0098\u009C]/g, "").trim();

  const records = nodes.flatMap((node) => {
    const fields = Array.from(node.children).filter(isField);
    const all = (tag: string, codes: string) =>
      fields
        .filter((field) => field.getAttribute("tag") === tag)
        .flatMap((field) => Array.from(field.children).filter((sub) => codes.includes(sub.getAttribute("code") ?? "")))
        .map((sub) => cleanText(sub.textContent ?? ""))
        .filter(Boolean);
    /** One subfield of one field: the 461 pairs its series with its number, field by field. */
    const of = (field: Element, code: string) =>
      cleanText(
        Array.from(field.children)
          .filter((sub) => sub.getAttribute("code") === code)
          .map((sub) => sub.textContent ?? "")
          .join(" ")
      );
    const clean = (text: string | undefined) => text?.replace(/^["\s]+|["\s.]+$/g, "") || undefined;

    const isbn = all("010", "a").map(normalizeIsbn).find(Boolean);
    const printed = clean(all("200", "a")[0]);
    if (!isbn || !printed) return [];

    // The series is the first 461 that names one; its number is in the same field, or in another 461 of that series.
    const series461 = fields.filter((field) => field.getAttribute("tag") === "461" && of(field, "t"));
    const series = series461[0] ? clean(of(series461[0], "t")) : undefined;
    const numberField = series461.find((field) => of(field, "v") && sameName(clean(of(field, "t")), series));
    const number = numberField ? of(numberField, "v") : undefined;

    const subtitle = clean(all("200", "i")[0]);
    const h200 = all("200", "h")[0];
    // "Blacksad", "3", "Ame rouge" in a series "Blacksad": the title is 200$i, the series is 200$a.
    const ownTitle = subtitle !== undefined && !VOLUME_LABEL.test(subtitle) && (series ? sameName(printed, series) : Boolean(h200));
    const printedIsSeries = ownTitle || sameName(printed, series);

    // The number of an album title in a series is the one of the series (461$v), not the "Tome 1" of the album.
    const readings = printedIsSeries ? [h200, number] : [number, h200];
    const label = subtitle !== undefined && VOLUME_LABEL.test(subtitle) ? subtitle : undefined;
    const found = [...readings, label].map(readVolume).find((reading) => reading.volume !== undefined || reading.collected);
    const collected = Boolean(found?.collected) || COLLECTED.test(`${printed} ${all("200", "ei").join(" ")}`);
    const volume = collected ? undefined : found?.volume;

    const surname = all("700", "a")[0];
    // Every creator: 700 is the author, 701 and 702 the co-authors ("Vincent Regnault" beside "Roger Seiter").
    const people = ["700", "701", "702"]
      .flatMap((tag) =>
        fields
          .filter((field) => field.getAttribute("tag") === tag)
          .map((field) => {
            const part = (code: string) => (Array.from(field.children).find((sub) => sub.getAttribute("code") === code)?.textContent ?? "").normalize("NFC").trim();
            return [part("b"), part("a")].filter(Boolean).join(" ");
          })
      )
      .filter(Boolean);
    return [
      {
        isbn,
        title: (ownTitle ? subtitle : undefined) ?? printed,
        series: ownTitle ? printed : series,
        volume,
        collected: collected || undefined,
        author: surname ? [all("700", "b")[0], surname].filter(Boolean).join(" ") : undefined,
        authors: people.length > 0 ? people : undefined,
        publisher: all("214", "c")[0] ?? all("210", "c")[0],
        year: Number([...all("214", "d"), ...all("210", "d")].join(" ").match(/\b(1[5-9]|20)\d{2}\b/)?.[0]) || undefined,
        french: all("101", "a").includes("fre") || isFrenchIsbn(isbn),
        extra: [...all("200", "efhi"), ...all("225", "a"), ...all("701", "ab"), ...all("702", "ab")].join(" "),
      },
    ];
  });

  return {
    records,
    fetched: doc.getElementsByTagNameNS("*", "recordData").length,
    total: totalText ? Number(totalText) : undefined,
  };
}

export const openLibraryUrl = (query: string) => {
  // Without the `key` fields, Open Library answers with empty editions.
  const fields = "key,title,author_name,isbn,publisher,language,editions,editions.key,editions.title,editions.isbn,editions.publisher,editions.language";
  return `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&fields=${fields}&lang=fr&limit=10`;
};

export interface OpenLibraryEdition {
  title?: string;
  isbn?: string[];
  publisher?: string[];
  language?: string[];
}
export interface OpenLibraryDoc extends OpenLibraryEdition {
  author_name?: string[];
  editions?: { docs?: OpenLibraryEdition[] };
}

export const isbnsOf = (doc: OpenLibraryEdition) => [...new Set((doc.isbn ?? []).map(normalizeIsbn).filter((v): v is string => Boolean(v)))];

/**
 * A work lists the ISBNs of all its editions and translations, in no useful order. So the edition that Open
 * Library picked is used, and a work's own list only when it holds a single book.
 */
/**
 * The title and volume of an edition: "Le Grand Jeu T05", "Tome 3 (French Edition)", "Vagabond Vol. 3". bookLookup
 * reads "Tome 3" and a number at the end; the short code "T05" and the edition note are read here.
 * A title that is only its volume ("Tome 3") takes the title of the work instead.
 */
export function readOpenLibraryTitle(full: string, workTitle?: string): { title: string; volume?: number } {
  const text = full.replace(/\s*\([^)]*\bedition\b[^)]*\)\s*$/i, "").trim();
  const shortCode = text.match(/^(.*\S)[\s,:\-–]+T(\d{1,3})$/);
  if (shortCode) return { title: shortCode[1], volume: Number(shortCode[2]) };
  const volume = extractVolume(text);
  if (!volume) return { title: text };
  return { title: stripVolume(text) || workTitle || text, volume: Number(volume) };
}

export function openLibraryRecords(docs: OpenLibraryDoc[], query: string): CatalogueRecord[] {
  return docs.flatMap((doc) => {
    const known = isbnsOf(doc);
    const editions = (doc.editions?.docs ?? []).filter((edition) => isbnsOf(edition).length > 0);
    const sources = editions.length > 0 ? editions : known.length === 1 ? [doc] : [];
    return sources.flatMap((edition) => {
      const isbn = isbnsOf(edition)[0];
      const fullTitle = edition.title ?? doc.title;
      if (!fullTitle) return [];
      const { title, volume } = readOpenLibraryTitle(fullTitle, doc.title);
      return [
        {
          isbn,
          title,
          volume,
          author: doc.author_name?.join(", "),
          authors: doc.author_name,
          publisher: edition.publisher?.[0],
          french: (edition.language ?? []).includes("fre") || isFrenchIsbn(isbn),
          // Open Library also lists print-on-demand books named after a known title: the author must be on the spine.
          needsCheck: known.length > 1 || coverage(keywords(doc.author_name?.join(" ")), tokensOf(query)) < 0.5,
        },
      ];
    });
  });
}
