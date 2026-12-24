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
  /** Series named on the spine ("Jeremiah" for "Strike"): read like the words of the title. */
  series?: string;
  /** Publisher named on the spine: only used to pick the edition, never to search. */
  publisher?: string;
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
  /** Every author, co-authors included ("Roger Seiter", "Vincent Regnault"). */
  authors?: string[];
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
/** Good candidates, but the user has to pick: other catalogues would only add noise to the choice. */
export const isGoodChoice = (match: ShelfMatch) => (match.candidates[0]?.score ?? 0) >= SURE_SCORE;
/** Lead over the second candidate: two editions of the same book are otherwise a coin toss. */
const SURE_MARGIN = 0.08;
/** "orow cuore" is not the book "Cuore": too much of the text is left over. */
const MIN_EXPLAINED = 0.6;
/** The BnF usually answers in 1 to 5 seconds, but now and then takes far longer. */
const TIMEOUT_MS = 30000;
/** One BnF answer holds up to this many records (1000 were accepted, 135 came back whole). */
const PAGE_SIZE = 200;
/** A series answer is read page by page, at most this many pages: the pool stays incomplete beyond. */
const SERIES_PAGES = 3;
/** A word on this many different texts is probably a series or an author. */
const SERIES_TEXTS = 3;
const SERIES_REQUESTS = 4;
/** The most common words that are compared two by two. */
const SERIES_WORDS = 8;
/** quick() stops waiting for a BnF answer after this long; the request itself goes on and is cached. */
const QUICK_WAIT_MS = 8000;
const BNF_PARALLEL = 4;
const OPEN_LIBRARY_PARALLEL = 2;
/** Ranking only: two authors read and no word of the title. Below SURE_SCORE, so never sure. */
const AUTHORS_ONLY = 0.6;
/** Extra BnF requests per spine, spent on spellings the catalogue may not know, when nothing convincing was found. */
const EXTRA_REQUESTS = 5;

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
    // "FillesNues" is two words: a run of 3+ lowercase letters before a capital starts the next one.
    .replace(/([a-zà-ÿ]{3,})(?=[A-ZÀ-Ý])/g, "$1 ")
    .replace(/œ/gi, "oe")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const isVolumeNumber = (token: string) => /^\d{1,3}$/.test(token);

/** A word that can name a series or an author: long enough, and neither a publisher nor a stopword. */
const isSeriesWord = (word: string) => /^[a-z]{5,}$/.test(word) && !PUBLISHERS.has(word) && !STOPWORDS.has(word);

/** The words that identify a book; the stopwords only when there is nothing else. */
function keywords(value: string | undefined): string[] {
  const all = tokensOf(value);
  const useful = all.filter((token) => !STOPWORDS.has(token));
  return useful.length > 0 ? useful : all;
}

/**
 * Strict: the same word, or one misspelt letter in 4+ letters. Loose (ranking only, never the sure check): also a
 * word cut short ("JER" for "Jeremiah"), a word inside a glued one ("bablet" in "mathieubablet"), a rougher misspelling.
 */
const sameWord = (a: string, b: string, loose = false): boolean => {
  if (a === b) return true;
  if (/\d/.test(a + b)) return false;
  const shorter = Math.min(a.length, b.length);
  if (!loose) return shorter >= 4 && editSimilarity(a, b) >= 0.75;
  if (shorter >= 3 && Math.abs(a.length - b.length) <= 5 && (a.startsWith(b) || b.startsWith(a) || a.endsWith(b) || b.endsWith(a))) return true;
  if (shorter >= 4 && (a.includes(b) || b.includes(a))) return true;
  return shorter >= 3 && editSimilarity(a, b) >= (shorter >= 4 ? 0.65 : 0.7);
};

/** Share of `words` found in `pool`, long words counting more. */
function coverage(words: string[], pool: string[], loose = false): number {
  const total = words.reduce((sum, word) => sum + word.length, 0);
  if (total === 0) return 0;
  // Glued in the text: "Hoka Hey" is read "hokahey", so the words together can match one word of the pool.
  if (loose && words.length > 1 && pool.some((other) => sameWord(words.join(""), other))) return 1;
  return words.reduce((sum, word) => (pool.some((other) => sameWord(word, other, loose)) ? sum + word.length : sum), 0) / total;
}

/** Label shown for a detected spine: "Title 12", or "Series 12 · Title" when the series differs from the title. */
export const spineLabel = (spine: DetectedSpine) => {
  // A volume 0 is a volume: only a missing number is left out.
  const number = spine.volume !== undefined ? ` ${spine.volume}` : "";
  const named = Boolean(spine.series) && tokensOf(spine.series).join(" ") !== tokensOf(spine.title).join(" ");
  return named ? `${spine.series}${number} · ${spine.title}` : `${spine.title}${number}`;
};

/** At least two real words: worth showing to the user even when no catalogue knows the book. */
export const looksLikeTitle = (text: string) => tokensOf(text).filter((t) => /^[a-z]{4,}$/.test(t) && /[aeiouy]/.test(t)).length >= 2;

/* ------------------------------------------------------------------ ranking */

/** The numbers of 1 to 3 digits on the spine: any of them can be the volume. */
const volumesRead = (spine: DetectedSpine): number[] =>
  spine.volume !== undefined ? [spine.volume] : tokensOf(spine.title).filter(isVolumeNumber).map(Number);

/** The volume has a title of its own ("Strike"), not just the name of its series. */
const hasOwnTitle = (record: CatalogueRecord) =>
  record.series !== undefined && keywords(record.series).join(" ") !== keywords(record.title).join(" ");

const everythingIn = (record: CatalogueRecord) => {
  const words = tokensOf([record.title, record.series, record.author, record.authors?.join(" "), record.publisher, record.extra].join(" "));
  // The words glued together too: the spine may read "hokahey" for "Hoka Hey".
  return [...words, ...words.slice(1).map((word, i) => words[i] + word)];
};
/** The words read on the spine, series included. */
const readText = (spine: DetectedSpine) => [spine.title, spine.series, spine.author, spine.hint].filter(Boolean).join(" ");
const readWords = (spine: DetectedSpine) => tokensOf(readText(spine)).filter((t) => !STOPWORDS.has(t) && !isVolumeNumber(t));
/** Share of the text of the spine that the record accounts for. */
const explained = (spine: DetectedSpine, record: CatalogueRecord, loose = false) => coverage(readWords(spine), everythingIn(record), loose);

/** Every author of the record is read by the surname (the last word of the name): "Vallee" and "Eacersall". */
function authorsRead(record: CatalogueRecord, read: string[], loose: boolean): boolean {
  const names = (record.authors ?? (record.author ? [record.author] : [])).map((name) => keywords(name)).filter((words) => words.length > 0);
  return names.length >= 2 && names.every((words) => coverage([words[words.length - 1]], read, loose) === 1);
}

/** How well the name of the record is read (its title, or its series when the volume has its own title), from 0 to 1. */
function nameFit(spine: DetectedSpine, record: CatalogueRecord, loose: boolean): number {
  const read = tokensOf(readText(spine));
  const volumes = volumesRead(spine);
  const volumeMatches = record.volume !== undefined && volumes.includes(record.volume);
  /** The name of a series says little without the right number, and nothing with a wrong one. */
  const withoutVolume = volumes.length > 0 ? 0.4 : 0.8;

  const titleFit = coverage(keywords(record.title), read, loose);
  let name = titleFit;
  if (hasOwnTitle(record)) {
    // The album title alone identifies the book, whatever number was (mis)read.
    const seriesFit = coverage(keywords(record.series), read, loose);
    name = Math.max(titleFit, seriesFit * (volumeMatches ? 0.95 : withoutVolume), titleFit >= 0.5 ? (titleFit + seriesFit) / 2 : 0);
  } else if (record.volume !== undefined && !volumeMatches) {
    name *= withoutVolume;
  }
  // Two authors read and no word of the title: their books are proposed, as a question.
  if (titleFit === 0 && authorsRead(record, read, loose)) name = Math.max(name, AUTHORS_ONLY);
  return name;
}

/** The publisher of the record is one of the words read on the spine, or the publisher named on it. */
const publisherOnSpine = (spine: DetectedSpine, record: CatalogueRecord) => {
  const printed = [...tokensOf(readText(spine)), ...tokensOf(spine.publisher)];
  return keywords(record.publisher).some((word) => word.length >= 4 && printed.some((other) => sameWord(word, other)));
};

/** How well a record fits the spine, from 0 to about 1.2 (loose matching: a question is better than a miss). */
export function scoreRecord(spine: DetectedSpine, record: CatalogueRecord): number {
  const read = tokensOf(readText(spine));
  const volumeMatches = record.volume !== undefined && volumesRead(spine).includes(record.volume);
  const everything = everythingIn(record);
  // The publisher named on the spine only picks the edition.
  const onSpine = [...read, ...tokensOf(spine.publisher)].filter((token) => PUBLISHERS.has(token));

  let score = nameFit(spine, record, true) * (0.6 + 0.4 * explained(spine, record, true));
  if (volumeMatches) score += 0.1;
  if (publisherOnSpine(spine, record)) score += 0.1;
  if (onSpine.length > 0 && !onSpine.some((token) => everything.includes(token))) score -= 0.1;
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
    publisherOnSpine(spine, record)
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
  // The sure check reads the spine strictly: a cut, glued or rough word is only proposed, for the user to confirm.
  const strictName = nameFit(spine, first, false) >= SURE_SCORE;
  const sure =
    enoughText && volumeKnown && strictName && isConfirmed(spine, first) && explained(spine, first) >= MIN_EXPLAINED && !first.needsCheck && first.score >= SURE_SCORE && (!second || first.score - second.score >= SURE_MARGIN);
  return { confidence: sure ? "sure" : "unsure", candidates };
}

/** What the pool alone can say: "sure" only when the pool holds every edition of the series. */
function fromPool(spine: DetectedSpine, pool: CatalogueRecord[], complete: boolean): ShelfMatch {
  const match = rank(spine, pool);
  return complete || match.confidence !== "sure" ? match : { ...match, confidence: "unsure" };
}

/* ------------------------------------------------------------------ catalogues */

const abortError = () => new DOMException("The search was aborted.", "AbortError");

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

/** One BnF answer: its records, how many records it holds, and how many the catalogue has for the query. */
interface BnfPage {
  records: CatalogueRecord[];
  /** Records in the answer, with or without a usable ISBN. */
  fetched: number;
  total?: number;
}

/** Maps a BnF UNIMARC answer to records; the ones without a valid ISBN are left out. */
export function parseBnfRecords(xml: string): CatalogueRecord[] {
  return parseBnfPage(xml).records;
}

function parseBnfPage(xml: string): BnfPage {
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

const openLibraryUrl = (query: string) => {
  // Without the `key` fields, Open Library answers with empty editions.
  const fields = "key,title,author_name,isbn,publisher,language,editions,editions.key,editions.title,editions.isbn,editions.publisher,editions.language";
  return `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&fields=${fields}&lang=fr&limit=10`;
};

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
function openLibraryRecords(docs: OpenLibraryDoc[], query: string): CatalogueRecord[] {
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

/* ------------------------------------------------------------------ search */

const allWords = (words: string[]) => `(bib.anywhere all "${words.join(" ")}")`;

/** Every pair of the longest words: still finds the book when some of the words were misread. */
function anyPair(words: string[]): string {
  const longest = [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 5);
  return longest.flatMap((a, i) => longest.slice(i + 1).map((b) => allWords([a, b]))).join(" or ");
}

/** The words searched for a title: numbers apart, publishers left out when a name is left. Series and author count too. */
function searchWords(title: string, spine: DetectedSpine): string[] {
  const read = [...new Set(tokensOf([title, spine.series, spine.author].filter(Boolean).join(" ")))].filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  const letters = read.filter((t) => !isVolumeNumber(t));
  const named = letters.filter((t) => !PUBLISHERS.has(t));
  return (named.length > 0 ? named : letters).slice(0, 8);
}

type Search = (cql: string, limit: number) => Promise<CatalogueRecord[]>;

const byLength = (a: string, b: string) => b.length - a.length;

/** A word of 6+ letters cut in two words of 3+ letters: the catalogue indexes "Hoka Hey", not "hokahey". */
const splitsOf = (word: string): string[][] =>
  word.length >= 6 ? Array.from({ length: word.length - 5 }, (_, i) => [word.slice(0, i + 3), word.slice(i + 3)]) : [];

/**
 * Queries for the spellings the catalogue may not know, one request each: glued words split in two, short words
 * cut ("JER" for "Jeremiah" as "jer*"), a publisher misspelt ("glonat" for "Glénat") with each other word.
 */
function variantQueries(words: string[]): string[] {
  const named = words.filter((word) => !isVolumeNumber(word));
  const queries: string[] = [];

  const split = named
    .filter((word) => word.length >= 6)
    .sort(byLength)
    .slice(0, 2)
    .flatMap((word) => {
      const others = named.filter((other) => other !== word).sort(byLength).slice(0, 2);
      return splitsOf(word).map(([a, b]) => allWords([a, b, ...others]));
    });
  if (split.length > 0) queries.push(split.join(" or "));

  const longs = named.filter((word) => word.length >= 4).sort(byLength).slice(0, 3);
  const shorts = named.filter((word) => word.length === 3).slice(0, 2);
  const cut = longs.flatMap((long) => shorts.map((short) => allWords([long, `${short}*`])));
  if (cut.length > 0) queries.push(cut.join(" or "));

  const fixed = named.flatMap((word) => {
    const publisher = [...PUBLISHERS].find((name) => word.length >= 5 && word !== name && editSimilarity(word, name) >= 0.8);
    return publisher ? [{ word, publisher }] : [];
  })[0];
  if (fixed) {
    const others = named.filter((word) => word !== fixed.word).sort(byLength).slice(0, 4);
    if (others.length > 0) queries.push(others.map((other) => allWords([fixed.publisher, other])).join(" or "));
  }
  return queries;
}

/** Runs the steps of findCandidates: whole text, pairs of words, spelling variants, Open Library, then the other titles. */
async function thoroughSearch(spine: DetectedSpine, bnf: Search, openLibrary: (query: string) => Promise<CatalogueRecord[]>, signal?: AbortSignal): Promise<ShelfMatch> {
  let best: ShelfMatch = { confidence: "none", candidates: [] };
  let failure: unknown;
  let extra = 0;

  for (const title of [spine.title, ...(spine.alternatives ?? [])]) {
    const attempt = { ...spine, title };
    const words = searchWords(title, spine);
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
    if (volume.length > 0 && (await search(() => bnf(`bib.title all "${[...words, ...volume].join(" ")}"`, 50)))) return match;
    if (match.confidence === "none" && (await search(() => bnf(allWords([...words, ...volume]), 20)))) return match;
    if (words.length >= 2 && match.confidence === "none") {
      // Two words leave no pair to spare: either one, but in the title.
      const cql = words.length >= 3 ? anyPair(words) : words.map((word) => `(bib.title all "${word}")`).join(" or ");
      if (await search(() => bnf(cql, 50))) return match;
    }
    // Nothing convincing yet: the spellings the catalogue may not know, within the extra requests of the spine.
    for (const query of variantQueries(words)) {
      if ((match.candidates[0]?.score ?? 0) >= SURE_SCORE || extra >= EXTRA_REQUESTS) break;
      extra += 1;
      if (await search(() => bnf(query, 50))) return match;
    }
    // Several good French editions: asking another catalogue would only add noise to the choice.
    if ((match.candidates[0]?.score ?? 0) < SURE_SCORE) {
      const articles = tokensOf(title).filter((t) => ENGLISH_WORDS.has(t));
      const query = [...articles, ...words, spine.hint, ...volume].filter(Boolean).join(" ");
      if (await search(() => openLibrary(query))) return match;
    }
    if ((match.candidates[0]?.score ?? 0) > (best.candidates[0]?.score ?? 0)) best = match;
    if (best.candidates.length > 0) break;
  }

  if (best.candidates.length === 0 && failure) throw failure;
  return best;
}

export interface ShelfSearcher {
  /** Tells the searcher which texts were read so far; can be called after every spine. */
  learn(texts: string[]): void;
  /** Known series, then ONE BnF request. Good enough for most spines. */
  quick(spine: DetectedSpine): Promise<ShelfMatch>;
  /** Everything else (pairs of words, Open Library, alternatives), for what `quick` did not settle. */
  thorough(spine: DetectedSpine): Promise<ShelfMatch>;
}

/** Runs at most `max` tasks at once; the others wait in line. */
export type Gate = <T>(task: () => Promise<T>) => Promise<T>;
function gate(max: number): Gate {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running < max) running++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      // The slot goes straight to the next task in line.
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

/**
 * The catalogue limits, shared by every searcher that should count together: photos read at the same time must
 * not add up to more requests than one scan makes. A stopped scan gives its slots back like any other task.
 */
export interface CatalogueGates {
  bnf: Gate;
  openLibrary: Gate;
}
export function createCatalogueGates(): CatalogueGates {
  return { bnf: gate(BNF_PARALLEL), openLibrary: gate(OPEN_LIBRARY_PARALLEL) };
}

/** Waits for `work` for at most `ms`: undefined when it is late. The work itself is not stopped. */
function within<T>(work: Promise<T>, ms: number): Promise<{ value: T } | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve({ value });
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/** A series query answered: its records, and whether they are all of them. */
interface SeriesResult {
  records: CatalogueRecord[];
  complete: boolean;
}

interface SeriesRequest {
  words: string[];
  /** Settles once the answer is in or the request failed: never rejects. */
  ready: Promise<void>;
  /** Undefined until the answer is in, and when the request failed. */
  answer?: SeriesResult;
}

/** A series request concerns a spine when one of its words is read on that spine. */
const concerns = (request: SeriesRequest, spine: DetectedSpine) => {
  const own = tokensOf(readText(spine));
  return request.words.some((word) => own.some((token) => sameWord(word, token)));
};

/**
 * One scan's catalogue access. Identical requests are asked once, at most four BnF requests run at once, and
 * words that come up on several spines start a series request while the scan is still going.
 */
export function createShelfSearcher(signal?: AbortSignal, gates: CatalogueGates = createCatalogueGates()): ShelfSearcher {
  const cache = new Map<string, Promise<unknown>>();
  const bnfGate = gates.bnf;
  const openLibraryGate = gates.openLibrary;
  const texts = new Set<string>();
  const covered = new Set<string>();
  const series: SeriesRequest[] = [];

  const stopped = new Promise<never>((_, reject) => {
    if (signal?.aborted) reject(abortError());
    else signal?.addEventListener("abort", () => reject(abortError()), { once: true });
  });
  // Nobody may be waiting on it when the scan is aborted: that must not be an unhandled rejection.
  stopped.catch(() => undefined);
  /** Rejects with an AbortError as soon as the scan is aborted, whatever the requests still do. */
  const interruptible = <T>(work: Promise<T>): Promise<T> => Promise.race([work, stopped]);

  /** One request per URL for this scan. A failed one is dropped, so that it can be asked again. */
  function once<T>(url: string, run: Gate, load: () => Promise<T>): Promise<T> {
    const known = cache.get(url);
    if (known) return known as Promise<T>;
    const pending = run(async () => {
      if (signal?.aborted) throw abortError();
      return load();
    });
    cache.set(url, pending);
    // Also marks a failure as handled: a background request may have nobody waiting for it.
    pending.catch(() => {
      if (cache.get(url) === pending) cache.delete(url);
    });
    return pending;
  }

  const bnfPage = (cql: string, limit: number, start = 1) => {
    const url =
      `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=${encodeURIComponent(cql)}` +
      `&recordSchema=unimarcxchange&maximumRecords=${limit}` +
      (start > 1 ? `&startRecord=${start}` : "");
    return once(url, bnfGate, async () => parseBnfPage(await (await get(url, signal)).text()));
  };

  const openLibrary = (query: string) => {
    const url = openLibraryUrl(query);
    return once(url, openLibraryGate, async () => {
      const { docs = [] } = (await (await get(url, signal)).json()) as { docs?: OpenLibraryDoc[] };
      return openLibraryRecords(docs, query);
    });
  };

  /** Reads a series query page by page; the next page only when the answer so far is not everything. */
  async function loadSeries(cql: string): Promise<SeriesResult> {
    const records: CatalogueRecord[] = [];
    let fetched = 0;
    let total: number | undefined;
    for (let page = 0; page < SERIES_PAGES; page++) {
      const answer = await bnfPage(cql, PAGE_SIZE, fetched + 1);
      records.push(...answer.records);
      fetched += answer.fetched;
      total = answer.total;
      if (answer.fetched === 0 || total === undefined || fetched >= total) break;
    }
    return { records, complete: total !== undefined && fetched >= total };
  }

  const startSeries = (words: string[]) => {
    const cql = allWords(words);
    const request: SeriesRequest = { words, ready: Promise.resolve() };
    request.ready = loadSeries(cql).then(
      (answer) => {
        request.answer = answer;
      },
      // A failed series only means the pool stays empty.
      () => undefined
    );
    series.push(request);
    for (const word of words) covered.add(word);
  };

  async function quickSearch(spine: DetectedSpine): Promise<ShelfMatch> {
    const relevant = series.filter((request) => concerns(request, spine));
    const waited = await within(Promise.all(relevant.map((request) => request.ready)), QUICK_WAIT_MS);
    const pool = relevant.flatMap((request) => request.answer?.records ?? []);
    if (!waited) return fromPool(spine, pool, false);
    const complete = relevant.length > 0 && relevant.every((request) => request.answer?.complete === true);
    // A complete pool holds every edition of the series, so a sure match there needs no other request.
    if (complete) {
      const alone = rank(spine, pool);
      if (alone.confidence === "sure") return alone;
    }

    const words = searchWords(spine.title, spine);
    if (words.length === 0) return fromPool(spine, pool, complete);
    // The same queries as the first steps of thoroughSearch, so thorough() reuses this answer.
    const hasVolume = spine.volume !== undefined;
    const cql = hasVolume ? `bib.title all "${[...words, String(spine.volume)].join(" ")}"` : allWords(words);

    let answer: BnfPage;
    try {
      const reply = await within(bnfPage(cql, hasVolume ? 50 : 20), QUICK_WAIT_MS);
      if (!reply) return fromPool(spine, pool, complete);
      answer = reply.value;
    } catch (error) {
      if (signal?.aborted) throw error;
      // A failed catalogue only matters when nothing else is known.
      const known = fromPool(spine, pool, complete);
      if (known.candidates.length > 0) return known;
      throw error;
    }
    if (answer.records.length === 0) return fromPool(spine, pool, complete);
    return rank(spine, [...pool, ...answer.records]);
  }

  return {
    learn(read) {
      for (const text of read) texts.add(text);
      const lists = [...texts].map((text) => new Set(tokensOf(text)));
      const count = new Map<string, number>();
      for (const words of lists) for (const word of words) if (isSeriesWord(word)) count.set(word, (count.get(word) ?? 0) + 1);
      const known = [...count]
        .filter(([, n]) => n >= SERIES_TEXTS)
        .sort((a, b) => b[1] - a[1])
        .map(([word]) => word);
      // Words that come up together, most common first: "jeremiah hermann". One word alone matches far too many
      // records ("lyon"), or takes the BnF longer than all the single searches it would save.
      for (const [i, first] of known.slice(0, SERIES_WORDS).entries()) {
        for (const second of known.slice(i + 1, SERIES_WORDS)) {
          if (series.length >= SERIES_REQUESTS) return;
          if (covered.has(first) || covered.has(second)) continue;
          if (lists.filter((words) => words.has(first) && words.has(second)).length >= SERIES_TEXTS) startSeries([first, second]);
        }
      }
    },
    quick: (spine) => interruptible(quickSearch(spine)),
    thorough: (spine) =>
      interruptible(thoroughSearch(spine, (cql, limit) => bnfPage(cql, limit).then((page) => page.records), openLibrary, signal)),
  };
}

/**
 * Catalogue candidates for a spine, best first. Throws when a catalogue failed and nothing was found, so the
 * caller can tell "unknown" from "offline".
 */
export async function findCandidates(spine: DetectedSpine, signal?: AbortSignal): Promise<ShelfMatch> {
  return createShelfSearcher(signal).thorough(spine);
}
