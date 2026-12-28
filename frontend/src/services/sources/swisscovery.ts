import { normalizeIsbn } from "../isbn";
import type { CatalogueRecord } from "../shelfMatchTypes";
import { CatalogueError, get, isFrenchIsbn } from "../shelfCatalogue";
import { keywords } from "../shelfText";
import { builtinName } from "./registry";
import { personName, withParams } from "./shared";
import type { TextSource } from "./types";

/** swisscovery, the catalogue of the Swiss university libraries (SRU, MARC 21): one request per search, 20 records at most. */

const SRU = "https://swisscovery.slsp.ch/view/sru/41SLSP_NETWORK";
const MAX_RECORDS = 20;
/** A volume number as a series statement writes it: "3", "t. 3", "[3]", "12, Ed. 1985", "Band 5". Not "S163" or "B-2". */
const VOLUME = /^(?:(?:t\.|tome|vol(?:ume)?\.?|band|bd\.?)\s*)?\[?(\d{1,3})\]?(?=$|[\s,(.;])/i;
/** Several volumes in one record: "6-7", "1-3". */
const SEVERAL = /\d\s*[-–]\s*\d/;
/** An intégrale, a box set or a collected edition: several volumes, never one of them. */
const COLLECTED = /int[ée]grale|coffret|fourreau|[œoe]+uvres compl[èe]tes|omnibus/i;

/**
 * The search for words: one clause per word, joined with "and". A quoted phrase finds nothing, and "alma.creator"
 * misses the words of the title.
 */
export function swisscoveryUrl(words: string[]): string {
  const query = words.map((word) => `alma.all_for_ui=${word}`).join(" and ");
  return withParams(SRU, {
    version: "1.2",
    operation: "searchRetrieve",
    recordSchema: "marcxml",
    maximumRecords: String(MAX_RECORDS),
    query,
  });
}

/** MARC text as a catalogue shows it: the sorting marks "<<Un>> tesson" lose their marks, not their word. */
const cleanText = (text: string) =>
  text
    .replace(/<<(.*?)>>/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s:;/,.]+$/, "");

/** The volume of a series statement ("3" in "Blacksad / 3"), if it names one volume. */
const volumeOf = (value: string | undefined) => {
  const match = (value ?? "").trim().match(VOLUME);
  return match ? Number(match[1]) : undefined;
};

/** A record without ISBN is left out: e-books and articles without one, the archives and scores. */
const isBookRecord = (leader: string) => leader.charAt(6) === "a" && !["a", "b"].includes(leader.charAt(7));

/** Maps an SRU answer (MARC 21 records) to catalogue records; the ones without a valid ISBN or title are left out. */
export function parseSruPage(xml: string): CatalogueRecord[] {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) throw new CatalogueError("swisscovery answered something else than SRU", 200);
  const diagnostic = doc.getElementsByTagNameNS("*", "diagnostics")[0];
  if (diagnostic) {
    const message = diagnostic.getElementsByTagNameNS("*", "message")[0]?.textContent ?? "query refused";
    throw new CatalogueError(`swisscovery refused the search: ${message}`, 400);
  }

  const isField = (node: Element) => node.localName === "datafield";
  const nodes = Array.from(doc.getElementsByTagNameNS("*", "record")).filter((node) => Array.from(node.children).some(isField));

  const records = nodes.flatMap((node): CatalogueRecord[] => {
    const children = Array.from(node.children);
    const fields = (tag: string) => children.filter((child) => isField(child) && child.getAttribute("tag") === tag);
    const sub = (field: Element, code: string) =>
      Array.from(field.children)
        .find((child) => child.getAttribute("code") === code)
        ?.textContent ?? "";
    const values = (tag: string, code: string) => fields(tag).map((field) => sub(field, code)).filter(Boolean);
    const leader = children.find((child) => child.localName === "leader")?.textContent ?? "";
    if (leader && !isBookRecord(leader)) return [];

    const isbns = values("020", "a")
      .map((value) => normalizeIsbn(value.split(/[(:;]/)[0]))
      .filter((isbn): isbn is string => Boolean(isbn));
    const isbn = isbns.find(isFrenchIsbn) ?? isbns[0];
    const main = cleanText(values("245", "a")[0] ?? "");
    if (!isbn || !main) return [];

    const statement = fields("245")[0];
    const subtitle = cleanText(sub(statement, "b"));
    const partTitle = cleanText(sub(statement, "p"));
    const partNumber = sub(statement, "n");
    // The series statement (490) gives the series and its number; a record without one has no series.
    const seriesStatement = fields("490")[0];
    const seriesName = seriesStatement ? cleanText(sub(seriesStatement, "a").split(/\s+\/\s+/)[0]) : "";
    const numbering = seriesStatement ? sub(seriesStatement, "v") : "";
    const collected = SEVERAL.test(`${numbering} ${partNumber}`) || COLLECTED.test(`${main} ${subtitle}`);

    // "<<Le>> secret de l'Espadon", part 1 "La poursuite fantastique": the series is 245$a, the title 245$p.
    // Otherwise the title is 245$a, and the series and number are the series statement's (490).
    const parted = partTitle !== "";
    const series = parted ? main : seriesName || undefined;
    const volume = collected ? undefined : volumeOf(parted ? partNumber : numbering);

    const authors = [...new Set([...values("100", "a"), ...values("700", "a")].map(personName).filter(Boolean))];
    const language = children.find((child) => child.localName === "controlfield" && child.getAttribute("tag") === "008")?.textContent?.slice(35, 38);
    // The imprint: 264 (publication) or the older 260.
    const imprint = fields("264").find((field) => field.getAttribute("ind2") === "1") ?? fields("260")[0];
    const year = Number((imprint ? sub(imprint, "c") : "").match(/\b(1[5-9]\d\d|20\d\d)\b/)?.[0]) || undefined;
    const publisher = cleanText(imprint ? sub(imprint, "b") : "") || undefined;

    return [
      {
        isbn,
        title: parted ? partTitle : main,
        series,
        volume,
        collected: collected || undefined,
        author: authors.join(", ") || undefined,
        authors: authors.length > 0 ? authors : undefined,
        publisher,
        year,
        french: language === "fre" || isFrenchIsbn(isbn),
        extra: [subtitle, cleanText(sub(statement, "c"))].filter(Boolean).join(" ") || undefined,
        needsCheck: authors.length === 0 ? true : undefined,
      },
    ];
  });

  // The same ISBN can come with two records of the catalogue: the first one is kept.
  const byIsbn = new Map<string, CatalogueRecord>();
  for (const record of records) if (!byIsbn.has(record.isbn)) byIsbn.set(record.isbn, record);
  return [...byIsbn.values()];
}

async function searchWords(words: string[], signal?: AbortSignal): Promise<CatalogueRecord[]> {
  const response = await get(swisscoveryUrl(words), signal);
  return parseSruPage(await response.text());
}

/** One search by ISBN (the lookup of a book): `alma.isbn` is the catalogue's own ISBN index. */
export function swisscoveryIsbnUrl(isbn: string): string {
  return withParams(SRU, {
    version: "1.2",
    operation: "searchRetrieve",
    recordSchema: "marcxml",
    maximumRecords: "5",
    query: `alma.isbn=${isbn}`,
  });
}

/**
 * The record that carries this very ISBN, or null. Wrong-book protection: a record of the answer that carries another
 * ISBN is not used, even when the catalogue found it for the words of the query.
 */
export async function swisscoveryRecordOfIsbn(isbn: string, signal?: AbortSignal): Promise<CatalogueRecord | null> {
  const response = await get(swisscoveryIsbnUrl(isbn), signal);
  return parseSruPage(await response.text()).find((record) => record.isbn === isbn) ?? null;
}

export const swisscovery: TextSource = {
  name: builtinName("swisscovery"),
  async search(text, signal) {
    const words = keywords(text);
    if (words.length === 0) return [];
    const records = await searchWords(words, signal);
    // Every word must be found: a long text (a title with its author) can find nothing, the first half of the words then.
    if (records.length === 0 && words.length >= 3) return searchWords(words.slice(0, Math.ceil(words.length / 2)), signal);
    return records;
  },
};
