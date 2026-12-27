import type { SortKey } from "../appSettings";
import type { Book } from "../types";
import { bookVolume, seriesTitle } from "./autoCollections";

/* Ordering of the books page. Pure: the page keeps the result in a memo. */

type Collator = Intl.Collator;

const collators = new Map<string, Collator>();

/* Accents and case are ignored (sensitivity "base"); numeric so that "Vagabond 2" comes before "Vagabond 10". */
function collatorFor(locale: string): Collator {
  let collator = collators.get(locale);
  if (!collator) {
    collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    collators.set(locale, collator);
  }
  return collator;
}

interface Keyed {
  book: Book;
  title: string;
  author: string;
  /** The series ("Vagabond" for "Vagabond 2"), or the title of a one-shot. */
  series: string;
  volume: number | null;
  /** -1 when unrated, so that unrated books come last. */
  rating: number;
  /** 0 when the year is unknown, so that those come last. */
  year: number;
}

function keysOf(book: Book): Keyed {
  return {
    book,
    title: book.title,
    author: book.author,
    series: seriesTitle(book.title).name,
    volume: bookVolume(book),
    rating: Number.isFinite(book.rating) && book.rating > 0 ? book.rating : -1,
    year: Number.isFinite(book.year) && book.year > 0 ? book.year : 0,
  };
}

/* Books without a volume go after the numbered ones. */
function compareVolume(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function comparatorFor(sort: Exclude<SortKey, "recent">, collator: Collator): (a: Keyed, b: Keyed) => number {
  const text = (x: string, y: string) => collator.compare(x, y);
  // The same series, then its volumes in order, then the full title: "Vagabond 2" before "Vagabond 10".
  const bySeries = (a: Keyed, b: Keyed) =>
    text(a.series, b.series) || compareVolume(a.volume, b.volume) || text(a.title, b.title);

  switch (sort) {
    case "title":
      return (a, b) => text(a.title, b.title) || bySeries(a, b);
    case "author":
      return (a, b) => text(a.author, b.author) || bySeries(a, b);
    case "rating":
      return (a, b) => b.rating - a.rating || bySeries(a, b);
    case "year":
      return (a, b) => b.year - a.year || bySeries(a, b);
    case "series":
      return bySeries;
  }
}

/** The books in the order of `sort`. "recent" keeps the order the library returned them in (newest first). */
export function sortBooks(books: readonly Book[], sort: SortKey, locale: string): Book[] {
  if (sort === "recent") return [...books];
  const compare = comparatorFor(sort, collatorFor(locale));
  return books.map(keysOf).sort(compare).map((keyed) => keyed.book);
}
