import { editSimilarity } from "./shelfAnalysis";
import { abortError, get, openLibraryRecords, openLibraryUrl, parseBnfPage, type BnfPage, type OpenLibraryDoc } from "./shelfCatalogue";
import type { CatalogueRecord, DetectedSpine, ShelfMatch } from "./shelfMatchTypes";
import { SURE_SCORE, fromPool, rank } from "./shelfRank";
import { ENGLISH_WORDS, PUBLISHERS, STOPWORDS, isSeriesWord, isVolumeNumber, readText, sameWord, tokensOf } from "./shelfText";

export type { Candidate, CatalogueRecord, DetectedSpine, ShelfMatch } from "./shelfMatchTypes";
export { parseBnfRecords } from "./shelfCatalogue";
export { isGoodChoice, scoreRecord } from "./shelfRank";
export { looksLikeTitle, spineLabel } from "./shelfText";

/**
 * Turns the text read on a spine into catalogue candidates. The BnF comes first (the library is mostly French),
 * Open Library is only asked when the BnF has no convincing answer. A spine mixes title, series, author,
 * publisher and volume in any order and with misread letters, so records are ranked here, not by the catalogues.
 */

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
/** Extra BnF requests per spine, spent on spellings the catalogue may not know, when nothing convincing was found. */
const EXTRA_REQUESTS = 5;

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
