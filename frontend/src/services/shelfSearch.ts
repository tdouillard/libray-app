import { editSimilarity } from "./shelfAnalysis";
import { CatalogueError } from "./catalogueError";
import { cachedPage, keepPage } from "./catalogueCache";
import { createCatalogueGates, type CatalogueGates, type Gate } from "./catalogueGate";
import { LONG_TIMEOUT_MS, TIMEOUT_MS, abortError, bnfUrl, get, isOverload, openLibraryRecords, openLibraryUrl, parseBnfPage, waitOf, type BnfPage, type OpenLibraryDoc } from "./shelfCatalogue";
import type { Candidate, CatalogueRecord, DetectedSpine, ShelfMatch } from "./shelfMatchTypes";
import { LIKELY_FIT, LIKELY_SCORE, MAX_CANDIDATES, SURE_SCORE, booksBy, explained, fromPool, nameFit, rank, unanswered } from "./shelfRank";
import { createScanTimer, type ScanTimer } from "./scanTimer";
import { findAuthors } from "./sources/idref";
import { isEnabled, sourcesReady } from "./sources/registry";
import { ENGLISH_WORDS, PUBLISHERS, STOPWORDS, isSeriesWord, isVolumeNumber, keywords, partRead, readText, sameWord, tokensOf, volumesRead, withPlausibleVolume } from "./shelfText";

export type { Candidate, CatalogueRecord, DetectedSpine, ShelfMatch } from "./shelfMatchTypes";
export { parseBnfRecords } from "./shelfCatalogue";
export { isGoodChoice, scoreRecord } from "./shelfRank";
export { looksLikeTitle, spineLabel } from "./shelfText";
export { createCatalogueGates, type CatalogueGates, type Gate } from "./catalogueGate";

/**
 * Turns the text read on a spine into catalogue candidates. The BnF comes first (the library is mostly French),
 * Open Library is only asked when the BnF has no convincing answer. A spine mixes title, series, author,
 * publisher and volume in any order and with misread letters, so records are ranked here, not by the catalogues.
 */

/** One BnF answer holds up to this many records (1000 were accepted, 135 came back whole). */
const PAGE_SIZE = 200;
/** A request for this many records or more takes the longer timeout: it really takes about 20 seconds. */
const LONG_REQUEST = 100;
/** A series answer is read page by page, at most this many pages: the pool stays incomplete beyond. */
const SERIES_PAGES = 3;
/** A word on this many different texts is probably a series or an author. */
const SERIES_TEXTS = 3;
const SERIES_REQUESTS = 4;
/** The most common words that are compared two by two. */
const SERIES_WORDS = 8;
/** quick() stops waiting for a BnF answer after this long; the request itself goes on and is cached. */
const QUICK_WAIT_MS = 8000;
/** Quick searches and series are asked first (0); thorough searches wait behind them (1). */
const THOROUGH_PRIORITY = 1;
/** The steps after the first request of a spine (spellings, truncated words, the author's books) wait behind every first request. */
const EXTRA_PRIORITY = 2;
const OPEN_LIBRARY_PRIORITY = THOROUGH_PRIORITY;
/** Extra BnF requests per spine, spent on spellings the catalogue may not know, when nothing convincing was found. */
const EXTRA_REQUESTS = 3;
/** The requests of the steps of one spine (its quick search not counted): a spine that is still unsure after them is given up. */
const SPINE_STEPS = 6;

export const allWords = (words: string[]) => `(bib.anywhere all "${words.join(" ")}")`;

/** "sure" and "likely" both settle a spine: the app selects the first candidate ("likely" says so, the user can change it). */
const settled = (match: ShelfMatch) => match.confidence === "sure" || match.confidence === "likely";
const topScore = (match: ShelfMatch) => match.candidates[0]?.score ?? 0;
/** The better of two matches: an early answer never replaces a better one found before. */
const better = (a: ShelfMatch, b: ShelfMatch) => (topScore(a) >= topScore(b) ? a : b);

/** Every pair of the longest words: still finds the book when some of the words were misread. */
function anyPair(words: string[]): string {
  const longest = [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 5);
  return longest.flatMap((a, i) => longest.slice(i + 1).map((b) => allWords([a, b]))).join(" or ");
}

/** Two or more words: a pair of them, or each word in the title when there are only two. */
const pairQuery = (words: string[]) => (words.length >= 3 ? anyPair(words) : words.map((word) => `(bib.title all "${word}")`).join(" or "));

/**
 * The words searched for a title, publishers left out when a name is left. A number of 3+ digits can be part of
 * the title ("KM. 357", "1984"): it is kept, unless it is the volume of the spine. Series and author count too.
 * `numbers` false gives the same words without any number: asked when the numbers find nothing.
 */
function searchWords(title: string, spine: DetectedSpine, numbers = true): string[] {
  const read = [...new Set(tokensOf([title, spine.series, spine.author].filter(Boolean).join(" ")))].filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  const isNumber = (token: string) => /^\d+$/.test(token);
  const words = read.filter((t) => !isNumber(t) || (numbers && t !== String(spine.volume)));
  const letters = words.filter((t) => !isNumber(t));
  const named = letters.filter((t) => !PUBLISHERS.has(t));
  const core = named.length > 0 ? named : letters;
  return words.filter((t) => isNumber(t) || core.includes(t)).slice(0, 8);
}

/**
 * Two or three words that read as a name ("ANNA STUART"): every word is letters, none a publisher or a stopword.
 * Undefined for a title ("Le Perche" has one word left, "Dragon Ball 12" a number).
 */
function nameWords(spine: DetectedSpine): string[] | undefined {
  const words = [...new Set(tokensOf([spine.title, spine.series, spine.author].filter(Boolean).join(" ")).filter((t) => !STOPWORDS.has(t)))];
  if (words.length < 2 || words.length > 3) return undefined;
  return words.every((word) => /^[a-z]{3,}$/.test(word) && !PUBLISHERS.has(word)) ? words : undefined;
}

/** A request asked for one step: its answer, and `drop` for when the step turns out not to be needed. */
export interface Asked<T> {
  promise: Promise<T>;
  /** Gives the request up: when no step wants it any more and it still waits for a slot, it is never sent. */
  drop: () => void;
}

const mapAsked = <T, U>(asked: Asked<T>, map: (value: T) => U): Asked<U> => ({ promise: asked.promise.then(map), drop: asked.drop });

/** A request that is not sent (its source is switched off): it answers `empty` at once. */
const notAsked = <T>(empty: T): Asked<T> => ({ promise: Promise.resolve(empty), drop: () => undefined });

type Search = (cql: string, limit: number, start?: number) => Asked<CatalogueRecord[]>;

/** Several requests of one step, answered together: their records, in the order of the requests. A failed one is left out unless all fail. */
function joinAsked(requests: Asked<CatalogueRecord[]>[]): Asked<CatalogueRecord[]> {
  return {
    promise: Promise.allSettled(requests.map((request) => request.promise)).then((results) => {
      const answered = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
      if (answered.length === 0) throw (results[0] as PromiseRejectedResult).reason;
      return answered.flat();
    }),
    drop: () => requests.forEach((request) => request.drop()),
  };
}

/** The one word of the text, when it is a word of letters: a number ("357") is not a title. */
const loneWord = (words: string[]) => (words.length === 1 && /^[a-z]{3,}$/.test(words[0]) ? words[0] : undefined);

/**
 * One word alone is a title ("LABYRINTHES"): the title index, its first two pages of 50 asked together. The anywhere
 * index buries the books (the novel of the word is on the second page); a page of 100 takes twice as long.
 */
const titlePages = (word: string, bnf: Search): Asked<CatalogueRecord[]> => {
  const cql = `bib.title all "${word}"`;
  return joinAsked([bnf(cql, 50, 1), bnf(cql, 50, 51)]);
};

const byLength = (a: string, b: string) => b.length - a.length;

/** Up to this many words, each one is tried as the author. */
const SHORT_TEXT = 6;
/**
 * The title and the author asked together. The spine does not say which words are the author, so one request holds
 * every split, joined with "or": the author is the first or the last word (or two), or any one word of a short text,
 * the title the longest four other words, or only the longest two, since OCR cuts or mangles some words of a name.
 */
export function titleAuthorQuery(words: string[]): string | undefined {
  const clauses = new Set<string>();
  for (const author of [words.slice(0, 1), words.slice(0, 2), words.slice(-1), words.slice(-2), ...(words.length <= SHORT_TEXT ? words.map((word) => [word]) : [])]) {
    const rest = words.filter((word) => !author.includes(word));
    if (author.length === 0 || rest.length === 0) continue;
    const longest = [...rest].sort(byLength);
    for (const title of [longest.slice(0, 4), longest.slice(0, 2)]) {
      clauses.add(`(bib.title all "${title.join(" ")}" and bib.author all "${author.join(" ")}")`);
    }
  }
  return clauses.size > 0 ? [...clauses].join(" or ") : undefined;
}

/** The most words one tolerant query holds: the longest ones, so that the query stays selective. */
const TOLERANT_WORDS = 6;

/**
 * One word misspelt ("frank" for "Franck"): every word but one, joined with "or", so that the book is found from
 * the others. Two words: each one alone, in the title or the author. Undefined when there is one word or none.
 */
export function tolerantQuery(words: string[]): string | undefined {
  const unique = [...new Set(words)].sort(byLength).slice(0, TOLERANT_WORDS);
  if (unique.length < 2) return undefined;
  if (unique.length === 2) return unique.map((word) => `(bib.title all "${word}" or bib.author all "${word}")`).join(" or ");
  return unique.map((_, i) => allWords(unique.filter((_, j) => j !== i))).join(" or ");
}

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

/**
 * Truncated words, all of them ANDed in the title index: the end of a long word is cut ("belles" read "belle", the
 * plural and the end of "dessinée" differ), a short one is a beginning ("plu*" for "plus"). A four-letter word is left
 * out: a cut beginning ("ches" of "planches") matches nothing. Four words at most. Undefined with fewer than two.
 */
function truncatedQuery(words: string[]): string | undefined {
  const named = [...new Set(words.filter((word) => !isVolumeNumber(word)))];
  const truncated = named
    .filter((word) => word.length === 3 || word.length >= 5)
    .sort(byLength)
    .slice(0, 4)
    .map((word) => (word.length === 3 ? `${word}*` : `${word.slice(0, -1)}*`));
  return truncated.length >= 2 ? `(bib.title all "${truncated.join(" ")}")` : undefined;
}

/** A tolerant title query needs this many words: with fewer, the words left find anything. */
const TITLE_WORDS = 4;
/**
 * A title with one word misread ("les 50 vovages à faire dans sa vie"): every word but one, in the title index only,
 * which is far more selective than anywhere (33 records instead of 21 636). The short numbers count here.
 */
function titleButOneQuery(title: string): string | undefined {
  const words = [...new Set(tokensOf(title))].filter((word) => (word.length >= 3 && !STOPWORDS.has(word) && !PUBLISHERS.has(word)) || /^\d{2}$/.test(word));
  if (words.length < TITLE_WORDS || words.length > TITLE_WORDS * 2) return undefined;
  return words.map((_, i) => `(bib.title all "${words.filter((_, j) => j !== i).join(" ")}")`).join(" or ");
}

/** The first name and the surname of the author read as one word ("mathieubablet"): the longest word, cut in two. */
function gluedAuthorQuery(words: string[]): string | undefined {
  const [longest] = words.filter((word) => /^[a-z]{10,}$/.test(word)).sort(byLength);
  if (!longest) return undefined;
  return splitsOf(longest)
    .filter((parts) => parts.every((part) => part.length >= 4))
    .map((parts) => `(bib.author all "${parts.join(" ")}")`)
    .join(" or ");
}

interface ThoroughInput {
  bnf: Search;
  /** The BnF at a lower priority: the spellings, the truncated words, the author's books. */
  bnfExtra: Search;
  openLibrary: (query: string) => Asked<CatalogueRecord[]>;
  /** The names of the authority file close to a text (IdRef): one request per text, shared by the scan. */
  authors: (name: string) => Asked<string[]>;
  /** Records of the series requests that concern the spine, and whether they are every edition of their series. */
  pool: CatalogueRecord[];
  complete: boolean;
  /** A settled match names its series: the series joins the requests of the scan, for the other spines. */
  confirmSeries: (series: string) => void;
  timer: ScanTimer;
}

/** The authority file is asked for at most this many spans of a spine: each one is a request of about two seconds. */
const IDREF_SPANS = 2;
/** A match that explains this much of the text (strictly read) stays first when the author is asked: a surname alone does not. */
const KEPT_EXPLAINED = 0.8;
/** The authority file answers in 2 to 3 seconds: a scan waits no longer than this, its end must not hang on it. */
const IDREF_TIMEOUT_MS = 6000;
/** After this many answers that came too late, the scan stops asking the authority file. */
const IDREF_LATE = 2;
/** The closest names of the authority file that are looked for, per span: their books are asked too. */
const NAMES_PER_SPAN = 2;

/** A span of a spine that may be the name of an author, and the other words of the text beside it. */
interface NameSpan {
  name: string[];
  rest: string[];
}

/**
 * The spans that may be a name: the whole text when it has two words, else its first and last two words ("FRANCK
 * THILIEZ PUZZLE": the name is the first two; "PUZZLE THILIEZ FRANCK": the last two). Publishers, numbers and short
 * words are left out, so a spine with no name gives none.
 */
function nameSpans(spine: DetectedSpine): NameSpan[] {
  const words = [...new Set(tokensOf([spine.title, spine.series, spine.author].filter(Boolean).join(" ")))].filter(
    (word) => !STOPWORDS.has(word) && !PUBLISHERS.has(word) && /^[a-z]{3,}$/.test(word)
  );
  if (words.length < 2) return [];
  const spans = words.length === 2 ? [words] : [words.slice(0, 2), words.slice(-2)];
  return spans.slice(0, IDREF_SPANS).map((name) => ({ name, rest: words.filter((word) => !name.includes(word)) }));
}

interface AuthorInput {
  bnf: Search;
  authors: (name: string) => Asked<string[]>;
  pool: CatalogueRecord[];
  timer: ScanTimer;
  /** Keeps the failure of a request that the search reports when nothing at all is found. */
  failed: (error: unknown) => void;
}

/**
 * Nothing convincing, and the spine may misspell an author's name ("VALERIE PERRN"): the authority file gives the
 * name. With other words left, they are asked with the name and the books are ranked with the author corrected: a
 * correction is never sure, and likely only when the title is also well read. With no word left, the books of the
 * author are offered as a question. The matches that already read the title are kept first, when they explain the
 * text (a book titled "Valérie" does not explain "VALERIE PERRN").
 */
async function byAuthor(spine: DetectedSpine, best: ShelfMatch, { bnf, authors, pool, timer, failed }: AuthorInput, signal?: AbortSignal): Promise<ShelfMatch | undefined> {
  const spans = nameSpans(spine);
  const raw = nameWords(spine);
  if (spans.length === 0 && !raw) return undefined;

  /** A request that fails gives nothing; an aborted scan still stops. */
  const guard = <T>(work: Promise<T>, empty: T): Promise<T> =>
    work.catch((error: unknown) => {
      if (signal?.aborted) throw error;
      failed(error);
      return empty;
    });
  const written = new Map<string, Promise<CatalogueRecord[]>>();
  const authorBooks = (words: string[]) => {
    const cql = `bib.author all "${words.join(" ")}"`;
    if (!written.has(cql)) written.set(cql, guard(bnf(cql, 50).promise, []));
    return written.get(cql) ?? Promise.resolve([]);
  };

  const found = await Promise.all(spans.map(async (span) => ({ ...span, names: await guard(authors(span.name.join(" ")).promise, []) })));
  // The matches that explain the text stay first ("NATATION ... CE RÉVE D'OR" is the book with the subtitle); those that
  // only share a word come after the books of the author ("Valérie par Valérie" is not "VALERIE PERRN").
  const explains = (candidate: Candidate) => explained(spine, candidate, false) >= KEPT_EXPLAINED;
  const kept = best.candidates.filter(explains);
  const others = best.candidates.filter((candidate) => !explains(candidate));

  // The closest names of the authority file, the first two: "Perain" is closer than "Perrin" for "PEROIN".
  // The first name of a span is the closest one: its books are asked only when the title search finds nothing at all.
  const readings = found.flatMap(({ rest, names }) => names.slice(0, NAMES_PER_SPAN).map((author, index) => ({ rest, author, first: index === 0 })));
  const outcomes = await Promise.all(
    readings.map(async ({ rest, author, first }) => {
      const words = tokensOf(author);
      if (rest.length === 0) return { list: booksBy(spine, words, await authorBooks(words)), likely: undefined };
      const records = await guard(bnf(allWords([...rest, ...words]), 20).promise, []);
      const corrected: DetectedSpine = { ...spine, title: rest.join(" "), author, series: undefined };
      const match = timer.timeSync("rank", () => rank(corrected, [...pool, ...records]));
      const top = match.candidates[0];
      // A correction is never sure; it is likely only when the title is read well too. When neither the spine nor the
      // corrected title finds a book, the books of the author are a question too, the ones closest to the rest first.
      const titled = top !== undefined && nameFit(corrected, top, true) >= LIKELY_FIT;
      const books = first && best.candidates.length === 0 && match.candidates.length === 0 ? booksBy(spine, words, await authorBooks(words)) : [];
      return { list: [...match.candidates, ...books], likely: settled(match) && titled ? match : undefined };
    })
  );

  const likely = outcomes.find((outcome) => outcome.likely)?.likely;
  if (likely) return { confidence: "likely", candidates: likely.candidates };

  // The name of the raw words too, as it was asked before the authority file (the same request when they are equal).
  const rawBooks = raw ? booksBy(spine, raw, await authorBooks(raw)) : [];
  const seen = new Set<string>();
  const list = [...kept, ...outcomes.flatMap((outcome) => outcome.list), ...rawBooks, ...others].filter((candidate) => {
    if (seen.has(candidate.isbn)) return false;
    seen.add(candidate.isbn);
    return true;
  });
  return list.length > 0 ? { confidence: "unsure", candidates: list.slice(0, MAX_CANDIDATES) } : undefined;
}

/**
 * Runs the steps of findCandidates: the series pool, whole text, title and author together, pairs of words,
 * spelling variants, the whole series, Open Library, then the other titles. A match that is settled ("sure" or
 * "likely") ends the search, and the best match found so far is never lost.
 *
 * A step's request is made when the search reaches the step and the step is still needed: a request that the match
 * no longer needs is never sent. The spellings, the truncated words and the author's books ask the BnF at a lower
 * priority (EXTRA_PRIORITY), so that every spine gets its first requests before any spine gets its extras.
 */
async function thoroughSearch(spine: DetectedSpine, { bnf, bnfExtra, openLibrary, authors, pool, complete, confirmSeries, timer }: ThoroughInput, signal?: AbortSignal): Promise<ShelfMatch> {
  const known = timer.timeSync("rank", () => fromPool(spine, pool, complete));
  if (settled(known)) return known;

  let best: ShelfMatch = { confidence: "none", candidates: [] };
  let failure: unknown;
  /** Spelling requests of the spine so far (EXTRA_REQUESTS at most). */
  let extra = 0;
  /** Requests the steps of the spine made (SPINE_STEPS at most): the first request of the spine is not one of them. */
  let asked = 0;
  let widened = false;
  /** A match that the first request of the spine settles costs one request: only the ones found later confirm their series. */
  const settle = (match: ShelfMatch) => {
    const series = match.candidates[0]?.series;
    if (settled(match) && asked > 1 && series) confirmSeries(series);
    return better(match, best);
  };

  for (const title of [spine.title, ...(spine.alternatives ?? [])]) {
    const attempt = { ...spine, title };
    const numbered = searchWords(title, spine);
    if (numbered.length === 0) continue;
    let words = numbered;

    const records: CatalogueRecord[] = [...pool];
    let match = timer.timeSync("rank", () => rank(attempt, records));
    const convincing = () => topScore(match) >= SURE_SCORE;

    /**
     * One step: its request is made only when `needed` now, and only while the spine has steps left (`last`: one of
     * the last chance steps, not counted in that limit: Open Library, the truncated words). Its answer is ranked.
     * True when the match is then settled.
     */
    const step = async (name: string, needed: boolean, request: () => Asked<CatalogueRecord[]>, last = false): Promise<boolean> => {
      if (!needed || (!last && asked >= SPINE_STEPS)) return false;
      if (!last) asked += 1;
      const started = timer.now();
      const outcome = await request().promise.then(
        (found) => ({ records: found }),
        (error: unknown) => ({ error })
      );
      if ("error" in outcome) {
        if (signal?.aborted) throw outcome.error;
        failure = outcome.error;
      } else {
        records.push(...outcome.records);
        match = timer.timeSync("rank", () => rank(attempt, records));
      }
      const hit = settled(match);
      timer.add(`step.${name}`, timer.now() - started, hit);
      return hit;
    };

    // "Dragon Ball 12" also appears in hundreds of notes and summaries: look in the titles first.
    const volume = spine.volume === undefined ? [] : [String(spine.volume)];
    const titled = `bib.title all "${[...words, ...volume].join(" ")}"`;
    const whole = allWords([...words, ...volume]);
    // The first request is the one quick asked already: the cache answers it, the others wait for its answer.
    if (volume.length > 0 && (await step("titled", true, () => bnf(titled, 50)))) return settle(match);
    const lone = volume.length === 0 ? loneWord(words) : undefined;
    if (volume.length === 0 && !convincing() && (await step("whole", true, () => (lone ? titlePages(lone, bnf) : bnf(whole, 20))))) return settle(match);
    if (volume.length > 0 && (await step("whole", !convincing(), () => bnf(whole, 20)))) return settle(match);

    // The number may not be part of the title ("POINTS P4883", "folio 939"): the next steps are asked without it.
    const bare = searchWords(title, spine, false);
    const differs = bare.join(" ") !== numbered.join(" ");
    // The words the steps after the unnumbered one are asked with: the words it leaves, when it changes them.
    const unnumberedWords = differs ? bare : numbered;
    const unnumbered = allWords([...unnumberedWords, ...volume]);
    // Two or more words: the author may be one of them, so the title and the author are asked in one request.
    const byTitleAndAuthor = unnumberedWords.length >= 2 ? titleAuthorQuery(unnumberedWords) : undefined;
    const articles = tokensOf(title).filter((t) => ENGLISH_WORDS.has(t));
    const openLibraryQuery = [...articles, ...unnumberedWords, spine.hint, ...volume].filter(Boolean).join(" ");

    if (differs && !convincing()) words = bare;
    if (await step("unnumbered", differs && !convincing(), () => bnf(unnumbered, 20))) return settle(match);
    if (byTitleAndAuthor && (await step("titleAuthor", !convincing(), () => bnf(byTitleAndAuthor, 50)))) return settle(match);

    // Pairs of words: nothing read yet, so the words are paired up.
    if (words.length >= 2 && (await step("pairs", unanswered(attempt, match), () => bnf(pairQuery(words), 50)))) return settle(match);

    // Spellings, in their order, each one only while the match is not settled and the spelling budget has room.
    // The tolerant query (one word may be misspelt) comes last, and only when nothing likely is found yet.
    const tolerant = tolerantQuery(words);
    const wanted = [...variantQueries(words), ...(tolerant && topScore(match) < LIKELY_SCORE ? [tolerant] : [])];
    for (const query of wanted) {
      if (convincing() || settled(match) || extra >= EXTRA_REQUESTS) break;
      extra += 1;
      // Judged while the match is not settled: a convincing wrong book ("Plus belle la série") must not hide the
      // spelling that finds the right one.
      if (await step("variant", true, () => bnfExtra(query, 50))) return settle(match);
    }

    // The series is known but not its number: the whole series is asked once, so that no volume is missing.
    const first = match.candidates[0];
    const sameSeries = match.candidates.length >= 2 && match.candidates.slice(0, 2).every((candidate) => candidate.series === first?.series);
    const seriesWords = tokensOf(first?.series).filter((t) => !STOPWORDS.has(t));
    if (!widened && seriesWords.length > 0 && (match.askVolume || ((volumesRead(spine).length === 0 || partRead(spine) !== undefined) && sameSeries) || (partRead(spine) !== undefined && first?.volume !== partRead(spine)))) {
      widened = true;
      const surname = keywords(first?.author).slice(-1)[0];
      const wholeSeries = `bib.title all "${seriesWords.join(" ")}"` + (surname ? ` and bib.author all "${surname}"` : "");
      if (await step("series", true, () => bnf(wholeSeries, 100))) return settle(match);
    }

    // Open Library only when the BnF answers nothing at all: it finds the books the BnF lacks, and the other
    // editions it adds are noise to the choice.
    if (await step("openLibrary", !convincing() && words.length > 0 && unanswered(attempt, match), () => openLibrary(openLibraryQuery), true)) return settle(match);

    // The truncated words, the title with one word misread and a glued author, last of all: one request, asked only when nothing else has settled the match.
    const lastChance = [truncatedQuery(words), titleButOneQuery(title), gluedAuthorQuery(words)].filter(Boolean).join(" or ");
    if (lastChance && !settled(match) && (await step("truncated", true, () => bnfExtra(lastChance, 50), true))) return settle(match);
    if (topScore(match) > topScore(best)) best = match;
    if (!unanswered(attempt, best)) break;
  }

  // Nothing convincing: the books of the author the spine names, when it misspells the name (see byAuthor).
  if (topScore(best) < SURE_SCORE) {
    const found = await byAuthor(spine, best, { bnf: bnfExtra, authors, pool, timer, failed: (error) => (failure = error) }, signal);
    if (found) return found;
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

/** One request of the scan, by URL: its answer, how many steps still want it, and whether it has started. */
interface Cached {
  promise: Promise<unknown>;
  holders: number;
  started: boolean;
}

/**
 * One scan's catalogue access. Identical requests are asked once, the BnF gate limits how many run at once (and
 * fewer while it is overloaded), and words that come up on several spines start a series request while the scan is
 * still going.
 */
export function createShelfSearcher(signal?: AbortSignal, gates: CatalogueGates = createCatalogueGates(), timer: ScanTimer = createScanTimer()): ShelfSearcher {
  const cache = new Map<string, Cached>();
  const bnfGate = gates.bnf;
  const openLibraryGate = gates.openLibrary;
  const texts = new Set<string>();
  const covered = new Set<string>();
  const series: SeriesRequest[] = [];
  /** Requests to the authority file that timed out in this scan. */
  let idrefLate = 0;

  // The switches are read once the rows are known (never rejects); the scan's requests wait for it.
  const ready = sourcesReady();
  const stopped = new Promise<never>((_, reject) => {
    if (signal?.aborted) reject(abortError());
    else signal?.addEventListener("abort", () => reject(abortError()), { once: true });
  });
  // Nobody may be waiting on it when the scan is aborted: that must not be an unhandled rejection.
  stopped.catch(() => undefined);
  /** Rejects with an AbortError as soon as the scan is aborted, whatever the requests still do. */
  const interruptible = <T>(work: Promise<T>): Promise<T> => Promise.race([work, stopped]);

  /**
   * One request per URL for this scan. A failed one is dropped, so that it can be asked again. Its `drop` gives it up
   * for one step: a request that nobody wants and that still waits for a slot is never sent.
   */
  function once<T>(catalogue: "bnf" | "openLibrary" | "idref", url: string, run: Gate, priority: number, load: () => Promise<T>): Asked<T> {
    const known = cache.get(url);
    let entry: Cached;
    if (known) {
      timer.add(`${catalogue}.cached`, 0);
      known.holders += 1;
      entry = known;
    } else {
      const asked = timer.now();
      entry = { promise: Promise.resolve(), holders: 1, started: false };
      const created = entry;
      created.promise = run(
        async () => {
          // Dropped by every step while it waited: never sent. Nobody awaits it, the catch below handles it.
          if (created.holders === 0) throw new Error("no step needs this request");
          created.started = true;
          timer.add(`${catalogue}.wait`, timer.now() - asked);
          if (signal?.aborted) throw abortError();
          try {
            return await load();
          } catch (error) {
            // A slow or silent catalogue slows the next requests down; a refusal to wait is retried by the gate.
            if (isOverload(error) && !waitOf(error)) run.slowDown();
            throw error;
          }
        },
        priority,
        { signal, waitFor: waitOf }
      );
      cache.set(url, created);
      // Also marks a failure as handled: a background request may have nobody waiting for it.
      created.promise.catch(() => {
        if (cache.get(url) === created) cache.delete(url);
      });
    }

    const held = entry;
    let dropped = false;
    return {
      promise: held.promise as Promise<T>,
      drop: () => {
        if (dropped) return;
        dropped = true;
        held.holders -= 1;
        if (held.holders === 0 && !held.started && cache.get(url) === held) cache.delete(url);
      },
    };
  }

  const bnfPage = (cql: string, limit: number, start = 1, priority = 0): Asked<BnfPage> => {
    // Switched off: no request, not even the shared cache.
    if (!isEnabled("bnf")) return notAsked({ records: [], fetched: 0 });
    const url = bnfUrl(cql, limit, start);
    const timeout = limit >= LONG_REQUEST ? LONG_TIMEOUT_MS : TIMEOUT_MS;
    return once("bnf", url, bnfGate, priority, async () => {
      // The shared database may hold the answer already. It keeps first pages only.
      const asked = timer.now();
      const kept = start === 1 ? await cachedPage(cql, limit, signal) : null;
      if (start === 1) timer.add("bnf.kept", timer.now() - asked, kept !== null);
      if (signal?.aborted) throw abortError();
      const body = kept ?? (await timer.time("bnf.fetch", async () => (await get(url, signal, timeout)).text()));
      const page = timer.timeSync("bnf.parse", () => parseBnfPage(body));
      if (start === 1 && kept === null) keepPage(cql, limit);
      return page;
    });
  };

  const openLibrary = (query: string): Asked<CatalogueRecord[]> => {
    if (!isEnabled("openlibrary")) return notAsked([]);
    const url = openLibraryUrl(query);
    return once("openLibrary", url, openLibraryGate, OPEN_LIBRARY_PRIORITY, async () => {
      const body = await timer.time("openLibrary.fetch", async () => (await get(url, signal)).json());
      const { docs = [] } = body as { docs?: OpenLibraryDoc[] };
      return openLibraryRecords(docs, query);
    });
  };

  /** Reads a series query page by page; the next page only when the answer so far is not everything. */
  async function loadSeries(cql: string): Promise<SeriesResult> {
    const records: CatalogueRecord[] = [];
    let fetched = 0;
    let total: number | undefined;
    for (let page = 0; page < SERIES_PAGES; page++) {
      const answer = await bnfPage(cql, PAGE_SIZE, fetched + 1).promise;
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
    request.ready = timer.time("series", () => loadSeries(cql)).then(
      (answer) => {
        request.answer = answer;
      },
      // A failed series only means the pool stays empty.
      () => undefined
    );
    series.push(request);
    for (const word of words) covered.add(word);
  };

  /** A series a settled match names: asked once, within the series limit, unless one of its words is already covered. */
  const confirmSeries = (name: string) => {
    const words = tokensOf(name).filter((t) => t.length >= 3 && !STOPWORDS.has(t)).slice(0, 3);
    if (words.length === 0 || series.length >= SERIES_REQUESTS || words.some((word) => covered.has(word))) return;
    startSeries(words);
  };

  /** The series answers that concern a spine, as far as they are in after QUICK_WAIT_MS, and whether they are all of the series. */
  async function poolOf(spine: DetectedSpine) {
    const relevant = series.filter((request) => concerns(request, spine));
    const waited = await timer.time("pool.wait", () => within(Promise.all(relevant.map((request) => request.ready)), QUICK_WAIT_MS));
    const pool = relevant.flatMap((request) => request.answer?.records ?? []);
    const complete = waited !== undefined && relevant.length > 0 && relevant.every((request) => request.answer?.complete === true);
    return { pool, complete, waited: waited !== undefined };
  }

  async function quickSearch(spine: DetectedSpine): Promise<ShelfMatch> {
    const { pool, complete, waited } = await poolOf(spine);
    if (!waited) return timer.timeSync("rank", () => fromPool(spine, pool, false));
    // A complete pool holds every edition of the series, so a settled match there needs no other request.
    if (complete) {
      const alone = timer.timeSync("rank", () => rank(spine, pool));
      if (settled(alone)) return alone;
    }

    const words = searchWords(spine.title, spine);
    if (words.length === 0) return timer.timeSync("rank", () => fromPool(spine, pool, complete));
    // The same queries as the first steps of thoroughSearch, so thorough() reuses this answer.
    const hasVolume = spine.volume !== undefined;
    const lone = hasVolume ? undefined : loneWord(words);
    const cql = hasVolume ? `bib.title all "${[...words, String(spine.volume)].join(" ")}"` : allWords(words);
    const pages = (request: Search): Asked<CatalogueRecord[]> => (lone ? titlePages(lone, request) : request(cql, hasVolume ? 50 : 20));

    let answer: { records: CatalogueRecord[] };
    try {
      const reply = await within(pages((query, limit, start) => mapAsked(bnfPage(query, limit, start), (page) => page.records)).promise, QUICK_WAIT_MS);
      if (!reply) return timer.timeSync("rank", () => fromPool(spine, pool, complete));
      answer = { records: reply.value };
    } catch (error) {
      if (signal?.aborted) throw error;
      // A failed catalogue only matters when nothing else is known.
      const known = timer.timeSync("rank", () => fromPool(spine, pool, complete));
      if (known.candidates.length > 0) return known;
      throw error;
    }
    if (answer.records.length === 0) return timer.timeSync("rank", () => fromPool(spine, pool, complete));
    return timer.timeSync("rank", () => rank(spine, [...pool, ...answer.records]));
  }

  async function thoroughFor(spine: DetectedSpine): Promise<ShelfMatch> {
    const { pool, complete } = await poolOf(spine);
    const bnf: Search = (cql, limit, start = 1) => mapAsked(bnfPage(cql, limit, start, THOROUGH_PRIORITY), (page) => page.records);
    const bnfExtra: Search = (cql, limit, start = 1) => mapAsked(bnfPage(cql, limit, start, EXTRA_PRIORITY), (page) => page.records);
    const authors = (name: string): Asked<string[]> => once("idref", `idref:${name}`, gates.idref, THOROUGH_PRIORITY, async () => {
      // The name is only a help: an answer that is late is no name, and the spine keeps what the catalogues said.
      if (idrefLate >= IDREF_LATE) return [];
      try {
        return await findAuthors(name, signal, IDREF_TIMEOUT_MS);
      } catch (error) {
        if (!(error instanceof CatalogueError && error.timeout)) throw error;
        idrefLate += 1;
        return [];
      }
    });
    return thoroughSearch(spine, { bnf, bnfExtra, openLibrary, authors, pool, complete, confirmSeries, timer }, signal);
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
    quick: (spine) => interruptible(ready.then(() => quickSearch(withPlausibleVolume(spine)))),
    thorough: (spine) => interruptible(ready.then(() => thoroughFor(withPlausibleVolume(spine)))),
  };
}

/**
 * Catalogue candidates for a spine, best first. Throws when a catalogue failed and nothing was found, so the
 * caller can tell "unknown" from "offline".
 */
export async function findCandidates(spine: DetectedSpine, signal?: AbortSignal): Promise<ShelfMatch> {
  return createShelfSearcher(signal).thorough(spine);
}
