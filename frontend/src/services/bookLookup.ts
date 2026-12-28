import type { Book, BookKind } from "../types";
import { epagineCoverUrl, openLibraryCoverUrl, probeCover } from "./covers";
import { CatalogueError, retryAfterMs, waitOf } from "./catalogueError";
import { LOOKUP_PRIORITY, sharedCatalogueGates } from "./catalogueGate";
import { isbn13To10, normalizeIsbn } from "./isbn";
import { parseBookstorePage } from "./bookstore";
import { hub, rest } from "./hub";
import type { CatalogueRecord } from "./shelfMatchTypes";
import { askSource, toLookupResult } from "./sources/custom";
import { swisscoveryRecordOfIsbn } from "./sources/swisscovery";
import { inventaireRecordOfIsbn } from "./sources/inventaire";
import { builtinName, customSources, isEnabled, sourcesReady, type BuiltinId } from "./sources/registry";
import type { CustomSource } from "./sources/types";

const BOOKSTORE = builtinName("leslibraires");
const ANILIST = builtinName("anilist");

/**
 * Looks a book up from its ISBN using open, CORS-enabled catalogues in parallel and
 * merges the answers:
 *  - Open Library      : open data, good for international titles
 *  - BnF (SRU, DC)     : French national library, authoritative for French BD / manga
 *  - Sudoc (ABES)      : French union catalogue of universities and research libraries (UNIMARC)
 *
 * Every provider is optional: a failing / rate-limited / empty provider never breaks the lookup.
 */

export interface LookupResult {
  title?: string;
  author?: string;
  /** Story author (BD / Manga), only known when the catalogue gives creator roles (BnF). */
  writer?: string;
  /** Illustrator (BD / Manga), same condition as `writer`. */
  artist?: string;
  volume?: string;
  /** Title in the original language (romanised for manga). */
  originalTitle?: string;
  /** Imprint / series line of the editor ("Big Kana"). */
  editorCollection?: string;
  description?: string;
  year?: number;
  cover?: string;
  tags?: string[];
  publisher?: string;
  sources?: string[];
}

/** Joins names, dropping blanks and duplicates ("A, A, B" -> "A, B"). */
export function joinNames(...lists: Array<string | undefined>): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const name of lists.flatMap((list) => (list ?? "").split(/,\s*/))) {
    const clean = name.trim();
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      names.push(clean);
    }
  }
  return names.join(", ");
}

/** "井上雄彦 (Takehiko Inoue)" -> "Takehiko Inoue" (native script followed by the romanised name). */
export function cleanPersonName(name: string): string {
  const match = name.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  // \u0000 is the start of the Latin range here, not a stray control character.
  // eslint-disable-next-line no-control-regex
  const nonLatin = /[^\u0000-ɏ]/;
  if (match && nonLatin.test(match[1]) && !nonLatin.test(match[2])) return match[2].trim();
  return name.trim();
}

/**
 * For BD / Manga the volume has its own field, so "Vagabond VIZBIG Edition, Vol. 7" keeps only the title
 * ("Vagabond VIZBIG Edition"); a trailing "(French Edition)" store label goes too. Books are left alone
 * ("Fahrenheit 451" is not volume 451).
 */
export function cleanVolumeTitle(title: string): string {
  const cleaned = title
    .replace(/[\s,:\-–]*\b(?:tome|vol(?:ume)?\.?|band|#)\s*\d+(?:[.,]\d+)?/i, "")
    .replace(/\s*\([^)]*\b[ée]dition\)\s*$/i, "")
    .replace(/[\s,:\-–]+$/, "")
    .trim();
  return cleaned || title;
}

const EDITION_WORDING =
  /[\s,:\-–]*\(?\b(viz\s*big(?:\s+edition)?|(?:deluxe|perfect|collector'?s?|ultimate|omnibus|special|limited|anniversary|definitive|master|library|complete)\s+edition)\b\)?/i;

/**
 * Splits the edition wording off a title: "Vagabond VIZBIG Edition" -> { title: "Vagabond", edition: "VIZBIG Edition" }.
 * The edition belongs in the editor collection, not in the title.
 */
export function extractEdition(title: string): { title: string; edition?: string } {
  const match = title.match(EDITION_WORDING);
  if (!match) return { title };
  const rest = title.replace(EDITION_WORDING, "").replace(/[\s,:\-–]+$/, "").trim();
  if (!rest) return { title };
  const edition = /viz\s*big/i.test(match[1])
    ? "VIZBIG Edition"
    : match[1].replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
  return { title: rest, edition };
}

/** "Monster - Tome 6 (Big Kana)" -> "6"; "Berserk, Vol. 3" -> "3"; "Naruto 12" -> "12". */
export function extractVolume(title: string | undefined): string | undefined {
  if (!title) return undefined;
  const explicit = title.match(/\b(?:tome|vol(?:ume)?\.?|band|n°|no\.?|#)\s*(\d+(?:[.,]\d+)?)/i);
  if (explicit) return explicit[1].replace(",", ".");
  const trailing = title.match(/[\s,:\-–]+(\d{1,3})\s*$/);
  return trailing ? trailing[1] : undefined;
}

/** `url` points at the record that was found, so the UI can link to it. */
type ProviderResult = (Omit<LookupResult, "sources"> & { url?: string }) | null;
type Provider = { name: string; run: (isbn: string, signal: AbortSignal) => Promise<ProviderResult> };
/** A built-in source: its id says whether the settings switch it on. */
type BuiltinProvider = Provider & { id: BuiltinId };
interface ProviderAnswer {
  name: string;
  value: ProviderResult;
  status: ProviderStatus;
}

const PROVIDER_TIMEOUT_MS = 8000;
const COVER_TIMEOUT_MS = 4000;

function parseYear(value: unknown): number | undefined {
  if (typeof value !== "string" && typeof value !== "number") {
    return undefined;
  }
  const match = String(value).match(/\b(1[5-9]\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : undefined;
}

function toHttps(url: string | undefined): string | undefined {
  return url ? url.replace(/^http:\/\//i, "https://") : undefined;
}

async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T | null> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

/* ------------------------------------------------------------------ Open Library */

interface OpenLibraryBook {
  title?: string;
  subtitle?: string;
  authors?: Array<{ name?: string }>;
  publishers?: Array<{ name?: string }>;
  publish_date?: string;
  cover?: { large?: string; medium?: string };
  subjects?: Array<{ name?: string }>;
  url?: string;
}

const openLibraryProvider: BuiltinProvider = {
  id: "openlibrary",
  name: builtinName("openlibrary"),
  async run(isbn, signal) {
    const data = await fetchJson<Record<string, OpenLibraryBook>>(
      `https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`,
      signal
    );
    const book = data?.[`ISBN:${isbn}`];
    if (!book?.title) {
      return null;
    }

    return {
      title: book.subtitle ? `${book.title} - ${book.subtitle}` : book.title,
      author: joinNames(...(book.authors?.map((author) => cleanPersonName(author.name ?? "")) ?? [])) || undefined,
      year: parseYear(book.publish_date),
      publisher: book.publishers?.[0]?.name,
      cover: toHttps(book.cover?.large ?? book.cover?.medium),
      url: toHttps(book.url) ?? `https://openlibrary.org/isbn/${isbn}`,
      tags: book.subjects
        ?.map((subject) => subject.name)
        .filter((name): name is string => Boolean(name))
        .slice(0, 4),
    };
  },
};

/* ------------------------------------------------------------------ BnF (France) */

/** "Goscinny, René (1926-1977). Auteur" -> "René Goscinny" */
export function cleanBnfCreator(raw: string): string {
  const withoutRole = raw.replace(/^'+/, "").replace(/\.\s*[A-ZÀ-Ý][^.()]*$/, "");
  const withoutDates = withoutRole.replace(/\s*\([^)]*\)/g, "").trim();
  const [last, first] = withoutDates.split(/,\s*/);
  return first ? `${first} ${last}`.trim() : withoutDates;
}

/** Writer / artist roles of a BnF creator ("Nagasaki, Takashi. Scénariste" -> writer). Unknown or missing = "author". */
export function bnfCreatorRole(raw: string): "writer" | "artist" | "author" {
  const role = raw.match(/\.\s*([A-ZÀ-Ý][^.()]*)$/)?.[1]?.toLowerCase() ?? "";
  if (/(dessin|illustr|artiste)/.test(role)) return "artist";
  if (/(sc[ée]nari|texte)/.test(role)) return "writer";
  return "author";
}

/**
 * BnF titles are the full catalogue statement: "Title. Part number, Part title / Statement of responsibility".
 * "Kujô l'implacable. 10 / Shôhei Manabe" -> { title: "Kujô l'implacable", volume: "10" }
 */
export function parseBnfTitle(raw: string): { title: string; volume?: string } {
  const withoutResponsibility = raw.replace(/\s+\/\s+.*$/, "").replace(/[\s.]+$/, "").trim();
  const part = withoutResponsibility.match(/^(.*?)\.\s+(\d+(?:[.,]\d+)?)(?:\s*[,:]\s*(.+))?$/);
  if (!part || !part[1].trim()) return { title: withoutResponsibility };
  const base = part[1].trim();
  return { title: part[3] ? `${base} - ${part[3].trim()}` : base, volume: part[2].replace(",", ".") };
}

function parseBnfRecord(xml: string): ProviderResult {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const values = (tag: string) =>
    Array.from(doc.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", tag))
      .map((node) => node.textContent?.normalize("NFC").trim() ?? "")
      .filter(Boolean);

  const parsedTitle = parseBnfTitle(values("title")[0] ?? "");
  const title = parsedTitle.title;
  const permalink = values("identifier").find((id) => /^https?:\/\/catalogue\.bnf\.fr\/ark:/.test(id));
  if (!title) {
    return null;
  }

  const rawCreators = values("creator");
  const creators = Array.from(new Set(rawCreators.map(cleanBnfCreator).filter(Boolean)));
  const byRole = (role: "writer" | "artist" | "author") =>
    joinNames(...rawCreators.filter((raw) => bnfCreatorRole(raw) === role).map(cleanBnfCreator));
  // A plain "Auteur" wrote the story, and also drew it unless an illustrator is credited (typical of manga).
  const plain = byRole("author");
  const explicitArtist = byRole("artist");
  const writer = joinNames(plain, byRole("writer")) || undefined;
  const artist = explicitArtist || plain || undefined;
  const publisher = values("publisher")[0]?.replace(/\s*\([^)]*\)\s*$/, "");
  const collection = values("description")
    .find((text) => text.startsWith("Collection :"))
    ?.replace("Collection :", "")
    .trim();

  return {
    title,
    author: creators.join(", ") || undefined,
    writer,
    artist,
    volume: parsedTitle.volume ?? extractVolume(title),
    year: parseYear(values("date")[0]),
    publisher,
    editorCollection: collection,
    tags: collection ? [collection] : undefined,
    url: permalink ? toHttps(permalink) : undefined,
  };
}

/**
 * The UNIMARC record carries what Dublin Core drops: the original title (454 "translation of"),
 * the collection (225 / 410) and the publisher's blurb (330).
 */
export function parseBnfUnimarc(
  xml: string
): Pick<LookupResult, "originalTitle" | "editorCollection" | "description" | "volume"> {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const fields = Array.from(doc.getElementsByTagNameNS("*", "datafield"));
  const sub = (tag: string, code: string) =>
    fields
      .filter((field) => field.getAttribute("tag") === tag)
      .flatMap((field) =>
        Array.from(field.getElementsByTagNameNS("*", "subfield"))
          .filter((node) => node.getAttribute("code") === code)
          .map((node) => node.textContent?.normalize("NFC").trim() ?? "")
      )
      .filter(Boolean);

  return {
    originalTitle: sub("454", "t")[0],
    editorCollection: sub("225", "a")[0] ?? sub("410", "t")[0],
    description: sub("330", "a")[0],
    // 461 = the series the volume belongs to ("Le convoyeur", v=3). Not 225 $v: for paperbacks that is the number in
    // the publisher's collection ("Points : policier ; P3028"), not a volume.
    volume: seriesVolumeNumber(sub("461", "v")[0]),
  };
}

/** "3" / "tome 3" / "acte 2" / "opus 1" -> "3" / "2" / "1" (digits only, decimal comma as dot). */
function seriesVolumeNumber(raw: string | undefined): string | undefined {
  return raw?.match(/\d+(?:[.,]\d+)?/)?.[0].replace(",", ".");
}

const bnfProvider: BuiltinProvider = {
  id: "bnf",
  name: builtinName("bnf"),
  async run(isbn, signal) {
    // The BnF may index only the ISBN-10 or the ISBN-13 (with or without hyphens), so every
    // variant is tried, from the most precise query to the loosest full-text one.
    const isbn10 = isbn13To10(isbn);
    const exact = [isbn, isbn10].filter(Boolean).map((value) => `bib.isbn adj "${value}"`).join(" or ");
    const queries = [exact, `bib.anywhere all "${isbn}"`];
    if (isbn10) queries.push(`bib.anywhere all "${isbn10}"`);

    // Shared with the shelf photos and the typed search: a refusal to wait pauses all of them, and is asked again.
    const search = (cql: string, schema: string) =>
      sharedCatalogueGates().bnf(
        async () => {
          const response = await fetch(
            `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=${encodeURIComponent(cql)}&recordSchema=${schema}&maximumRecords=1`,
            { signal }
          );
          if (!response.ok) throw new CatalogueError(`HTTP ${response.status}`, response.status, false, retryAfterMs(response.headers.get("Retry-After")));
          return response;
        },
        LOOKUP_PRIORITY,
        { signal, waitFor: waitOf }
      );

    for (const cql of queries) {
      // The UNIMARC request only adds details: if it fails, the Dublin Core answer is still used.
      const [response, extras] = await Promise.all([
        search(cql, "dublincore"),
        search(cql, "unimarcxchange")
          .then(async (r) => (r.ok ? parseBnfUnimarc(await r.text()) : null))
          .catch(() => null),
      ]);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const record = parseBnfRecord(await response.text());
      if (!record) continue;
      if (!extras) return record;
      return {
        ...record,
        originalTitle: extras.originalTitle,
        editorCollection: record.editorCollection ?? extras.editorCollection,
        description: extras.description,
        // The series link is exact; a number guessed from the title ("Total Combat/2") is not.
        volume: extras.volume ?? record.volume,
      };
    }
    return null;
  },
};

/* ------------------------------------------------------------------ Sudoc (ABES, union catalogue) */

/** UNIMARC non-sorting markers (U+0098 / U+009C) wrap the article of a title ("\u0098Le\u009C Phare"). */
const UNIMARC_NON_SORTING = /[\u0098\u009C]/g;

/** Values of the subfields `code` of the datafields `tag` (record order), trimmed and NFC-normalised. */
function sudocSubfields(fields: Element[], tag: string, code: string): string[] {
  return fields
    .filter((field) => field.getAttribute("tag") === tag)
    .flatMap((field) =>
      Array.from(field.getElementsByTagNameNS("*", "subfield"))
        .filter((node) => node.getAttribute("code") === code)
        .map((node) => cleanSudocText(node.textContent))
    )
    .filter(Boolean);
}

function cleanSudocText(text: string | null | undefined): string {
  return (text ?? "").normalize("NFC").replace(UNIMARC_NON_SORTING, "").replace(/\s+/g, " ").trim();
}

/** "Les frères ennemis." -> "Les frères ennemis" (leading punctuation and trailing separators go). */
function cleanSudocTitle(text: string): string {
  return text.replace(/^[\s\p{P}]+/u, "").replace(/[\s:;,/.\-–]+$/, "").trim();
}

/** "3" / "3," / "Tome 3" -> "3" (digits only, decimal comma as dot). */
function sudocVolume(raw: string | undefined): string | undefined {
  return raw?.match(/\d+(?:[.,]\d+)?/)?.[0].replace(",", ".");
}

/**
 * Maps a Sudoc UNIMARC record (`/{ppn}.xml`) to a lookup result.
 * Field meanings: 200 title statement (a title, e part/subtitle, h part number, i part title), 210 / 214 publisher,
 * 225 / 410 series, 330 abstract, 454 original title, 461 host record, 606 / 608 subjects, 700-712 creators
 * (relator code $4: 070 author, 690 scenarist, 440 illustrator, 410 / 705 graphic / colourist, 730 translator = skipped).
 */
export function parseSudocUnimarc(xml: string): ProviderResult {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const fields = Array.from(doc.getElementsByTagNameNS("*", "datafield"));
  const sub = (tag: string, code: string) => sudocSubfields(fields, tag, code);

  const mainTitle = sub("200", "a")[0];
  const title = mainTitle ? cleanSudocTitle(mainTitle) : "";
  if (!title) {
    return null;
  }

  const partNumber = sub("200", "h")[0];
  const partTitle = sub("200", "i")[0];
  const subtitle = sub("200", "e")[0];
  // A numbered volume catalogued under its own title ("Les frères ennemis") belongs to a series (461 $t, else 225 $a):
  // the series name leads, as the BnF does ("Les songes du roi griffu - Les frères ennemis").
  // 461 only: a 225 $v is often a paperback collection number ("Points : policier ; P3028"), not a volume.
  const seriesTitle = sub("461", "t")[0];
  const seriesVolume = sub("461", "v")[0];
  const fullTitle = (() => {
    if (partTitle) return `${title} - ${cleanSudocTitle(partTitle)}`;
    if (!partNumber && seriesTitle && seriesVolume) {
      const series = cleanSudocTitle(seriesTitle);
      if (series && !title.toLowerCase().startsWith(series.toLowerCase())) return `${series} - ${title}`;
    }
    // A bracketed subtitle is a genre label ("[anthologie]"), not part of the title.
    if (subtitle && !partNumber && !/^\[.*\]$/.test(subtitle)) return `${title} - ${cleanSudocTitle(subtitle)}`;
    return title;
  })();

  // Creators: "$b $a" (first name, then last name), corporate bodies by $a only.
  const creators = (tag: string, corporate = false) =>
    fields
      .filter((field) => field.getAttribute("tag") === tag)
      .map((field) => {
        const surname = sudocSubfields([field], tag, "a")[0] ?? "";
        const forename = corporate ? "" : (sudocSubfields([field], tag, "b")[0] ?? "");
        const relator = sudocSubfields([field], tag, "4")[0] ?? "";
        return { name: `${forename} ${surname}`.trim(), relator };
      })
      .filter((creator) => creator.name);
  const people = [
    ...creators("700"),
    ...creators("701"),
    ...creators("702"),
    ...creators("710", true),
    ...creators("711", true),
    ...creators("712", true),
  ];
  const withRoles = (codes: string[]) =>
    joinNames(...people.filter((person) => codes.includes(person.relator)).map((person) => person.name));
  // A plain author (070, or no relator) wrote the story, and also drew it unless an illustrator is credited.
  const plain = joinNames(...people.filter((person) => person.relator === "070" || !person.relator).map((p) => p.name));
  const writer = joinNames(plain, withRoles(["690"])) || undefined;
  const artist = withRoles(["440", "410", "705"]) || plain || undefined;
  const author = joinNames(writer, artist) || undefined;

  const volume = partNumber
    ? sudocVolume(partNumber)
    : sudocVolume(seriesVolume) ?? extractVolume(fullTitle);

  const year = parseYear(sub("214", "d")[0] ?? sub("210", "d")[0]) ?? parseYear(sub("100", "a")[0]?.slice(9, 13));

  const tags = Array.from(new Set([...sub("606", "a"), ...sub("608", "a")])).slice(0, 4);
  const ppn = Array.from(doc.getElementsByTagNameNS("*", "controlfield"))
    .find((field) => field.getAttribute("tag") === "001")
    ?.textContent?.trim();

  return {
    title: fullTitle,
    author,
    writer,
    artist,
    volume,
    year,
    publisher: sub("214", "c")[0] ?? sub("210", "c")[0],
    editorCollection: sub("225", "a")[0] ?? sub("410", "t")[0],
    description: sub("330", "a")[0],
    originalTitle: sub("454", "t")[0],
    tags: tags.length > 0 ? tags : undefined,
    url: ppn ? `https://www.sudoc.fr/${ppn}` : undefined,
  };
}

interface SudocPpn {
  ppn?: string;
}

interface SudocIsbnResponse {
  sudoc?: {
    error?: string;
    query?: { error?: string; result?: SudocPpn | SudocPpn[] };
  };
}

/** isbn2ppn answers 404 or an `error` key when the ISBN is unknown: that is "not found", not a failure. */
const sudocProvider: BuiltinProvider = {
  id: "sudoc",
  name: builtinName("sudoc"),
  async run(isbn, signal) {
    const lookup = await fetch(`https://www.sudoc.fr/services/isbn2ppn/${isbn}&format=text/json`, { signal });
    if (lookup.status === 404) {
      return null;
    }
    if (!lookup.ok) {
      throw new Error(`HTTP ${lookup.status}`);
    }
    const data = (await lookup.json()) as SudocIsbnResponse;
    const query = data.sudoc?.query;
    if (!query || data.sudoc?.error || query.error) {
      return null;
    }
    // Several records can share an ISBN: the first one is taken.
    const result = Array.isArray(query.result) ? query.result[0] : query.result;
    const ppn = result?.ppn?.trim();
    if (!ppn) {
      return null;
    }

    const record = await fetch(`https://www.sudoc.fr/${encodeURIComponent(ppn)}.xml`, { signal });
    if (!record.ok) {
      throw new Error(`HTTP ${record.status}`);
    }
    return parseSudocUnimarc(await record.text());
  },
};

/* ------------------------------------------------------------------ Open Library (search endpoint) */

interface OpenLibrarySearchDoc {
  key?: string;
  title?: string;
  subtitle?: string;
  author_name?: string[];
  publisher?: string[];
  first_publish_year?: number;
  cover_i?: number;
  subject?: string[];
}

/** The search endpoint knows editions that the strict /api/books lookup misses (most BD / manga). */
const openLibrarySearchProvider: BuiltinProvider = {
  id: "openlibrary",
  name: `${builtinName("openlibrary")} search`,
  async run(isbn, signal) {
    const fields = "key,title,subtitle,author_name,publisher,first_publish_year,cover_i,subject";
    const isbn10 = isbn13To10(isbn);
    const query = [isbn, isbn10].filter(Boolean).map((value) => `isbn:${value}`).join(" OR ");
    const data = await fetchJson<{ docs?: OpenLibrarySearchDoc[] }>(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&fields=${fields}&limit=1`,
      signal
    );
    const doc = data?.docs?.[0];
    if (!doc?.title) {
      return null;
    }

    return {
      title: doc.subtitle ? `${doc.title} - ${doc.subtitle}` : doc.title,
      author: joinNames(...(doc.author_name?.map(cleanPersonName) ?? [])) || undefined,
      year: parseYear(doc.first_publish_year),
      publisher: doc.publisher?.[0],
      cover: doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg` : undefined,
      url: doc.key ? `https://openlibrary.org${doc.key}` : `https://openlibrary.org/isbn/${isbn}`,
      tags: doc.subject?.slice(0, 4),
    };
  },
};

/* ------------------------------------------------------------------ AniList (manga enrichment) */

/** "One Piece - Tome 12" / "Berserk, Vol. 3" -> "One Piece" / "Berserk" */
export function stripVolume(title: string): string {
  return title
    .replace(/[\s,:\-–]*\b(tome|vol(?:ume)?\.?|band|#)\s*\d+.*$/i, "")
    .replace(/[\s,:\-–]+\d+\s*$/, "")
    .trim();
}

interface AniListResponse {
  data?: {
    Media?: {
      description?: string | null;
      genres?: string[];
      startDate?: { year?: number | null };
      siteUrl?: string | null;
      title?: { romaji?: string | null } | null;
    } | null;
  };
}

/**
 * AniList is searched by title (it has no ISBN index) and describes the whole series, so it is only
 * used to fill a missing description/tags for manga. It never provides the cover (that would be the
 * series cover, not the volume's).
 */
/**
 * AniList allows ~30 requests/minute (and answers 429 without CORS headers beyond that), while a library
 * refresh runs several lookups in parallel. All AniList calls therefore go through one spaced queue.
 */
const ANILIST_GAP_MS = 2200;
const ANILIST_TIMEOUT_MS = 10000;
let anilistQueue: Promise<unknown> = Promise.resolve();
let anilistNextAt = 0;

/** Waits for the next free AniList request slot. Every AniList caller (series totals too) must go through it. */
export function anilistSlot(): Promise<void> {
  const slot = anilistQueue.then(async () => {
    const wait = anilistNextAt - Date.now();
    if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait));
    anilistNextAt = Date.now() + ANILIST_GAP_MS;
  });
  anilistQueue = slot;
  return slot;
}

async function anilistFetch(search: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    await anilistSlot();
    // Own timeout: the shared catalogue timer may already be spent when this runs.
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), ANILIST_TIMEOUT_MS);
    try {
      const response = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          query:
            "query($search:String){Media(search:$search,type:MANGA){description(asHtml:false) genres startDate{year} siteUrl title{romaji}}}",
          variables: { search },
        }),
        signal: controller.signal,
      });
      if (response.status === 429 && attempt < 2) {
        const retryAfter = Number(response.headers.get("Retry-After"));
        anilistNextAt = Date.now() + (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 60000);
        continue;
      }
      return response;
    } finally {
      window.clearTimeout(timer);
    }
  }
}

/**
 * Series name to search AniList with: no volume and no edition wording
 * ("Vagabond VIZBIG Edition, Vol. 7" -> "Vagabond"; AniList finds nothing for the long form).
 */
export function seriesSearchKey(title: string): string {
  const withoutVolume = stripVolume(title);
  const withoutEdition = withoutVolume
    .replace(/\s*[-–:,(]?\s*\b(?:viz\s*big|\S+\s+edition|[ée]dition|deluxe|int[ée]grale|omnibus|collector)\b.*$/i, "")
    .trim();
  return withoutEdition || withoutVolume;
}

async function enrichFromAniList(title: string): Promise<ProviderResult> {
  const search = seriesSearchKey(title);
  if (!search) {
    return null;
  }

  const response = await anilistFetch(search);
  if (!response.ok) {
    if (response.status === 404) {
      return null; // AniList answers 404 when nothing matches
    }
    throw new Error(`HTTP ${response.status}`);
  }

  const media = ((await response.json()) as AniListResponse).data?.Media;
  if (!media) {
    return null;
  }

  const description = media.description
    ?.replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .trim();

  return {
    description: description || undefined,
    tags: media.genres?.slice(0, 4),
    originalTitle: media.title?.romaji ?? undefined,
    url: media.siteUrl ?? undefined,
  };
}

/* ------------------------------------------------------------------ cover fallback */

/** Cover sources tried in order when no catalogue returned one. */
const COVER_SOURCES: Array<{ id: BuiltinId; url: (isbn: string) => string | null }> = [
  { id: "epagine", url: epagineCoverUrl },
  { id: "openlibrary", url: openLibraryCoverUrl },
];
const coversName = (id: BuiltinId) => `${builtinName(id)} covers`;

/* ------------------------------------------------------------------ merge + public API */

const providers: BuiltinProvider[] = [openLibraryProvider, bnfProvider, sudocProvider, openLibrarySearchProvider];

/* ------------------------------------------------------------------ free text catalogues, by ISBN (fallback only) */

/** A record of a catalogue as a lookup result. The title keeps its series first, as the BnF writes it ("Blacksad - Âme rouge"). */
export function fromCatalogueRecord(record: CatalogueRecord | null): ProviderResult {
  if (!record?.title) return null;
  const { series, title } = record;
  return {
    title: series && !title.toLowerCase().startsWith(series.toLowerCase()) ? `${series} - ${title}` : title,
    author: record.author,
    volume: record.volume === undefined ? undefined : String(record.volume),
    year: record.year,
    publisher: record.publisher,
  };
}

/**
 * Asked only when the catalogues above found nothing, or found no title or no author: a book they know is then
 * completed, and an ordinary lookup makes no more requests. Each one has its own timeout, and every record is the
 * one that carries the ISBN asked for.
 */
const fallbackProviders: BuiltinProvider[] = [
  {
    id: "swisscovery",
    name: builtinName("swisscovery"),
    async run(isbn, signal) {
      return fromCatalogueRecord(await swisscoveryRecordOfIsbn(isbn, signal));
    },
  },
  {
    id: "inventaire",
    name: builtinName("inventaire"),
    async run(isbn, signal) {
      return fromCatalogueRecord(await inventaireRecordOfIsbn(isbn, signal));
    },
  },
];

/** A source the administrators added, as a fallback. readAnswer already left out the records of another ISBN. */
const addedProvider = (source: CustomSource): Provider => ({
  name: source.name,
  async run(isbn, signal) {
    const [record] = await askSource(source, "isbn", isbn, signal);
    return toLookupResult(record);
  },
});

/** One provider, with its own timeout (the shared one may be spent by the time a fallback runs). */
async function runProvider(provider: Provider, isbn: string): Promise<ProviderAnswer> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const value = await provider.run(isbn, controller.signal);
    return { name: provider.name, value, status: value ? "found" : "not-found" };
  } catch (error) {
    console.info(`${provider.name} lookup failed`, error);
    return { name: provider.name, value: null, status: "error" };
  } finally {
    window.clearTimeout(timer);
  }
}

function mergeResults(results: Array<{ name: string; value: ProviderResult }>): LookupResult | null {
  const found = results.filter((entry): entry is { name: string; value: NonNullable<ProviderResult> } =>
    Boolean(entry.value)
  );
  if (found.length === 0) {
    return null;
  }

  const pick = <K extends keyof Omit<LookupResult, "sources">>(field: K) =>
    found.map((entry) => entry.value[field]).find((value) => (Array.isArray(value) ? value.length > 0 : Boolean(value)));

  return {
    title: pick("title"),
    author: pick("author"),
    writer: pick("writer"),
    artist: pick("artist"),
    volume: pick("volume") ?? extractVolume(pick("title")),
    originalTitle: pick("originalTitle"),
    editorCollection: pick("editorCollection"),
    description: pick("description"),
    year: pick("year"),
    cover: pick("cover"),
    tags: pick("tags"),
    publisher: pick("publisher"),
    sources: found.map((entry) => entry.name),
  };
}

/** What happened when one source was queried. "error" = network failure, timeout or HTTP error. */
export type ProviderStatus = "found" | "not-found" | "error";
export interface ProviderTrace {
  name: string;
  status: ProviderStatus;
  /** Link to the record or image that was found (only when status is "found"). */
  url?: string;
}

export interface LookupReport {
  result: LookupResult | null;
  /** Every source that was actually queried, in order. */
  trace: ProviderTrace[];
}

const toTrace = ({ name, status, value }: ProviderAnswer): ProviderTrace => ({
  name,
  status,
  url: status === "found" ? value?.url : undefined,
});

/** Like `lookupBookByIsbn`, but also reports which sources were queried and what each one answered. */
export async function lookupBookReport(rawIsbn: string, options: { kind?: BookKind } = {}): Promise<LookupReport> {
  const isbn = normalizeIsbn(rawIsbn);
  if (!isbn) {
    return { result: null, trace: [] };
  }
  await sourcesReady();

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);

  try {
    const settled: ProviderAnswer[] = await Promise.all(
      providers.filter((provider) => isEnabled(provider.id)).map(async (provider) => {
        try {
          const value = await provider.run(isbn, controller.signal);
          return { name: provider.name, value, status: (value ? "found" : "not-found") as ProviderStatus };
        } catch (error) {
          console.info(`${provider.name} lookup failed`, error);
          return { name: provider.name, value: null, status: "error" as ProviderStatus };
        }
      })
    );

    const answers: ProviderAnswer[] = [...settled];
    const trace: ProviderTrace[] = settled.map(toTrace);
    let merged = mergeResults(answers);
    if (!merged && hub.session && isEnabled("leslibraires")) {
      // Last resort: the bookstore page, fetched by the database (no CORS on the site) and parsed here.
      try {
        const html = await rest<string | null>("/rpc/bookstore_page", { method: "POST", body: { isbn } });
        const value = html ? parseBookstorePage(html, isbn) : null;
        const status: ProviderStatus = value ? "found" : "not-found";
        trace.push({ name: BOOKSTORE, status, url: value?.url });
        answers.push({ name: BOOKSTORE, value, status });
      } catch (error) {
        console.info(`${BOOKSTORE} lookup failed`, error);
        trace.push({ name: BOOKSTORE, status: "error" });
      }
      merged = mergeResults(answers);
    }
    // The free catalogues by ISBN come after the bookstore, one after the other, while the book has no title or no
    // author yet: this holds when the bookstore is unavailable too. The merge keeps the first value of each field,
    // so a fallback only fills what is still empty. The sources the administrators added come last.
    const fallbacks: Provider[] = [
      ...fallbackProviders.filter((provider) => isEnabled(provider.id)),
      ...customSources("isbn").map(addedProvider),
    ];
    for (const provider of fallbacks) {
      if (merged?.title && merged.author) break;
      const answer = await runProvider(provider, isbn);
      answers.push(answer);
      trace.push(toTrace(answer));
      merged = mergeResults(answers);
    }
    if (!merged) {
      return { result: null, trace };
    }
    // The volume was read from the raw title above; BD / Manga keep it in its own field only.
    if (merged.title && options.kind && options.kind !== "Book") {
      const { title, edition } = extractEdition(cleanVolumeTitle(merged.title));
      merged.title = title;
      merged.editorCollection ||= edition;
    }

    if (
      options.kind === "Manga" &&
      isEnabled("anilist") &&
      merged.title &&
      (!merged.description || !merged.tags?.length || !merged.originalTitle)
    ) {
      try {
        // The original title is a better search key than the French one when the catalogue gave it.
        const extra = await enrichFromAniList(merged.originalTitle ?? merged.title);
        const useful = Boolean(extra && (extra.description || extra.tags?.length || extra.originalTitle));
        if (extra && useful) {
          merged.description ||= extra.description;
          merged.originalTitle ||= extra.originalTitle;
          if (!merged.tags?.length) merged.tags = extra.tags;
          merged.sources = [...(merged.sources ?? []), ANILIST];
        }
        trace.push({ name: ANILIST, status: useful ? "found" : "not-found", url: useful ? extra?.url : undefined });
      } catch (error) {
        console.info(`${ANILIST} lookup failed`, error);
        trace.push({ name: ANILIST, status: "error" });
      }
    }

    for (const source of COVER_SOURCES.filter((one) => isEnabled(one.id))) {
      if (merged.cover) break;
      const candidate = source.url(isbn);
      merged.cover = candidate ? await probeCover(candidate, COVER_TIMEOUT_MS) : undefined;
      trace.push({ name: coversName(source.id), status: merged.cover ? "found" : "not-found", url: merged.cover });
    }

    return { result: merged, trace };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function lookupBookByIsbn(
  rawIsbn: string,
  options: { kind?: BookKind } = {}
): Promise<LookupResult | null> {
  return (await lookupBookReport(rawIsbn, options)).result;
}

const PLACEHOLDER_DESCRIPTION = "A newly added title to your library.";

/** Fields a refresh may overwrite. Year, description and tags keep their existing safe rules. */
export interface RefreshFields {
  title: boolean;
  /** Author, plus writer / artist for BD and Manga. */
  author: boolean;
  cover: boolean;
  category: boolean;
  volume: boolean;
  publisher: boolean;
  editorCollection: boolean;
  originalTitle: boolean;
}
export const ALL_REFRESH_FIELDS: RefreshFields = {
  title: true,
  author: true,
  cover: true,
  category: true,
  volume: true,
  publisher: true,
  editorCollection: true,
  originalTitle: true,
};

// No lookbehind in these: Safari before 16.4 throws on it, which leaves the whole app blank.
const MANGA_HINT = /(?:^|[^\p{L}\d])(manga|manhwa|manhua|shonen|shōnen|seinen|shojo|shōjo|josei|light novel|kana|ki-oon|kurokawa|pika|doki-doki|meian|akata|kazé|kaze|taifu|tonkam)(?![\p{L}\d])/iu;
const BD_HINT = /(?:^|[^\p{L}\d])(bandes? dessinées?|comics?|graphic novels?|bd|cartoons?|comic strips?|dargaud|dupuis|lombard|casterman|futuropolis|urban comics|spirou|tintin)(?![\p{L}\d])/iu;

/**
 * Best guess of the category from what the catalogues said (tags/subjects, publisher, title).
 * Returns undefined when nothing is conclusive, so a refresh never downgrades a category on a guess.
 */
export function inferKind(metadata: Pick<LookupResult, "title" | "tags" | "publisher">): BookKind | undefined {
  const text = [...(metadata.tags ?? []), metadata.publisher ?? "", metadata.title ?? ""].join(" | ");
  if (!text.trim()) return undefined;
  // Manga first: "Glénat Manga" must not read as plain BD.
  if (MANGA_HINT.test(text)) return "Manga";
  if (BD_HINT.test(text)) return "BD";
  return undefined;
}

/** "updated" = at least one field changed; "unchanged" = catalogues answered but nothing differed. */
export type RefreshOutcome = "updated" | "unchanged" | "not-found" | "no-isbn" | "error";

export interface RefreshResult {
  outcome: Exclude<RefreshOutcome, "error">;
  trace: ProviderTrace[];
  /** Present when `outcome` is "updated" or "unchanged" (candidate fields, before diffing). */
  updates?: Partial<Book>;
}

/**
 * Re-queries the catalogues for an existing book and returns the fields to save.
 * Catalogue data replaces title/author/year/cover; description and tags are only replaced when the
 * book still has the default placeholder, so anything the user wrote is preserved.
 */
export async function refreshBookMetadata(
  book: Pick<Book, "isbn" | "description" | "tags" | "kind">,
  fields: RefreshFields = ALL_REFRESH_FIELDS
): Promise<RefreshResult> {
  const isbn = normalizeIsbn(book.isbn);
  if (!isbn) {
    return { outcome: "no-isbn", trace: [] };
  }

  const { result: metadata, trace } = await lookupBookReport(isbn, { kind: book.kind });
  if (!metadata) {
    return { outcome: "not-found", trace };
  }

  const updates: Partial<Book> = {};
  if (fields.title && metadata.title) updates.title = metadata.title;
  if (metadata.year) updates.year = metadata.year;
  if (fields.cover && metadata.cover) updates.cover = metadata.cover;
  if (fields.category) {
    const kind = inferKind(metadata);
    if (kind) updates.kind = kind;
  }
  if (fields.volume && metadata.volume) updates.volume = metadata.volume;
  if (fields.publisher && metadata.publisher) updates.publisher = metadata.publisher;
  if (fields.editorCollection && metadata.editorCollection) updates.editorCollection = metadata.editorCollection;
  if (fields.originalTitle && metadata.originalTitle) updates.originalTitle = metadata.originalTitle;

  if (fields.author) {
    const kind = updates.kind ?? book.kind;
    if (kind !== "Book" && (metadata.writer || metadata.artist)) {
      // BD / Manga: keep story and drawing apart; `author` stays the combined display line.
      if (metadata.writer) updates.writer = metadata.writer;
      if (metadata.artist) updates.artist = metadata.artist;
      updates.author = joinNames(metadata.writer, metadata.artist);
    } else if (kind !== "Book" && metadata.author && !metadata.author.includes(",")) {
      // No creator roles (Open Library) and a single name: a lone author of a BD / manga wrote and drew it.
      updates.writer = metadata.author;
      updates.artist = metadata.author;
      updates.author = metadata.author;
    } else if (metadata.author) {
      updates.author = metadata.author;
    }
  }

  if (metadata.description && (!book.description || book.description === PLACEHOLDER_DESCRIPTION)) {
    updates.description = metadata.description;
  }
  const hasOnlyDefaultTags = book.tags.length === 0 || (book.tags.length === 1 && book.tags[0] === "New");
  if (metadata.tags && metadata.tags.length > 0 && hasOnlyDefaultTags) {
    updates.tags = metadata.tags;
  }

  return { outcome: "updated", trace, updates };
}

export function buildBookFormFromMetadata(
  metadata: LookupResult,
  current: Partial<Book>
): Partial<Book> {
  return {
    ...current,
    title: metadata.title || current.title || "",
    author: metadata.author || current.author || "",
    writer: metadata.writer || current.writer || "",
    artist: metadata.artist || current.artist || "",
    volume: metadata.volume || current.volume || "",
    publisher: metadata.publisher || current.publisher || "",
    editorCollection: metadata.editorCollection || current.editorCollection || "",
    originalTitle: metadata.originalTitle || current.originalTitle || "",
    description: metadata.description || current.description || "",
    year: metadata.year || current.year || new Date().getFullYear(),
    cover: metadata.cover || current.cover || "",
    tags: metadata.tags && metadata.tags.length > 0 ? metadata.tags : current.tags ?? ["New"],
  };
}
