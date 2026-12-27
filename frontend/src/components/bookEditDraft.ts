import { joinNames } from "../services/bookLookup";
import { normalizeIsbn } from "../services/isbn";
import type { Book, BookKind } from "../types";

/* The edit form's text, as typed. Same names as the Book fields it edits; year and tags are typed as text. */
export interface EditDraft {
  title: string;
  originalTitle: string;
  author: string;
  writer: string;
  artist: string;
  volume: string;
  publisher: string;
  editorCollection: string;
  kind: BookKind;
  cover: string;
  isbn: string;
  year: string;
  tags: string;
  description: string;
}

export function draftFromBook(book: Book): EditDraft {
  return {
    title: book.title,
    originalTitle: book.originalTitle,
    author: book.author,
    // Items saved before the split only have a combined author: offer it as the writer.
    writer: book.writer || (book.artist ? "" : book.author),
    artist: book.artist,
    volume: book.volume,
    publisher: book.publisher,
    editorCollection: book.editorCollection,
    kind: book.kind,
    cover: book.cover,
    isbn: book.isbn,
    year: book.year > 0 ? String(book.year) : "",
    tags: book.tags.join(", "),
    description: book.description,
  };
}

/** Comma separated, trimmed, without repeats (case ignored: "Fantasy, fantasy" is one tag). */
export function parseTags(text: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of text.split(",")) {
    const tag = raw.trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

export type DraftError = "isbn" | "year";

export interface DraftChanges {
  /** Only the fields that differ from the book. */
  updates: Partial<Book>;
  error: DraftError | null;
}

const sameValue = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((item, index) => item === b[index])
    : a === b;

/**
 * What the form would save. A field left as it was keeps the stored value, even when the stored value would
 * not pass the new rules (an old ISBN-10, a repeated tag), so an unchanged form never sends anything.
 */
export function changesOf(book: Book, draft: EditDraft): DraftChanges {
  const base = draftFromBook(book);

  const isbn = draft.isbn === base.isbn ? book.isbn : draft.isbn.trim() ? normalizeIsbn(draft.isbn) : "";
  const year = draft.year === base.year ? book.year : parseYear(draft.year);
  if (isbn === null) return { updates: {}, error: "isbn" };
  if (year === null) return { updates: {}, error: "year" };

  // BD / Manga: the combined line is derived so search, sorting and shelves keep working.
  const split = draft.kind !== "Book";
  const writer = split ? draft.writer.trim() : "";
  const artist = split ? draft.artist.trim() : "";

  const next: Partial<Book> = {
    title: draft.title.trim() || book.title, // a book can't end up without a title
    author: split ? joinNames(writer, artist) : draft.author.trim(),
    writer,
    artist,
    volume: draft.volume.trim(),
    publisher: draft.publisher.trim(),
    editorCollection: draft.editorCollection.trim(),
    originalTitle: draft.originalTitle.trim(),
    kind: draft.kind,
    cover: draft.cover.trim(),
    isbn,
    year,
    tags: draft.tags === base.tags ? book.tags : parseTags(draft.tags),
    description: draft.description === base.description ? book.description : draft.description,
  };

  const updates: Record<string, unknown> = {};
  for (const key of Object.keys(next) as (keyof Book)[]) {
    if (!sameValue(next[key], book[key])) updates[key] = next[key];
  }
  return { updates: updates as Partial<Book>, error: null };
}

/** Empty means "no year" and is stored as 0. Null when the text is not a whole number. */
function parseYear(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}

/** Whether the form has been touched at all (compares the text, before any cleaning). */
export function isDirty(book: Book, draft: EditDraft): boolean {
  const base = draftFromBook(book);
  return (Object.keys(base) as (keyof EditDraft)[]).some((key) => draft[key] !== base[key]);
}
