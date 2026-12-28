import type { Book } from "../types";
import { normalizeIsbn } from "./isbn";
import { seriesKey } from "./seriesKey";

/** Lower-case text without accents or punctuation, so that "asterix" finds "Astérix" and "jai" finds "J'ai". */
export function foldText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/[.'’\-_]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const haystacks = new WeakMap<Book, string>();

/** Everything a book can be found by. Kept per book object: an edited book is a new object. */
function haystack(book: Book): string {
  let text = haystacks.get(book);
  if (text === undefined) {
    text = foldText(
      [book.title, book.originalTitle, book.author, book.writer, book.artist, book.publisher, book.editorCollection, book.volume, book.isbn, ...book.tags].join(" ")
    );
    haystacks.set(book, text);
  }
  return text;
}

/** True when every word of the query is somewhere in the book, in any order ("herbert dune"). Empty query: always. */
export function matchesBook(book: Book, query: string): boolean {
  const words = foldText(query).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  const text = haystack(book);
  if (words.every((word) => text.includes(word))) return true;
  // A whole ISBN also matches the same ISBN in the other form (ISBN-10 or ISBN-13).
  const isbn = normalizeIsbn(query);
  return isbn !== null && normalizeIsbn(book.isbn) === isbn;
}

/** A book of the library that looks like the one being added: the same ISBN, else the same title and volume. */
export function findDuplicate(books: readonly Book[], candidate: Pick<Book, "isbn" | "title" | "volume">): Book | undefined {
  const isbn = normalizeIsbn(candidate.isbn);
  if (isbn) {
    const same = books.find((book) => normalizeIsbn(book.isbn) === isbn);
    if (same) return same;
  }
  const title = seriesKey(candidate.title);
  if (!title) return undefined;
  const volume = candidate.volume.trim().toLowerCase();
  return books.find((book) => seriesKey(book.title) === title && book.volume.trim().toLowerCase() === volume);
}
