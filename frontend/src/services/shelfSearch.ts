import { extractVolume, stripVolume } from "./bookLookup";
import { normalizeIsbn } from "./isbn";
import { editSimilarity } from "./shelfAnalysis";

/**
 * Turns the text read on a spine into catalogue candidates. The BnF comes first (the library is mostly French),
 * Open Library is only asked when the BnF has no convincing answer. A spine mixes title, series, author,
 * publisher and volume in any order and with misread letters, so records are ranked here, not by the catalogues.
 */

/** One book spine read from a shelf photo. */
export interface DetectedSpine {
  title: string;
  author?: string;
  volume?: number;
  /** Other spellings of the title that OCR produced: tried when the main one finds nothing. */
  alternatives?: string[];
  /** Edition name printed on the spine (e.g. "VIZBIG"): picks the right edition of a series. */
  hint?: string;
  /**
   * True when the reader is confident the text is really a title. Unmatched reliable spines are always listed
   * (to verify); other unmatched text is only listed when it looks like words.
   */
  reliable?: boolean;
  /** The spine cut out of the photo (small JPEG data URL), so the user can check or type the title. */
  image?: string;
}

/** A catalogue record, before it is compared with a spine. */
export interface CatalogueRecord {
  isbn: string;
  title: string;
  /** Series of a volume that has its own title ("Jeremiah" for "Strike"). */
  series?: string;
  volume?: number;
  author?: string;
  publisher?: string;
  year?: number;
  french: boolean;
  /** Subtitle, collection, statement of responsibility: may be on the spine, never required. */
  extra?: string;
  /** Never picked without the user: other editions exist, or only the title speaks for it. */
  needsCheck?: boolean;
}

export interface Candidate extends CatalogueRecord {
  score: number;
}

export interface ShelfMatch {
  /** "sure": the first candidate can be used as is. "unsure": the user has to pick. */
  confidence: "sure" | "unsure" | "none";
  /** Best first. */
  candidates: Candidate[];
}

const MAX_CANDIDATES = 5;
const MIN_SCORE = 0.55;
const SURE_SCORE = 0.8;
/** Lead over the second candidate: two editions of the same book are otherwise a coin toss. */
const SURE_MARGIN = 0.08;
/** "orow cuore" is not the book "Cuore": too much of the text is left over. */
const MIN_EXPLAINED = 0.6;
/** The BnF usually answers in 1 to 5 seconds, but now and then takes far longer. */
const TIMEOUT_MS = 30000;

const STOPWORDS = new Set(["the", "a", "an", "of", "and", "le", "la", "les", "l", "un", "une", "de", "du", "des", "d", "et", "vol", "volume", "tome", "t"]);
const ENGLISH_WORDS = new Set(["the", "of", "and"]);
/** Left out of the queries (few records index them) but used to pick the edition. */
const PUBLISHERS = new Set([
  "dupuis", "dargaud", "glenat", "casterman", "delcourt", "lombard", "gallimard", "folio", "futuropolis", "flammarion", "hachette",
  "pocket", "grasset", "seuil", "points", "actes", "babel", "kana", "pika", "kurokawa", "tonkam", "panini", "bamboo", "vintage", "penguin",
  "reperages", "vizbig",
]);

/* ------------------------------------------------------------------ text */

const tokensOf = (value: string | undefined): string[] =>
  (value ?? "")
    .replace(/œ/gi, "oe")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const isVolumeNumber = (token: string) => /^\d{1,3}$/.test(token);

/** The words that identify a book; the stopwords only when there is nothing else. */
function keywords(value: string | undefined): string[] {
  const all = tokensOf(value);
  const useful = all.filter((token) => !STOPWORDS.has(token));
  return useful.length > 0 ? useful : all;
}

const sameWord = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && !/\d/.test(a + b) && editSimilarity(a, b) >= 0.75);

/** Share of `words` found in `pool`, long words counting more. */
function coverage(words: string[], pool: string[]): number {
  const total = words.reduce((sum, word) => sum + word.length, 0);
  if (total === 0) return 0;
  return words.reduce((sum, word) => (pool.some((other) => sameWord(word, other)) ? sum + word.length : sum), 0) / total;
}

/** Label shown for a detected spine: "Title 12". */
export const spineLabel = (spine: DetectedSpine) => (spine.volume ? `${spine.title} ${spine.volume}` : spine.title);

/** At least two real words: worth showing to the user even when no catalogue knows the book. */
export const looksLikeTitle = (text: string) => tokensOf(text).filter((t) => /^[a-z]{4,}$/.test(t) && /[aeiouy]/.test(t)).length >= 2;

/* ------------------------------------------------------------------ ranking */

/** The numbers of 1 to 3 digits on the spine: any of them can be the volume. */
const volumesRead = (spine: DetectedSpine): number[] =>
  spine.volume !== undefined ? [spine.volume] : tokensOf(spine.title).filter(isVolumeNumber).map(Number);

/** The volume has a title of its own ("Strike"), not just the name of its series. */
const hasOwnTitle = (record: CatalogueRecord) =>
  record.series !== undefined && keywords(record.series).join(" ") !== keywords(record.title).join(" ");

const everythingIn = (record: CatalogueRecord) =>
  tokensOf([record.title, record.series, record.author, record.publisher, record.extra].join(" "));
const readWords = (spine: DetectedSpine) =>
  tokensOf([spine.title, spine.author, spine.hint].filter(Boolean).join(" ")).filter((t) => !STOPWORDS.has(t) && !isVolumeNumber(t));
/** Share of the text of the spine that the record accounts for. */
const explained = (spine: DetectedSpine, record: CatalogueRecord) => coverage(readWords(spine), everythingIn(record));

/** How well a record fits the spine, from 0 to about 1.2. */
export function scoreRecord(spine: DetectedSpine, record: CatalogueRecord): number {
  const read = tokensOf([spine.title, spine.author, spine.hint].filter(Boolean).join(" "));
  const volumes = volumesRead(spine);
  const volumeMatches = record.volume !== undefined && volumes.includes(record.volume);
  /** The name of a series says little without the right number, and nothing with a wrong one. */
  const withoutVolume = volumes.length > 0 ? 0.4 : 0.8;

  const titleFit = coverage(keywords(record.title), read);
  let name = titleFit;
  if (hasOwnTitle(record)) {
    // The album title alone identifies the book, whatever number was (mis)read.
    const seriesFit = coverage(keywords(record.series), read);
    name = Math.max(titleFit, seriesFit * (volumeMatches ? 0.95 : withoutVolume), titleFit >= 0.5 ? (titleFit + seriesFit) / 2 : 0);
  } else if (record.volume !== undefined && !volumeMatches) {
    name *= withoutVolume;
  }

  const everything = everythingIn(record);
  const publisherRead = keywords(record.publisher).some((word) => word.length >= 4 && read.some((other) => sameWord(word, other)));

  let score = name * (0.6 + 0.4 * explained(spine, record));
  if (volumeMatches) score += 0.1;
  if (publisherRead) score += 0.1;
  const printed = read.filter((token) => PUBLISHERS.has(token));
  if (printed.length > 0 && !printed.some((token) => everything.includes(token))) score -= 0.1;
  if (record.french) score += 0.05;
  // Collected editions share series, author and album titles with the single volumes.
  const collected = /int[ée]grale|coffret|[œoe]+uvres compl[èe]tes/i;
  if (collected.test(`${record.title} ${record.extra ?? ""}`) && !collected.test(spine.title)) score -= 0.15;
  // "The Marches" is not its translation "Les marches", but "The Promised Neverland" is also a French title.
  if (record.french && read.some((token) => ENGLISH_WORDS.has(token) && !everything.includes(token))) score -= 0.3;
  if (spine.hint && coverage(tokensOf(spine.hint), everything) < 1) score *= 0.7;
  return score;
}

/** Something besides the title is on the spine too: many books are called "Natural History". */
function isConfirmed(spine: DetectedSpine, record: CatalogueRecord): boolean {
  const read = readWords(spine);
  return (
    (record.volume !== undefined && volumesRead(spine).includes(record.volume)) ||
    (hasOwnTitle(record) && coverage(keywords(record.series), read) >= 0.5) ||
    coverage(keywords(record.author), read) >= 0.4 ||
    keywords(record.publisher).some((word) => word.length >= 4 && read.some((other) => sameWord(word, other)))
  );
}

function rank(spine: DetectedSpine, records: CatalogueRecord[]): ShelfMatch {
  const byIsbn = new Map<string, Candidate>();
  for (const record of records) {
    const candidate = { ...record, score: scoreRecord(spine, record) };
    const known = byIsbn.get(record.isbn);
    if (candidate.score >= MIN_SCORE && (!known || candidate.score > known.score)) byIsbn.set(record.isbn, candidate);
  }
  const candidates = [...byIsbn.values()].sort((a, b) => b.score - a.score).slice(0, MAX_CANDIDATES);
  const [first, second] = candidates;
  if (!first) return { confidence: "none", candidates };
  // A single word ("Alex", "Hermann") fits too many books to decide alone.
  const enoughText = tokensOf(spineLabel(spine)).filter((t) => !STOPWORDS.has(t)).length >= 2;
  // Without its number, any volume of a series could be the one on the shelf.
  const volumeKnown = first.volume === undefined || hasOwnTitle(first) || volumesRead(spine).includes(first.volume);
  const sure = enoughText && volumeKnown && isConfirmed(spine, first) && explained(spine, first) >= MIN_EXPLAINED && !first.needsCheck && first.score >= SURE_SCORE && (!second || first.score - second.score >= SURE_MARGIN);
  return { confidence: sure ? "sure" : "unsure", candidates };
}

/* ------------------------------------------------------------------ catalogues */

async function get(url: string, signal?: AbortSignal): Promise<Response> {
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

const isFrenchIsbn = (isbn: string) => /^(9782|97910)/.test(isbn);

/** Maps a BnF UNIMARC answer to records; the ones without a valid ISBN are left out. */
export function parseBnfRecords(xml: string): CatalogueRecord[] {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const isField = (node: Element) => node.localName === "datafield";
  const records = Array.from(doc.getElementsByTagNameNS("*", "record")).filter((node) => Array.from(node.children).some(isField));

  return records.flatMap((node) => {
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
    return [
      {
        isbn,
        title,
        series: clean(all("461", "t")[0]),
        volume: volume ? Number(volume) : undefined,
        author: surname ? [all("700", "b")[0], surname].filter(Boolean).join(" ") : undefined,
        publisher: all("214", "c")[0] ?? all("210", "c")[0],
        year: Number([...all("214", "d"), ...all("210", "d")].join(" ").match(/\b(1[5-9]|20)\d{2}\b/)?.[0]) || undefined,
        french: all("101", "a").includes("fre") || isFrenchIsbn(isbn),
        extra: [...all("200", "efhi"), ...all("225", "a"), ...all("701", "ab"), ...all("702", "ab")].join(" "),
      },
    ];
  });
}

async function searchBnf(cql: string, limit: number, signal?: AbortSignal): Promise<CatalogueRecord[]> {
  const url =
    `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=${encodeURIComponent(cql)}` +
    `&recordSchema=unimarcxchange&maximumRecords=${limit}`;
  return parseBnfRecords(await (await get(url, signal)).text());
}

interface OpenLibraryEdition {
  title?: string;
  isbn?: string[];
  publisher?: string[];
  language?: string[];
}
interface OpenLibraryDoc extends OpenLibraryEdition {
  author_name?: string[];
  editions?: { docs?: OpenLibraryEdition[] };
}

const isbnsOf = (doc: OpenLibraryEdition) => [...new Set((doc.isbn ?? []).map(normalizeIsbn).filter((v): v is string => Boolean(v)))];

/**
 * A work lists the ISBNs of all its editions and translations, in no useful order. So the edition that Open
 * Library picked is used, and a work's own list only when it holds a single book.
 */
async function searchOpenLibrary(query: string, signal?: AbortSignal): Promise<CatalogueRecord[]> {
  // Without the `key` fields, Open Library answers with empty editions.
  const fields = "key,title,author_name,isbn,publisher,language,editions,editions.key,editions.title,editions.isbn,editions.publisher,editions.language";
  const response = await get(
    `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&fields=${fields}&lang=fr&limit=10`,
    signal
  );
  const { docs = [] } = (await response.json()) as { docs?: OpenLibraryDoc[] };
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
          publisher: edition.publisher?.[0],
          french: (edition.language ?? []).includes("fre") || isFrenchIsbn(isbn),
          // Open Library also lists print-on-demand books named after a known title: the author must be on the spine.
          needsCheck: known.length > 1 || coverage(keywords(doc.author_name?.join(" ")), tokensOf(query)) < 0.5,
        },
      ];
    });
  });
}

/* ------------------------------------------------------------------ search */

const allWords = (words: string[]) => `(bib.anywhere all "${words.join(" ")}")`;

/** Every pair of the longest words: still finds the book when some of the words were misread. */
function anyPair(words: string[]): string {
  const longest = [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 5);
  return longest.flatMap((a, i) => longest.slice(i + 1).map((b) => allWords([a, b]))).join(" or ");
}

/**
 * Catalogue candidates for a spine, best first. Throws when a catalogue failed and nothing was found, so the
 * caller can tell "unknown" from "offline".
 */
export async function findCandidates(spine: DetectedSpine, signal?: AbortSignal): Promise<ShelfMatch> {
  let best: ShelfMatch = { confidence: "none", candidates: [] };
  let failure: unknown;

  for (const title of [spine.title, ...(spine.alternatives ?? [])]) {
    const attempt = { ...spine, title };
    const read = [...new Set(tokensOf([title, spine.author].filter(Boolean).join(" ")))].filter((t) => t.length >= 3 && !STOPWORDS.has(t));
    const letters = read.filter((t) => !isVolumeNumber(t));
    const named = letters.filter((t) => !PUBLISHERS.has(t));
    const words = (named.length > 0 ? named : letters).slice(0, 8);
    if (words.length === 0) continue;

    const records: CatalogueRecord[] = [];
    let match = best;
    const search = async (run: () => Promise<CatalogueRecord[]>) => {
      try {
        records.push(...(await run()));
        match = rank(attempt, records);
      } catch (error) {
        if (signal?.aborted) throw error;
        failure = error;
      }
      return match.confidence === "sure";
    };

    const volume = spine.volume === undefined ? [] : [String(spine.volume)];
    // "Dragon Ball 12" also appears in hundreds of notes and summaries: look in the titles first.
    if (volume.length > 0 && (await search(() => searchBnf(`bib.title all "${[...words, ...volume].join(" ")}"`, 50, signal)))) return match;
    if (match.confidence === "none" && (await search(() => searchBnf(allWords([...words, ...volume]), 20, signal)))) return match;
    if (words.length >= 2 && match.confidence === "none") {
      // Two words leave no pair to spare: either one, but in the title.
      const cql = words.length >= 3 ? anyPair(words) : words.map((word) => `(bib.title all "${word}")`).join(" or ");
      if (await search(() => searchBnf(cql, 50, signal))) return match;
    }
    // Several good French editions: asking another catalogue would only add noise to the choice.
    if ((match.candidates[0]?.score ?? 0) < SURE_SCORE) {
      const articles = tokensOf(title).filter((t) => ENGLISH_WORDS.has(t));
      const query = [...articles, ...words, spine.hint, ...volume].filter(Boolean).join(" ");
      if (await search(() => searchOpenLibrary(query, signal))) return match;
    }
    if ((match.candidates[0]?.score ?? 0) > (best.candidates[0]?.score ?? 0)) best = match;
    if (best.candidates.length > 0) break;
  }

  if (best.candidates.length === 0 && failure) throw failure;
  return best;
}
