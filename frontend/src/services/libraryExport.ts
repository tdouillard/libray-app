import { toCsv } from "./csv";
import { normalizeIsbn } from "./isbn";
import type { Book, Collection } from "../types";

/* The library's export, all in the browser: a spreadsheet (one line per book) and a full JSON backup. */

/** Column names of the spreadsheet: English machine names, so that other programs can read them. */
export const EXPORT_COLUMNS = [
  "title",
  "author",
  "writer",
  "artist",
  "volume",
  "kind",
  "status",
  "isbn",
  "year",
  "publisher",
  "editorCollection",
  "originalTitle",
  "rating",
  "tags",
  "collections",
  "description",
  "cover",
  "lentTo",
  "createdAt",
] as const;

export const JSON_FORMAT = "libray";
export const JSON_VERSION = 1;

export const CSV_MIME = "text/csv;charset=utf-8";
export const JSON_MIME = "application/json;charset=utf-8";

/* The ISBN as ISBN-13 digits when it is valid: an ISBN-10 starting with 0 would lose that 0 in a spreadsheet, and the
   digits-only form is read back by every program. Anything else is written as it is. */
const isbnForSpreadsheet = (isbn: string) => normalizeIsbn(isbn) ?? isbn;

/** The spreadsheet rows: the header, then one row per book. Collection ids are written as their names. */
export function booksToRows(books: readonly Book[], collections: readonly Collection[]): string[][] {
  const names = new Map(collections.map((collection) => [collection.id, collection.name]));
  const rows: string[][] = [[...EXPORT_COLUMNS]];
  for (const book of books) {
    const bookCollections = book.collectionIds.map((id) => names.get(id)).filter((name): name is string => Boolean(name));
    rows.push([
      book.title,
      book.author,
      book.writer,
      book.artist,
      book.volume,
      book.kind,
      book.status,
      isbnForSpreadsheet(book.isbn),
      String(book.year),
      book.publisher,
      book.editorCollection,
      book.originalTitle,
      String(book.rating),
      book.tags.join("; "),
      bookCollections.join("; "),
      book.description,
      book.cover,
      book.lentTo ?? "",
      book.createdAt ?? "",
    ]);
  }
  return rows;
}

export function booksToCsv(books: readonly Book[], collections: readonly Collection[]): string {
  return toCsv(booksToRows(books, collections));
}

/** The full backup: every book (with its id and collection ids) and every collection. */
export function backupToJson(books: readonly Book[], collections: readonly Collection[], exportedAt: Date): string {
  return JSON.stringify(
    {
      format: JSON_FORMAT,
      version: JSON_VERSION,
      exportedAt: exportedAt.toISOString(),
      books,
      collections,
    },
    null,
    2
  );
}

const twoDigits = (n: number) => String(n).padStart(2, "0");

/** libray-YYYY-MM-DD.csv (or .json), with the date of this device. */
export function exportFileName(extension: "csv" | "json", date: Date): string {
  const day = `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
  return `libray-${day}.${extension}`;
}

/* Saves text as a file: a Blob behind a temporary link, clicked once. The URL is released afterwards. */
export function downloadText(fileName: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers start the download a moment after the click: releasing the URL at once can cancel it.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
