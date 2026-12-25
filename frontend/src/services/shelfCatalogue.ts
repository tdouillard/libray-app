import { extractVolume, stripVolume } from "./bookLookup";
import { normalizeIsbn } from "./isbn";
import type { CatalogueRecord } from "./shelfMatchTypes";
import { coverage, keywords, tokensOf } from "./shelfText";

/** The catalogues the shelf search asks: how a request is made and how an answer becomes records. */

/** The BnF usually answers in 1 to 5 seconds, but now and then takes far longer. */
export const TIMEOUT_MS = 30000;

export const abortError = () => new DOMException("The search was aborted.", "AbortError");

export async function get(url: string, signal?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, TIMEOUT_MS);
  signal?.addEventListener("abort", abort);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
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

export function parseBnfPage(xml: string): BnfPage {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const isField = (node: Element) => node.localName === "datafield";
  const nodes = Array.from(doc.getElementsByTagNameNS("*", "record")).filter((node) => Array.from(node.children).some(isField));
  const totalText = doc.getElementsByTagNameNS("*", "numberOfRecords")[0]?.textContent;

  const records = nodes.flatMap((node) => {
    const fields = Array.from(node.children).filter(isField);
    const all = (tag: string, codes: string) =>
      fields
        .filter((field) => field.getAttribute("tag") === tag)
        .flatMap((field) => Array.from(field.children).filter((sub) => codes.includes(sub.getAttribute("code") ?? "")))
        .map((sub) => (sub.textContent ?? "").normalize("NFC").replace(/[\u0088\u0089\u0098\u009C]/g, "").trim())
        .filter(Boolean);
    const clean = (text: string | undefined) => text?.replace(/^["\s]+|["\s.]+$/g, "") || undefined;

    const isbn = all("010", "a").map(normalizeIsbn).find(Boolean);
    const title = clean(all("200", "a")[0]);
    if (!isbn || !title) return [];
    const volume = (all("200", "h")[0] ?? all("461", "v")[0])?.match(/\d+/)?.[0];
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
        title,
        series: clean(all("461", "t")[0]),
        volume: volume ? Number(volume) : undefined,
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
export function openLibraryRecords(docs: OpenLibraryDoc[], query: string): CatalogueRecord[] {
  return docs.flatMap((doc) => {
    const known = isbnsOf(doc);
    const editions = (doc.editions?.docs ?? []).filter((edition) => isbnsOf(edition).length > 0);
    const sources = editions.length > 0 ? editions : known.length === 1 ? [doc] : [];
    return sources.flatMap((edition) => {
      const isbn = isbnsOf(edition)[0];
      const fullTitle = edition.title ?? doc.title;
      if (!fullTitle) return [];
      const volume = extractVolume(fullTitle);
      return [
        {
          isbn,
          title: (volume && stripVolume(fullTitle)) || fullTitle,
          volume: volume ? Number(volume) : undefined,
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
