import { TYPED_PRIORITY, sharedCatalogueGates } from "./catalogueGate";
import { waitOf } from "./catalogueError";
import { isbn13To10, normalizeIsbn } from "./isbn";
import { LONG_TIMEOUT_MS, TIMEOUT_MS, abortError, bnfUrl, get, openLibraryRecords, openLibraryUrl, parseBnfPage, type BnfPage, type OpenLibraryDoc } from "./shelfCatalogue";
import type { Candidate, CatalogueRecord, DetectedSpine } from "./shelfMatchTypes";
import { AUTHORS_ONLY, SURE_SCORE, VOLUME_CAP, groupEditions, scoreRecord, writtenBy } from "./shelfRank";
import { allWords, titleAuthorQuery, tolerantQuery } from "./shelfSearch";
import { STOPWORDS, sameWord, tokensOf } from "./shelfText";
import { builtinName, isEnabled, sourcesReady } from "./sources/registry";
import type { TextSource } from "./sources/types";

/**
 * The search of a text typed by a person (not of a spine read on a photo): every catalogue is asked at once, and the
 * candidates are listed as the answers come. Nothing is selected here: the person chooses.
 *
 * One ranking holds the books whose title or series has the words of the text and the books whose author has them:
 * which kind comes first depends on the evidence (how many records of each kind). A series named alone lists its
 * volumes in order.
 */

/** What is known so far of a search typed by the user: sent again each time a catalogue answers. */
export interface CatalogueSearchUpdate {
  /** One per book, best first; the editions of a book are inside its candidate. */
  candidates: Candidate[];
  /** Names of the catalogues still searched. */
  pending: string[];
  /** Names of the catalogues that failed. */
  failed: string[];
}

/** A catalogue the search asks: its name in the lists, and whether the settings leave it on. */
interface Catalogue {
  name: string;
  on: boolean;
}

/** A free catalogue searched by text (added ones included): always on, the list it comes from is already filtered. */
const fromText = (source: TextSource): Catalogue => ({ name: source.name, on: true });

export interface CatalogueSearchOptions {
  signal?: AbortSignal;
  onUpdate?: (update: CatalogueSearchUpdate) => void;
  /** Free catalogues searched by text, besides the BnF and Open Library. */
  sources?: TextSource[];
  /** The spellings of an author's name known to the authority file (IdRef): empty when unknown. */
  authors?: (name: string, signal?: AbortSignal) => Promise<string[]>;
  /** Other spellings of a text that finds nothing good ("chanson douse"): empty when unknown. */
  spellings?: (text: string, signal?: AbortSignal) => Promise<string[]>;
}

/** The most books one search lists: the best first. */
export const LIST_SIZE = 20;
/** Records per BnF request. */
const PAGE = 50;
/** A one-word text has hundreds of books: its first pages are read in parallel (WORD_PAGES x PAGE records). */
const WORD_PAGES = 3;
/** A series named by the text: its pages are read, while the first one shows the series (SERIES_PAGES x PAGE). */
const SERIES_PAGES = 3;
/** Volumes of a series found on the first page before the text is taken for the name of the series. */
const SERIES_MIN = 2;
/** The most names resolved from the authority file for one text. */
const MAX_NAMES = 2;
/** The score of the books of an author the text names, when they are more than the books of its title. */
const AUTHOR_FIRST = SURE_SCORE + 0.1;
/** One of the first books of the list has every word typed: the text is spelt well. */
const SPELT_AMONG = 3;
/** The book whose title is the whole text, word for word: "Le petit prince" comes before a book called "Prince". */
const WHOLE_TITLE = 0.2;

/** The words searched for: without the stopwords ("de", "le") when there are other words. */
function wordsOf(text: string): string[] {
  const all = tokensOf(text);
  const useful = [...new Set(all.filter((token) => !STOPWORDS.has(token)))];
  return useful.length > 0 ? useful : [...new Set(all)];
}

/** The spans of the text that may be a name: its first or last one or two words, never the whole text. */
function nameSpans(words: string[]): string[][] {
  const found = new Map<string, string[]>();
  for (const span of [words.slice(0, 1), words.slice(0, 2), words.slice(-1), words.slice(-2)]) {
    if (span.length > 0 && span.length < words.length) found.set(span.join(" "), span);
  }
  return [...found.values()];
}

/** A name of the authority file that shares a word with the span ("Thilliez, Franck" for "frank thilliez"). */
const sameNameAs = (span: string[], names: string[]) =>
  names.find((name) => tokensOf(name).some((token) => span.some((word) => sameWord(word, token, true))));

/** Every word is a word of the tokens. */
const allIn = (words: string[], tokens: string[]) => words.every((word) => tokens.some((token) => sameWord(word, token)));
/** The title or the series of the record has every word of the text. */
const titleHas = (words: string[], record: CatalogueRecord) => allIn(words, tokensOf(`${record.title} ${record.series ?? ""}`));
/** The series of the record has every word of the text: the text is that series, and no other word. */
const seriesIs = (words: string[], record: CatalogueRecord) => record.series !== undefined && allIn(words, tokensOf(record.series));

const byYear = (a: CatalogueRecord, b: CatalogueRecord) => (b.year ?? 0) - (a.year ?? 0);

/** One record per ISBN, the newest first: the order is kept by the grouping of the editions. */
function uniqueByIsbn(records: CatalogueRecord[]): CatalogueRecord[] {
  const seen = new Set<string>();
  const unique: CatalogueRecord[] = [];
  for (const record of [...records].sort(byYear)) {
    if (seen.has(record.isbn)) continue;
    seen.add(record.isbn);
    unique.push(record);
  }
  return unique;
}

/** The volumes of the series the text names, in order: the collected editions last. */
function volumesInOrder(spine: DetectedSpine, records: CatalogueRecord[]): Candidate[] {
  return groupEditions(
    spine,
    records.map((record) => ({ ...record, score: 1 }))
  )
    .sort((a, b) => Number(Boolean(a.collected)) - Number(Boolean(b.collected)) || (a.volume ?? 1e9) - (b.volume ?? 1e9))
    .slice(0, VOLUME_CAP);
}

/**
 * One ranking for the titles, the series and the authors. Records of an author the text names get the score of the
 * kind that has the evidence: the author's books first when more records are by the author than have the words in
 * their title or series; otherwise they follow the titles (a Harry Potter who wrote law books comes after the novels).
 */
function mergedRanking(spine: DetectedSpine, words: string[], unique: CatalogueRecord[], byAuthor: string[] | undefined, corrected: string[]): Candidate[] {
  const texts = [spine.title, ...corrected].map((text) => tokensOf(text).join(" "));
  const byTitle = unique.filter((record) => titleHas(words, record)).length;
  const byName = byAuthor ? unique.filter((record) => writtenBy(byAuthor, record)).length : 0;
  const authorScore = byName > byTitle ? AUTHOR_FIRST : AUTHORS_ONLY;
  const scored = unique.map((record) => {
    const alike = Math.max(scoreRecord(spine, record), ...corrected.map((title) => scoreRecord({ title }, record)));
    const score = alike + (texts.includes(tokensOf(record.title).join(" ")) ? WHOLE_TITLE : 0);
    if (!byAuthor || !writtenBy(byAuthor, record)) return { ...record, score };
    // The French edition of the author's book first, as in the scan.
    return { ...record, score: Math.max(score, authorScore) + (record.french ? 0.01 : 0) };
  });
  return groupEditions(spine, scored).slice(0, LIST_SIZE);
}

/** Searches every catalogue at once for a text typed by the user. Resolves with the last update; rejects only when aborted. */
export async function searchCatalogues(text: string, options: CatalogueSearchOptions = {}): Promise<CatalogueSearchUpdate> {
  const { signal, onUpdate, sources = [], authors, spellings } = options;
  await sourcesReady();
  if (signal?.aborted) throw abortError();
  // Read once the rows are known: a catalogue switched off is never asked, and never listed as pending.
  const bnfFrom: Catalogue = { name: builtinName("bnf"), on: isEnabled("bnf") };
  const openLibraryFrom: Catalogue = { name: builtinName("openlibrary"), on: isEnabled("openlibrary") };

  const records: CatalogueRecord[] = [];
  /** Requests still waiting, by catalogue. */
  const busy = new Map<string, number>();
  const answered = new Set<string>();
  /** Other spellings of the text, searched too: a book is as good as its best one. */
  const corrected: string[] = [];
  const refused = new Set<string>();
  /** How the records become candidates: set once the words of the text are known. */
  let list: () => Candidate[] = () => [];

  const current = (): CatalogueSearchUpdate => ({
    candidates: list(),
    pending: [...busy].filter(([, count]) => count > 0).map(([name]) => name),
    failed: [...refused].filter((name) => !answered.has(name) && !(busy.get(name) ?? 0)),
  });
  const emit = () => {
    if (!signal?.aborted) onUpdate?.(current());
  };
  const hold = (from: Catalogue) => {
    if (from.on) busy.set(from.name, (busy.get(from.name) ?? 0) + 1);
  };
  const release = (from: Catalogue) => {
    if (!from.on) return;
    busy.set(from.name, (busy.get(from.name) ?? 0) - 1);
    emit();
  };
  /** One request of a catalogue that is on: its records when it answers, a refusal when it does not. Never rejects. */
  const ask = (from: Catalogue, work: () => Promise<CatalogueRecord[]>): Promise<void> => {
    if (!from.on) return Promise.resolve();
    hold(from);
    return Promise.resolve()
      .then(work)
      .then(
        (found) => {
          records.push(...found);
          answered.add(from.name);
        },
        () => {
          refused.add(from.name);
        }
      )
      .then(() => release(from));
  };

  // The BnF is shared with the shelf photos and the ISBN lookups, and the typed search goes first in its queue.
  const bnfPage = (cql: string, limit = PAGE, start = 1): Promise<BnfPage> => {
    // Switched off: nothing is asked, the answer is empty.
    if (!bnfFrom.on) return Promise.resolve({ records: [], fetched: 0 });
    return sharedCatalogueGates()
      .bnf(
        () => get(bnfUrl(cql, limit, start), signal, limit >= 100 ? LONG_TIMEOUT_MS : TIMEOUT_MS).then((response) => response.text()),
        TYPED_PRIORITY,
        { signal, waitFor: waitOf }
      )
      .then((body) => parseBnfPage(body));
  };
  const bnf = (cql: string, limit = PAGE, start = 1): Promise<CatalogueRecord[]> => bnfPage(cql, limit, start).then((page) => page.records);
  const openLibrary = (query: string): Promise<CatalogueRecord[]> =>
    get(openLibraryUrl(query), signal)
      .then((response) => response.json() as Promise<{ docs?: OpenLibraryDoc[] }>)
      .then((body) => openLibraryRecords(body.docs ?? [], query));
  const lookup = (name: string): Promise<string[]> => (authors ? authors(name, signal).catch(() => [] as string[]) : Promise.resolve([]));

  const isbn = normalizeIsbn(text);
  const words = wordsOf(text);
  const asks: Promise<void>[] = [];

  if (isbn) {
    const isbn10 = isbn13To10(isbn);
    // Both forms in one request each, as the ISBN lookup asks them; a 979 ISBN has no ISBN-10: only the ISBN-13.
    const cql = [isbn, isbn10].filter(Boolean).map((value) => `bib.isbn adj "${value}"`).join(" or ");
    const openLibraryQuery = [isbn, isbn10].filter(Boolean).map((value) => `isbn:${value}`).join(" OR ");
    list = () => groupEditions({ title: text }, uniqueByIsbn(records).map((record) => ({ ...record, score: 1 })));
    asks.push(ask(bnfFrom, () => bnf(cql)), ask(openLibraryFrom, () => openLibrary(openLibraryQuery)));
  } else if (words.length > 0) {
    // The sets of words that may be an author's name: the text itself when it is short, then the names found for it.
    const authorSets: string[][] = [];
    /** Names of the authority file for the words of the text: the spine of the scoring reads them as the author. */
    const names: string[] = [];

    if (words.length === 1) {
      // One word is a title or an author: the title index, read over the first pages (the anywhere index buries the books).
      for (let page = 0; page < WORD_PAGES; page++) asks.push(ask(bnfFrom, () => bnf(`bib.title all "${words[0]}"`, PAGE, page * PAGE + 1)));
    } else {
      const first = bnfPage(allWords(words));
      asks.push(ask(bnfFrom, () => first.then((page) => page.records)));
      // A series named by the text ("largo winch"): its other pages are read too, in parallel, while the BnF is held.
      hold(bnfFrom);
      asks.push(
        first
          .then(async (page) => {
            const series = page.records.filter((record) => seriesIs(words, record)).length >= SERIES_MIN;
            const total = page.total ?? 0;
            if (!series || total <= PAGE) return;
            const more: Promise<void>[] = [];
            for (let p = 2; p <= SERIES_PAGES && (p - 1) * PAGE < total; p++) more.push(ask(bnfFrom, () => bnf(allWords(words), PAGE, (p - 1) * PAGE + 1)));
            await Promise.all(more);
          }, () => undefined)
          .finally(() => release(bnfFrom))
      );
    }
    const titleAuthor = titleAuthorQuery(words);
    if (titleAuthor) asks.push(ask(bnfFrom, () => bnf(titleAuthor)));
    const tolerant = tolerantQuery(words);
    if (tolerant) asks.push(ask(bnfFrom, () => bnf(tolerant)));
    // Two or three words may be an author's name: their books, as the catalogue indexes the names.
    if (words.length >= 2 && words.length <= 3) {
      authorSets.push(words);
      asks.push(ask(bnfFrom, () => bnf(`bib.author all "${words.join(" ")}"`)));
    }
    asks.push(ask(openLibraryFrom, () => openLibrary(words.join(" "))));
    for (const source of sources.filter((one) => !one.lastResort)) asks.push(ask(fromText(source), () => source.search(text, signal)));

    // The authority file knows the spellings of the names: a misspelt one ("frank thilliez") is asked again, corrected.
    if (authors) {
      hold(bnfFrom);
      asks.push(
        (async () => {
          try {
            const spans = nameSpans(words);
            const [whole, ...parts] = await Promise.all([words.length <= 3 ? lookup(words.join(" ")) : Promise.resolve([] as string[]), ...spans.map((span) => lookup(span.join(" ")))]);
            const followUps: Promise<void>[] = [];
            // The whole text is a name: its books are listed by the spelling the authority file gives.
            const wholeName = whole.find((name) => words.some((word) => tokensOf(name).some((token) => sameWord(word, token, true))));
            if (wholeName && names.length < MAX_NAMES) {
              const nameWords = tokensOf(wholeName);
              authorSets.push(nameWords);
              names.push(wholeName);
              followUps.push(ask(bnfFrom, () => bnf(`bib.author all "${nameWords.join(" ")}"`)));
            }
            // A name on one part of the text: the rest of the text is asked with the name, corrected.
            for (const [index, span] of spans.entries()) {
              const name = sameNameAs(span, parts[index] ?? []);
              if (!name || names.length >= MAX_NAMES) continue;
              const nameWords = tokensOf(name);
              // The rest of the text, without the words the name already gives ("franck" for "frank").
              const rest = words.filter((word) => !span.includes(word) && !nameWords.some((token) => sameWord(word, token, true)));
              if (rest.length === 0) continue;
              names.push(name);
              followUps.push(ask(bnfFrom, () => bnf(allWords([...rest, ...nameWords]))));
            }
            await Promise.all(followUps);
          } finally {
            release(bnfFrom);
          }
        })()
      );
    }

    list = () => {
      const spine: DetectedSpine = { title: text, author: names.length > 0 ? names.join(", ") : undefined };
      const unique = uniqueByIsbn(records);
      // The series named alone: its volumes, in order. Not when the words are also the title of many other books ("LABYRINTHES").
      const volumes = unique.filter((record) => seriesIs(words, record));
      const others = unique.filter((record) => !seriesIs(words, record) && titleHas(words, record)).length;
      if (volumes.length >= SERIES_MIN && volumes.length >= others) return volumesInOrder(spine, volumes);
      const byAuthor = authorSets.find((set) => unique.some((record) => writtenBy(set, record)));
      return mergedRanking(spine, words, unique, byAuthor, corrected);
    };
  }

  await Promise.all(asks);
  const nothingGood = () => (current().candidates[0]?.score ?? 0) < SURE_SCORE;
  // No book has every word as it is typed: the title may be misspelt, and the catalogues only find the words as written.
  const typed = tokensOf(text);
  const spelt = (book: Candidate) => {
    const written = new Set(tokensOf([book.series, book.volume, book.title, book.author, ...(book.authors ?? [])].join(" ")));
    return words.every((word) => written.has(word)) && (words.length > 1 || typed.length === 1 || typed.every((word) => written.has(word)));
  };
  if (spellings && !isbn && words.length > 0 && !signal?.aborted && !current().candidates.slice(0, SPELT_AMONG).some(spelt)) {
    hold(bnfFrom);
    corrected.push(...(await spellings(text, signal).catch(() => [] as string[])));
    const queries = corrected.flatMap((title) => {
      const right = wordsOf(title);
      // The titles first: "chanson douce" is in the notes of hundreds of song books.
      return [`bib.title all "${right.join(" ")}"`, right.length > 1 ? allWords(right) : undefined, tolerantQuery(right)].filter((query): query is string => Boolean(query));
    });
    if (!signal?.aborted) await Promise.all(queries.map((query) => ask(bnfFrom, () => bnf(query))));
    release(bnfFrom);
  }
  // The catalogues that allow few searches are asked only when the others have nothing good.
  if (!isbn && words.length > 0 && !signal?.aborted && nothingGood()) {
    const last = sources.filter((source) => source.lastResort);
    await Promise.all(last.map((source) => ask(fromText(source), () => source.search(text, signal))));
  }
  if (signal?.aborted) throw abortError();
  return current();
}
