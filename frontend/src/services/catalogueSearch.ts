import { isbn13To10, normalizeIsbn } from "./isbn";
import { LONG_TIMEOUT_MS, TIMEOUT_MS, abortError, bnfUrl, get, openLibraryRecords, openLibraryUrl, parseBnfPage, type OpenLibraryDoc } from "./shelfCatalogue";
import type { Candidate, CatalogueRecord, DetectedSpine } from "./shelfMatchTypes";
import { booksBy, groupEditions, scoreRecord, writtenBy } from "./shelfRank";
import { allWords, titleAuthorQuery, tolerantQuery } from "./shelfSearch";
import { STOPWORDS, sameWord, tokensOf } from "./shelfText";
import type { TextSource } from "./sources/types";

/**
 * The search of a text typed by a person (not of a spine read on a photo): every catalogue is asked at once, and the
 * candidates are listed as the answers come. Nothing is selected here: the person chooses. Ranked by how well the
 * record fits the text, with the French editions first; a list of an author's books when the text is only a name.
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

export interface CatalogueSearchOptions {
  signal?: AbortSignal;
  onUpdate?: (update: CatalogueSearchUpdate) => void;
  /** Free catalogues searched by text, besides the BnF and Open Library. */
  sources?: TextSource[];
  /** The spellings of an author's name known to the authority file (IdRef): empty when unknown. */
  authors?: (name: string, signal?: AbortSignal) => Promise<string[]>;
}

/** The most books one search lists: the best first. */
export const LIST_SIZE = 20;
/** Records per BnF request. */
const PAGE = 50;
/** A one-word text has hundreds of books: its first pages are read in parallel (WORD_PAGES x PAGE records). */
const WORD_PAGES = 3;
/** The most names resolved from the authority file for one text. */
const MAX_NAMES = 2;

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

/** Searches every catalogue at once for a text typed by the user. Resolves with the last update; rejects only when aborted. */
export async function searchCatalogues(text: string, options: CatalogueSearchOptions = {}): Promise<CatalogueSearchUpdate> {
  const { signal, onUpdate, sources = [], authors } = options;
  if (signal?.aborted) throw abortError();

  const records: CatalogueRecord[] = [];
  /** Requests still waiting, by catalogue. */
  const busy = new Map<string, number>();
  const answered = new Set<string>();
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
  const hold = (name: string) => busy.set(name, (busy.get(name) ?? 0) + 1);
  const release = (name: string) => {
    busy.set(name, (busy.get(name) ?? 0) - 1);
    emit();
  };
  /** One request of a catalogue: its records when it answers, a refusal when it does not. Never rejects. */
  const ask = (name: string, work: Promise<CatalogueRecord[]>): Promise<void> => {
    hold(name);
    return work
      .then(
        (found) => {
          records.push(...found);
          answered.add(name);
        },
        () => {
          refused.add(name);
        }
      )
      .then(() => release(name));
  };

  const bnf = (cql: string, limit = PAGE, start = 1): Promise<CatalogueRecord[]> =>
    get(bnfUrl(cql, limit, start), signal, limit >= 100 ? LONG_TIMEOUT_MS : TIMEOUT_MS)
      .then((response) => response.text())
      .then((body) => parseBnfPage(body).records);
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
    const cql = [isbn, isbn10].filter(Boolean).map((value) => `bib.isbn adj "${value}"`).join(" or ");
    list = () => groupEditions({ title: text }, uniqueByIsbn(records).map((record) => ({ ...record, score: 1 })));
    asks.push(ask("BnF", bnf(cql)), ask("Open Library", openLibrary(`isbn:${isbn}`)));
  } else if (words.length > 0) {
    // The words the text names an author by, when it is a name: the whole text, or the name found on its words.
    const authorSets: string[][] = [];
    /** Names of the authority file for the words of the text: the spine of the scoring reads them as the author. */
    const names: string[] = [];

    if (words.length === 1) {
      // One word is a title or an author: the title index, read over the first pages (the anywhere index buries the books).
      for (let page = 0; page < WORD_PAGES; page++) asks.push(ask("BnF", bnf(`bib.title all "${words[0]}"`, PAGE, page * PAGE + 1)));
    } else {
      asks.push(ask("BnF", bnf(allWords(words))));
    }
    const titleAuthor = titleAuthorQuery(words);
    if (titleAuthor) asks.push(ask("BnF", bnf(titleAuthor)));
    const tolerant = tolerantQuery(words);
    if (tolerant) asks.push(ask("BnF", bnf(tolerant)));
    // Two or three words may be an author's name: their books, as the catalogue indexes the names.
    if (words.length >= 2 && words.length <= 3) {
      authorSets.push(words);
      asks.push(ask("BnF", bnf(`bib.author all "${words.join(" ")}"`)));
    }
    asks.push(ask("Open Library", openLibrary(words.join(" "))));
    for (const source of sources) asks.push(ask(source.name, Promise.resolve().then(() => source.search(text, signal))));

    // The authority file knows the spellings of the names: a misspelt one ("frank thilliez") is asked again, corrected.
    if (authors) {
      hold("BnF");
      asks.push(
        (async () => {
          try {
            const spans = nameSpans(words);
            const [whole, ...parts] = await Promise.all([words.length <= 3 ? lookup(words.join(" ")) : Promise.resolve([] as string[]), ...spans.map((span) => lookup(span.join(" ")))]);
            const followUps: Promise<void>[] = [];
            // The whole text is a name: its books are listed (`authorSets`), by the spelling the authority file gives.
            const wholeName = whole.find((name) => words.some((word) => tokensOf(name).some((token) => sameWord(word, token, true))));
            if (wholeName && names.length < MAX_NAMES) {
              const nameWords = tokensOf(wholeName);
              authorSets.push(nameWords);
              names.push(wholeName);
              followUps.push(ask("BnF", bnf(`bib.author all "${nameWords.join(" ")}"`)));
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
              followUps.push(ask("BnF", bnf(allWords([...rest, ...nameWords]))));
            }
            await Promise.all(followUps);
          } finally {
            release("BnF");
          }
        })()
      );
    }

    list = () => {
      // Books of an author when the text is only a name: the newest French editions first, no other book.
      const authorOf = authorSets.find((set) => records.some((record) => writtenBy(set, record)));
      const spine: DetectedSpine = { title: text, author: names.length > 0 ? names.join(", ") : undefined };
      if (authorOf) return booksBy(spine, authorOf, uniqueByIsbn(records), LIST_SIZE);
      const scored = uniqueByIsbn(records).map((record) => ({ ...record, score: scoreRecord(spine, record) }));
      return groupEditions(spine, scored).slice(0, LIST_SIZE);
    };
  }

  await Promise.all(asks);
  if (signal?.aborted) throw abortError();
  return current();
}
