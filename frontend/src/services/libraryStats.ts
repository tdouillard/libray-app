/* Figures of the Statistics page, computed from the book list. Pure: the page wraps computeStats in useMemo. */
import { isLent } from "../bookStatus";
import type { Book, BookKind } from "../types";
import { bookVolume, detectSeries, type DetectedSeries } from "./autoCollections";
import { foldText } from "./bookSearch";

export const TOP_AUTHORS = 8;
export const TOP_PUBLISHERS = 8;
export const TOP_TAGS = 10;
/* Decade bars shown at most: the oldest ones are merged into one "before" bar. */
export const MAX_DECADE_BARS = 12;
export const MAX_SERIES_GAPS = 6;
/* A series whose volume numbers are further apart than this is almost certainly a misread number (a year, say). */
const MAX_GAP_SPAN = 300;

export interface RankedName {
  name: string;
  count: number;
}

export interface DecadeBar {
  /** First year of the decade. For the "before" bar: the first decade shown on its own. */
  decade: number;
  /** True for the bar that gathers every decade older than the others. */
  before: boolean;
  count: number;
}

export interface MonthCount {
  year: number;
  /** 0 = January. */
  month: number;
  count: number;
}

export interface SeriesGap {
  /** Same key as the automatic collection id (`series:<key>`). */
  key: string;
  name: string;
  /** Whole-number volumes missing between the first and the last one owned, in order. */
  missing: number[];
}

export interface LibraryStats {
  totals: {
    /** Every book except the wishlist. */
    inLibrary: number;
    /** Status "owned" (on the shelf, not lent out or being read). */
    owned: number;
    reading: number;
    borrowed: number;
    wishlist: number;
    /** Books lent to someone (a name in `lentTo`), whatever their status. */
    lent: number;
    /** Distinct people named as writer, artist or author. */
    authors: number;
    series: number;
    /** Mean of the rated books; null when none is rated. */
    averageRating: number | null;
    rated: number;
  };
  kinds: Record<BookKind, number>;
  authors: RankedName[];
  publishers: RankedName[];
  tags: RankedName[];
  decades: DecadeBar[];
  /** Books per star: index 0 is one star, index 4 five stars (ratings rounded). */
  ratingCounts: number[];
  unrated: number;
  /** Last 12 months, oldest first, the current month last. */
  months: MonthCount[];
  seriesGaps: SeriesGap[];
  improve: {
    withoutCover: number;
    withoutIsbn: number;
    withoutRating: number;
  };
}

/* ------------------------------------------------------------------ people, publishers, tags */

interface Tally {
  count: number;
  /** Times each spelling was used, in first-seen order. */
  spellings: Map<string, number>;
}

/** Counts each name once per book, grouping spellings that differ only by case, accents or punctuation. */
function tallyOnce(tallies: Map<string, Tally>, names: readonly string[]) {
  const seen = new Set<string>();
  for (const raw of names) {
    const name = raw.trim();
    const key = foldText(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    let tally = tallies.get(key);
    if (!tally) {
      tally = { count: 0, spellings: new Map() };
      tallies.set(key, tally);
    }
    tally.count += 1;
    tally.spellings.set(name, (tally.spellings.get(name) ?? 0) + 1);
  }
}

/* The most used spelling; a tie goes to the spelling seen first. */
function mostUsedSpelling(spellings: Map<string, number>): string {
  let best = "";
  let bestCount = 0;
  for (const [name, count] of spellings) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

function topRanked(tallies: Map<string, Tally>, limit: number): RankedName[] {
  return [...tallies.values()]
    .map((tally) => ({ name: mostUsedSpelling(tally.spellings), count: tally.count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/* Writer and artist when either is set (BD, manga), else the author line, which can hold several names. */
function peopleOf(book: Book): string[] {
  if (book.writer.trim() || book.artist.trim()) return [book.writer, book.artist];
  return book.author.split(", ");
}

/* ------------------------------------------------------------------ decades */

function decadeBars(counts: Map<number, number>): DecadeBar[] {
  if (counts.size === 0) return [];
  const decades = [...counts.keys()];
  const first = Math.min(...decades);
  const last = Math.max(...decades);
  const span = (last - first) / 10 + 1;

  // Every decade between the first and the last one, empty ones at 0.
  if (span <= MAX_DECADE_BARS) {
    const bars: DecadeBar[] = [];
    for (let decade = first; decade <= last; decade += 10) {
      bars.push({ decade, before: false, count: counts.get(decade) ?? 0 });
    }
    return bars;
  }

  // Too long to show: the newest decades on their own, everything older in one bar.
  const shown = MAX_DECADE_BARS - 1;
  const start = last - (shown - 1) * 10;
  let older = 0;
  for (const [decade, count] of counts) if (decade < start) older += count;
  const bars: DecadeBar[] = [{ decade: start, before: true, count: older }];
  for (let decade = start; decade <= last; decade += 10) {
    bars.push({ decade, before: false, count: counts.get(decade) ?? 0 });
  }
  return bars;
}

/* ------------------------------------------------------------------ months */

const monthIndex = (date: Date) => date.getFullYear() * 12 + date.getMonth();

/* "2026-01-15" alone is read as UTC by Date: read it as a local day, as the time-stamped values are. */
function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  const date = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function lastTwelveMonths(now: Date): MonthCount[] {
  return Array.from({ length: 12 }, (_, i) => {
    const start = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
    return { year: start.getFullYear(), month: start.getMonth(), count: 0 };
  });
}

/* ------------------------------------------------------------------ series gaps */

function seriesGapsOf(library: Book[], series: DetectedSeries[]): SeriesGap[] {
  const byId = new Map(library.map((book) => [book.id, book]));
  const gaps: SeriesGap[] = [];
  for (const found of series) {
    const owned = new Set<number>();
    for (const id of found.bookIds) {
      const book = byId.get(id);
      const volume = book ? bookVolume(book) : null;
      if (volume !== null && Number.isInteger(volume) && volume >= 0) owned.add(volume);
    }
    if (owned.size < 2) continue;
    const numbers = Array.from(owned);
    const first = Math.min(...numbers);
    const last = Math.max(...numbers);
    if (last - first > MAX_GAP_SPAN) continue;
    const missing: number[] = [];
    for (let n = first + 1; n < last; n++) if (!owned.has(n)) missing.push(n);
    if (missing.length > 0) gaps.push({ key: found.key, name: found.name, missing });
  }
  return gaps
    .sort((a, b) => a.missing.length - b.missing.length || a.name.localeCompare(b.name))
    .slice(0, MAX_SERIES_GAPS);
}

/* ------------------------------------------------------------------ everything */

/**
 * Every figure of the Statistics page. The wishlist only feeds its own count; every other figure is about the books
 * in the library. `now` fixes the 12-month window (the current month is the last bar).
 */
export function computeStats(books: readonly Book[], now: Date = new Date()): LibraryStats {
  const authors = new Map<string, Tally>();
  const publishers = new Map<string, Tally>();
  const tags = new Map<string, Tally>();
  const kinds: Record<BookKind, number> = { Book: 0, BD: 0, Manga: 0 };
  const decadeCounts = new Map<number, number>();
  const ratingCounts = [0, 0, 0, 0, 0];
  const months = lastTwelveMonths(now);
  const firstMonth = monthIndex(now) - 11;
  const library: Book[] = [];
  const totals = { wishlist: 0, owned: 0, reading: 0, borrowed: 0, lent: 0, rated: 0, ratingSum: 0, unrated: 0 };
  const improve = { withoutCover: 0, withoutIsbn: 0, withoutRating: 0 };

  for (const book of books) {
    if (isLent(book)) totals.lent += 1;
    if (book.status === "wishlist") {
      totals.wishlist += 1;
      continue;
    }
    library.push(book);
    if (book.status === "owned") totals.owned += 1;
    if (book.status === "reading") totals.reading += 1;
    if (book.status === "borrowed") totals.borrowed += 1;
    if (book.kind in kinds) kinds[book.kind] += 1;

    tallyOnce(authors, peopleOf(book));
    tallyOnce(publishers, [book.publisher]);
    tallyOnce(tags, book.tags);

    if (book.rating > 0) {
      totals.rated += 1;
      totals.ratingSum += book.rating;
      // Ratings are rounded to whole stars, and clamped so 0.3 or 5.4 still land on a bar.
      const stars = Math.min(5, Math.max(1, Math.round(book.rating)));
      ratingCounts[stars - 1] += 1;
    } else {
      totals.unrated += 1;
      improve.withoutRating += 1;
    }

    if (!book.cover.trim()) improve.withoutCover += 1;
    if (!book.isbn.trim()) improve.withoutIsbn += 1;

    if (Number.isFinite(book.year) && book.year > 0) {
      const decade = Math.floor(book.year / 10) * 10;
      decadeCounts.set(decade, (decadeCounts.get(decade) ?? 0) + 1);
    }

    const added = parseDate(book.createdAt);
    if (added) {
      const offset = monthIndex(added) - firstMonth;
      if (offset >= 0 && offset < 12) months[offset].count += 1;
    }
  }

  const series = detectSeries(library);

  return {
    totals: {
      inLibrary: library.length,
      owned: totals.owned,
      reading: totals.reading,
      borrowed: totals.borrowed,
      wishlist: totals.wishlist,
      lent: totals.lent,
      authors: authors.size,
      series: series.length,
      averageRating: totals.rated > 0 ? totals.ratingSum / totals.rated : null,
      rated: totals.rated,
    },
    kinds,
    authors: topRanked(authors, TOP_AUTHORS),
    publishers: topRanked(publishers, TOP_PUBLISHERS),
    tags: topRanked(tags, TOP_TAGS),
    decades: decadeBars(decadeCounts),
    ratingCounts,
    unrated: totals.unrated,
    months,
    seriesGaps: seriesGapsOf(library, series),
    improve,
  };
}
