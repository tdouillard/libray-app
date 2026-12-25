import { seriesKey } from "./seriesKey";
import { editSimilarity, normToken } from "./shelfAnalysis";
import type { Candidate, DetectedSpine, ShelfMatch } from "./shelfMatchTypes";
import { isSeriesWord, tokensOf } from "./shelfText";

/**
 * What the other spines of the same photo say about one spine: the misread words it can be corrected with, the volume
 * of a book read without its number, and the edition the shelf uses. Pure logic: no request is made here.
 */

/** A spine as far as its numbering goes: the series and the volume read on it. */
export interface NumberedSpine {
  series?: string;
  volume?: number;
}

/** A misread word is only corrected when it is this close to a known word: "NERMANN" is "HERMANN", not "MERMAID". */
const MIN_REPAIR_SIMILARITY = 0.7;

/** Surnames of the authors of a book: the last word of each name ("Roger Seiter" gives "seiter"). */
const surnames = (book: Candidate): string[] =>
  (book.authors ?? (book.author ? [book.author] : [])).flatMap((name) => tokensOf(name).slice(-1)).filter(isSeriesWord);

/**
 * Words the shelf can be trusted with: the author surnames and series words of the books matched with sure or likely
 * answers, when at least two spines give them. One spine alone may be the misread one.
 */
export function knownWords(matches: ShelfMatch[]): string[] {
  const spines = new Map<string, number>();
  for (const match of matches) {
    if (match.confidence !== "sure" && match.confidence !== "likely") continue;
    const book = match.candidates[0];
    if (!book) continue;
    const words = new Set([...surnames(book), ...tokensOf(book.series).filter(isSeriesWord)]);
    for (const word of words) spines.set(word, (spines.get(word) ?? 0) + 1);
  }
  return [...spines].filter(([, count]) => count >= 2).map(([word]) => word);
}

/** The case of the misread word is kept: "NERMANN" gives "HERMANN", "Nermann" gives "Hermann". */
const sameCase = (misread: string, known: string) => {
  if (misread === misread.toUpperCase()) return known.toUpperCase();
  if (misread[0] === misread[0].toUpperCase()) return known[0].toUpperCase() + known.slice(1);
  return known;
};

function repairText(text: string, known: string[]): string {
  return text.replace(/\p{L}+/gu, (word) => {
    const key = normToken(word);
    // Short words and words already known are left alone: too many real words are close to each other.
    if (key.length < 5 || !/^[a-z]+$/.test(key) || known.includes(key)) return word;
    let closest: string | undefined;
    let closestSimilarity = MIN_REPAIR_SIMILARITY;
    for (const candidate of known) {
      const similarity = editSimilarity(key, candidate);
      if (similarity >= closestSimilarity && (closest === undefined || similarity > closestSimilarity)) {
        closest = candidate;
        closestSimilarity = similarity;
      }
    }
    return closest === undefined ? word : sameCase(word, closest);
  });
}

/**
 * The spine with its misread title and author words replaced by known words. Returns the same spine when nothing
 * changes. The caller keeps the spine as read for what the user sees: this one is only for the search.
 */
export function repairSpine(spine: DetectedSpine, known: string[]): DetectedSpine {
  if (known.length === 0) return spine;
  const title = repairText(spine.title, known);
  const author = spine.author === undefined ? undefined : repairText(spine.author, known);
  if (title === spine.title && author === spine.author) return spine;
  return { ...spine, title, author };
}

interface Neighbour {
  index: number;
  volume: number;
}

/**
 * Volume of a spine whose series is known and number is not, from the numbered spines of the same series around it.
 * Between two of them, the spines of the gap take the numbers in between. Nothing is guessed at the end of a run: a
 * shelf may have a hole there, and the user is asked. Undefined when the numbers contradict each other or are already on the shelf.
 */
export function volumeFromNeighbours(entries: NumberedSpine[], index: number): number | undefined {
  const target = entries[index];
  if (!target?.series || target.volume !== undefined) return undefined;
  const series = seriesKey(target.series);
  if (!series) return undefined;

  const sameSeries = (entry: NumberedSpine) => !!entry.series && seriesKey(entry.series) === series;
  const numbered = (entry: NumberedSpine) => sameSeries(entry) && entry.volume !== undefined;
  // A spine of the series without its number, or with no series read at all: it can hold one of the missing volumes.
  const unknown = (entry: NumberedSpine) => !numbered(entry) && (!entry.series || sameSeries(entry));
  const taken = entries.filter(numbered).map((entry) => entry.volume!);

  // The nearest numbered spines on one side; one unrelated or unknown spine in a row may be skipped.
  const nearest = (step: 1 | -1): Neighbour | undefined => {
    for (let i = index + step, skipped = 0; i >= 0 && i < entries.length; i += step) {
      const entry = entries[i];
      if (numbered(entry)) return { index: i, volume: entry.volume! };
      skipped += 1;
      if (skipped > 1) return undefined;
    }
    return undefined;
  };

  const before = nearest(-1);
  const after = nearest(1);
  let volume: number | undefined;

  if (before && after) {
    // A shelf can also be read from the last volume to the first.
    const step = Math.sign(after.volume - before.volume);
    if (step === 0) return undefined;
    // The gap between the two numbers must hold exactly the missing volumes, or the numbers do not fit.
    const gap = entries.slice(before.index + 1, after.index);
    if (gap.filter(unknown).length !== Math.abs(after.volume - before.volume) - 1) return undefined;
    const rank = entries.slice(before.index + 1, index).filter(unknown).length + 1;
    volume = before.volume + step * rank;
  }

  if (volume === undefined || volume < 1 || taken.includes(volume)) return undefined;
  return volume;
}

/** The publisher of a series on this shelf: the one most of its sure books have, when two or more agree. */
export function seriesPublishers(matches: ShelfMatch[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const match of matches) {
    const book = match.candidates[0];
    if (match.confidence !== "sure" || !book?.series || !book.publisher) continue;
    const series = seriesKey(book.series);
    const publisher = seriesKey(book.publisher);
    if (!series || !publisher) continue;
    const byPublisher = counts.get(series) ?? new Map<string, number>();
    byPublisher.set(publisher, (byPublisher.get(publisher) ?? 0) + 1);
    counts.set(series, byPublisher);
  }

  const result = new Map<string, string>();
  for (const [series, byPublisher] of counts) {
    const [top, second] = [...byPublisher].sort((a, b) => b[1] - a[1]);
    // A tie between two publishers says nothing: the shelf does not pick one.
    if (top[1] >= 2 && (!second || second[1] < top[1])) result.set(series, top[0]);
  }
  return result;
}

/**
 * A likely book whose first edition is not the one the shelf uses: the edition of the shelf's publisher becomes the
 * candidate, and the former one goes into its editions. Left as it is when the publisher is already the same.
 */
export function preferShelfEdition(match: ShelfMatch, publishers: Map<string, string>): ShelfMatch {
  const [first, ...others] = match.candidates;
  if (match.confidence !== "likely" || !first?.series || !first.editions?.length) return match;
  const publisher = publishers.get(seriesKey(first.series));
  if (!publisher || seriesKey(first.publisher ?? "") === publisher) return match;
  const edition = first.editions.find((other) => !!other.publisher && seriesKey(other.publisher) === publisher);
  if (!edition) return match;

  const former: Candidate = { ...first };
  delete former.editions;
  const chosen: Candidate = { ...edition, editions: [former, ...first.editions.filter((other) => other !== edition)] };
  return { ...match, candidates: [chosen, ...others] };
}

/** A book of the shelf's own series or author may be this much behind the first candidate and still be preferred. */
const SHELF_LEAD = 0.2;
const SHELF_SCORE = 0.7;

/**
 * Several books fit as well: the only one whose author or series is already known on this shelf is selected, as a likely
 * answer ("Le crabe aux pinces d'or" by Hergé, beside twenty Tintin). Unchanged when none or several are known.
 */
export function preferKnownBook(match: ShelfMatch, known: string[]): ShelfMatch {
  if (match.confidence !== "unsure" || match.askVolume || match.candidates.length < 2) return match;
  const isKnown = (book: Candidate) => surnames(book).some((word) => known.includes(word));
  const [chosen, other] = match.candidates.filter(isKnown);
  if (!chosen || other || chosen.collected || chosen.needsCheck || chosen.score < SHELF_SCORE) return match;
  if (match.candidates[0].score - chosen.score > SHELF_LEAD) return match;
  return { ...match, confidence: "likely", candidates: [chosen, ...match.candidates.filter((book) => book !== chosen)] };
}

const byVolume = (a: Candidate, b: Candidate) => (a.volume ?? Number.MAX_SAFE_INTEGER) - (b.volume ?? Number.MAX_SAFE_INTEGER);

/**
 * The volume of an "ask the volume" book, found from its neighbours: that volume goes first, as a likely answer
 * marked as guessed; the others follow by number. Unchanged when no candidate has that volume.
 */
export function pickVolume(match: ShelfMatch, volume: number): ShelfMatch {
  const chosen = match.candidates.find((candidate) => candidate.volume === volume);
  if (!match.askVolume || !chosen) return match;
  const others = match.candidates.filter((candidate) => candidate !== chosen).sort(byVolume);
  const picked: ShelfMatch = { ...match, confidence: "likely", guessedVolume: true, candidates: [chosen, ...others] };
  delete picked.askVolume;
  return picked;
}
