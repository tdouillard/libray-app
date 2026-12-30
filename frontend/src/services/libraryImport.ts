import { t, type MessageKey } from "../i18n";
import { foldText } from "./bookSearch";
import { parseCsvRecords } from "./csv";
import { JSON_FORMAT, JSON_VERSION } from "./libraryExport";
import { libraryApi } from "./libraryApi";
import { cleanIsbn, normalizeIsbn } from "./isbn";
import { seriesKey } from "./seriesKey";
import type { Book, BookKind, BookStatus } from "../types";

/* Reads a file someone brings to the library: our own CSV or JSON backup, a Goodreads export, or another CSV.
   Nothing here touches the database: the caller shows the preview, then writes. Every value of the file is checked:
   the file is untrusted. */

export const MAX_IMPORT_BOOKS = 5000;
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
/** Books per request when writing: one request per group, so a failure stops at a known place. */
export const IMPORT_GROUP_SIZE = 200;

/** A book read from a file: what the library stores, minus the id, the collections and the date added. */
export type ImportedBook = Omit<Book, "id" | "collectionIds" | "createdAt">;
type ImportKey = keyof ImportedBook;

export interface ImportProblem {
  /** Line of the file (CSV), or position in the "books" list (JSON). */
  line: number;
  reason: string;
}

export type ImportSource = "json" | "libray-csv" | "goodreads" | "csv";

export interface ImportResult {
  books: ImportedBook[];
  problems: ImportProblem[];
  source: ImportSource;
}

const LIMITS = { title: 300, name: 300, volume: 50, publisher: 200, description: 5000, cover: 2000, isbn: 60 } as const;
const TAG_MAX_LENGTH = 80;
const MAX_TAGS = 30;

/* Control characters have no place in a text: they are dropped (tab, line break and carriage return are kept). */
function withoutControls(text: string): string {
  return Array.from(text)
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return (code >= 0x20 && code !== 0x7f) || code === 0x09 || code === 0x0a || code === 0x0d;
    })
    .join("");
}

/* A label as a key: lower case, no accents, no spaces or punctuation. "En cours", "en-cours" and "encours" are the same. */
const wordKey = (value: string) => foldText(value).replace(/\s+/g, "");
/* A column name as a key: letters and digits only, so that "ISBN 13", "isbn13" and "Année de publication" are found. */
const headerKey = (name: string) => foldText(name).replace(/[^a-z0-9]/g, "");

const KINDS = new Map<string, BookKind>([
  ["book", "Book"],
  ["books", "Book"],
  ["livre", "Book"],
  ["livres", "Book"],
  ["buch", "Book"],
  ["bucher", "Book"],
  ["bd", "BD"],
  ["bandedessinee", "BD"],
  ["bandesdessinees", "BD"],
  ["comic", "BD"],
  ["comics", "BD"],
  ["graphicnovel", "BD"],
  ["graphicnovels", "BD"],
  ["manga", "Manga"],
  ["mangas", "Manga"],
]);

/* Status words, in English (Goodreads shelves included), French and German. Keys are word keys (see wordKey). */
const STATUS_WORDS: Record<BookStatus, string[]> = {
  owned: ["owned", "possede", "possedee", "possession", "besitz", "besessen", "gekauft", "gelesen", "read", "lu", "lue"],
  reading: ["reading", "currentlyreading", "encours", "lecture", "enlecture", "amlesen", "lese"],
  borrowed: ["borrowed", "emprunte", "empruntee", "emprunt", "enpret", "geliehen", "ausgeliehen", "leihgabe"],
  wishlist: ["wishlist", "toread", "souhait", "souhaits", "listedesouhaits", "alire", "wunschliste", "wunsch"],
};
const STATUSES = new Map<string, BookStatus>(
  (Object.keys(STATUS_WORDS) as BookStatus[]).flatMap((status) => STATUS_WORDS[status].map((word): [string, BookStatus] => [word, status]))
);
/* Goodreads shelves that say the status, not a tag. */
const STATUS_SHELVES = new Set(["read", "toread", "currentlyreading"]);

/* The columns that can hold each field, in order of preference (the first one with a value wins). */
const COLUMN_NAMES = {
  title: ["title", "titre", "titel"],
  author: ["author", "auteur", "autor", "autorin"],
  additionalAuthors: ["additionalauthors"],
  writer: ["writer", "scenariste", "szenarist", "scenarist"],
  artist: ["artist", "dessinateur", "dessinatrice", "illustrateur", "illustratrice", "zeichner", "zeichnerin", "illustrator"],
  volume: ["volume", "tome", "band", "numero", "number"],
  kind: ["kind", "type", "categorie", "kategorie"],
  status: ["status", "statut", "etat", "exclusiveshelf"],
  isbn: ["isbn13", "isbn", "ean", "ean13", "isbn10"],
  year: ["year", "annee", "jahr", "yearpublished", "originalpublicationyear", "publicationyear", "anneedepublication", "erscheinungsjahr"],
  publisher: ["publisher", "editeur", "verlag", "editor"],
  editorCollection: ["editorcollection", "collectioneditor", "collectionediteur", "collectionverlag"],
  originalTitle: ["originaltitle", "titreoriginal", "originaltitel", "titleoriginal"],
  rating: ["rating", "note", "bewertung", "myrating", "notation"],
  tags: ["tags", "genre", "genres", "etiquettes", "schlagworte", "bookshelves"],
  description: ["description", "resume", "synopsis", "beschreibung", "summary"],
  cover: ["cover", "couverture", "coverurl", "image", "bild", "imageurl"],
  lentTo: ["lentto", "pretea", "prete", "verliehenan", "verliehen"],
} as const;

type CsvKey = keyof typeof COLUMN_NAMES;
type Columns = Record<CsvKey, number[]>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function refuse(key: MessageKey, vars?: Record<string, number>): never {
  throw new Error(t(key, vars));
}

/* A number from a number or from text ("4,5" too). Null when there is none. */
function numberOf(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const n = Number(value.trim().replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

function yearOf(value: unknown): number {
  const n = numberOf(value);
  return n !== null && Number.isInteger(n) && n >= 0 && n <= 2100 ? n : 0;
}

function ratingOf(value: unknown): number {
  const n = numberOf(value);
  return n !== null && n >= 0 && n <= 5 ? n : 0;
}

/* Text of a value, trimmed and cut to `max` characters. Other types (objects, lists, booleans) count as empty. */
function textOf(value: unknown, max: number, line: number, problems: ImportProblem[]): string {
  const raw = typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
  const text = withoutControls(raw).trim();
  if (text.length <= max) return text;
  problems.push({ line, reason: t("data.import.problem.cut", { max }) });
  return text.slice(0, max);
}

function isbnOf(value: unknown, line: number, problems: ImportProblem[]): string {
  const text = textOf(value, LIMITS.isbn, line, problems);
  if (!text) return "";
  const isbn = normalizeIsbn(text);
  if (isbn) return isbn;
  // The book is kept without its ISBN: the rest of the line is still good.
  problems.push({ line, reason: t("data.import.problem.isbn", { isbn: text }) });
  return "";
}

function tagsOf(value: unknown, line: number, problems: ImportProblem[]): string[] {
  // Our CSV joins tags with "; "; Goodreads puts commas; a JSON backup has a list.
  const items: unknown[] = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[;,|]/) : [];
  const tags: string[] = [];
  for (const item of items) {
    const tag = textOf(item, TAG_MAX_LENGTH, line, problems);
    if (!tag || STATUS_SHELVES.has(wordKey(tag)) || tags.includes(tag)) continue;
    if (tags.length === MAX_TAGS) {
      problems.push({ line, reason: t("data.import.problem.tags", { max: MAX_TAGS }) });
      break;
    }
    tags.push(tag);
  }
  return tags;
}

/* Only web addresses: a cover is an image the browser loads, so other schemes (javascript:, data:) are dropped. */
function coverOf(value: unknown, line: number, problems: ImportProblem[]): string {
  const text = textOf(value, LIMITS.cover, line, problems);
  if (!text) return "";
  try {
    const { protocol } = new URL(text);
    return protocol === "https:" || protocol === "http:" ? text : "";
  } catch {
    return "";
  }
}

/* Checks one book. A title is required; any other bad value is left out (ISBN) or set to its default, and told. */
export function checkBook(values: Partial<Record<ImportKey, unknown>>, line: number): { book: ImportedBook | null; problems: ImportProblem[] } {
  const problems: ImportProblem[] = [];
  const title = textOf(values.title, LIMITS.title, line, problems);
  if (!title) {
    problems.push({ line, reason: t("data.import.problem.noTitle") });
    return { book: null, problems };
  }
  const kind = typeof values.kind === "string" ? KINDS.get(wordKey(values.kind)) : undefined;
  const status = typeof values.status === "string" ? STATUSES.get(wordKey(values.status)) : undefined;
  const book: ImportedBook = {
    title,
    author: textOf(values.author, LIMITS.name, line, problems),
    writer: textOf(values.writer, LIMITS.name, line, problems),
    artist: textOf(values.artist, LIMITS.name, line, problems),
    volume: textOf(values.volume, LIMITS.volume, line, problems),
    kind: kind ?? "Book",
    status: status ?? "owned",
    isbn: isbnOf(values.isbn, line, problems),
    year: yearOf(values.year),
    publisher: textOf(values.publisher, LIMITS.publisher, line, problems),
    editorCollection: textOf(values.editorCollection, LIMITS.publisher, line, problems),
    originalTitle: textOf(values.originalTitle, LIMITS.title, line, problems),
    rating: ratingOf(values.rating),
    tags: tagsOf(values.tags, line, problems),
    description: textOf(values.description, LIMITS.description, line, problems),
    cover: coverOf(values.cover, line, problems),
    // Always a string, even empty: books written together must all have the same fields.
    lentTo: textOf(values.lentTo, LIMITS.name, line, problems),
  };
  return { book, problems };
}

/* The first non-empty value among the given columns of a row. `isEmpty` says which values count as nothing. */
function firstValue(cells: string[], indexes: number[], isEmpty: (value: string) => boolean = (value) => value === ""): string {
  for (const index of indexes) {
    const value = (cells[index] ?? "").trim();
    if (!isEmpty(value)) return value;
  }
  return "";
}

/* Goodreads writes an empty ISBN as ="" : a cell with no digit is empty too. */
const isEmptyIsbn = (value: string) => cleanIsbn(value) === "";

function columnsOf(header: string[]): Columns {
  const columns = {} as Columns;
  for (const key of Object.keys(COLUMN_NAMES) as CsvKey[]) {
    columns[key] = COLUMN_NAMES[key]
      .map((name) => header.indexOf(name))
      .filter((index) => index >= 0);
  }
  return columns;
}

function valuesOf(cells: string[], columns: Columns): Partial<Record<ImportKey, unknown>> {
  return {
    title: firstValue(cells, columns.title),
    // Goodreads keeps the other authors in their own column.
    author: [firstValue(cells, columns.author), firstValue(cells, columns.additionalAuthors)].filter(Boolean).join(", "),
    writer: firstValue(cells, columns.writer),
    artist: firstValue(cells, columns.artist),
    volume: firstValue(cells, columns.volume),
    kind: firstValue(cells, columns.kind),
    status: firstValue(cells, columns.status),
    isbn: firstValue(cells, columns.isbn, isEmptyIsbn),
    year: firstValue(cells, columns.year),
    publisher: firstValue(cells, columns.publisher),
    editorCollection: firstValue(cells, columns.editorCollection),
    originalTitle: firstValue(cells, columns.originalTitle),
    rating: firstValue(cells, columns.rating),
    tags: columns.tags.map((index) => cells[index] ?? "").filter(Boolean).join(";"),
    description: firstValue(cells, columns.description),
    cover: firstValue(cells, columns.cover),
    lentTo: firstValue(cells, columns.lentTo),
  };
}

function sourceOf(header: string[]): ImportSource {
  if (header.includes("exclusiveshelf")) return "goodreads";
  if (header.includes("editorcollection") && header.includes("collections")) return "libray-csv";
  return "csv";
}

function readCsv(text: string): ImportResult {
  const records = parseCsvRecords(text);
  if (records.length === 0) refuse("data.import.error.empty");
  const header = records[0].cells.map(headerKey);
  const columns = columnsOf(header);
  if (columns.title.length === 0) refuse("data.import.error.noTitle");
  if (records.length - 1 > MAX_IMPORT_BOOKS) refuse("data.import.error.tooMany", { max: MAX_IMPORT_BOOKS });

  const books: ImportedBook[] = [];
  const problems: ImportProblem[] = [];
  for (const record of records.slice(1)) {
    const checked = checkBook(valuesOf(record.cells, columns), record.line);
    problems.push(...checked.problems);
    if (checked.book) books.push(checked.book);
  }
  return { books, problems, source: sourceOf(header) };
}

function readJson(text: string): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    refuse("data.import.error.badJson");
  }
  if (!isRecord(parsed) || parsed.format !== JSON_FORMAT) refuse("data.import.error.badJson");
  if (parsed.version !== JSON_VERSION) refuse("data.import.error.version");
  const entries = parsed.books;
  if (!Array.isArray(entries)) refuse("data.import.error.badJson");
  if (entries.length > MAX_IMPORT_BOOKS) refuse("data.import.error.tooMany", { max: MAX_IMPORT_BOOKS });

  const books: ImportedBook[] = [];
  const problems: ImportProblem[] = [];
  const list: unknown[] = entries;
  list.forEach((entry, index) => {
    const line = index + 1;
    if (!isRecord(entry)) {
      problems.push({ line, reason: t("data.import.problem.notBook") });
      return;
    }
    // Only the known fields are read: any other key of the file is ignored.
    const checked = checkBook(entry, line);
    problems.push(...checked.problems);
    if (checked.book) books.push(checked.book);
  });
  return { books, problems, source: "json" };
}

/** Reads the text of an import file. Our files and the others are both tested: JSON by name or by the first character. */
export function readImport(fileText: string, fileName: string): ImportResult {
  if (fileText.length > MAX_IMPORT_BYTES) refuse("data.import.error.tooLarge");
  const text = fileText.startsWith("\uFEFF") ? fileText.slice(1) : fileText;
  if (text.trim() === "") refuse("data.import.error.empty");
  const asJson = /\.json$/i.test(fileName) || text.trimStart().startsWith("{");
  return asJson ? readJson(text) : readCsv(text);
}

/* Reads a file as UTF-8, or as Windows-1252 when it is not valid UTF-8 (files from older Excel versions). */
export async function readFileText(file: Blob): Promise<string> {
  const bytes = await readBytes(file);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/* Blob.arrayBuffer is missing in some browsers (and in jsdom): FileReader does the same job there. */
function readBytes(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

/* The keys that mark a book as the same as another: its ISBN, or its series name with its volume (as findDuplicate). */
interface Keys {
  isbn: string;
  title: string;
}

const keysOf = (book: Pick<Book, "isbn" | "title" | "volume">): Keys => {
  const title = seriesKey(book.title);
  return { isbn: normalizeIsbn(book.isbn) ?? "", title: title ? `${title}\u0000${book.volume.trim().toLowerCase()}` : "" };
};

interface KeyIndex {
  isbns: Set<string>;
  titles: Set<string>;
}

const emptyIndex = (): KeyIndex => ({ isbns: new Set(), titles: new Set() });

function hasKeys(index: KeyIndex, keys: Keys): boolean {
  return (keys.isbn !== "" && index.isbns.has(keys.isbn)) || (keys.title !== "" && index.titles.has(keys.title));
}

function addKeys(index: KeyIndex, keys: Keys): void {
  if (keys.isbn) index.isbns.add(keys.isbn);
  if (keys.title) index.titles.add(keys.title);
}

export interface SplitImport {
  /** New books: added when the user confirms. */
  fresh: ImportedBook[];
  /** Already in the library: skipped unless the user asks to add them anyway. */
  known: ImportedBook[];
  /** The same book again further down the file: never added twice. */
  repeated: ImportedBook[];
}

/* Sorts the imported books: in the library (same ISBN, else same title and volume), repeated in the file, or new.
   The library is indexed once, so that the check is not a search for each book. */
export function splitDuplicates(imported: readonly ImportedBook[], existing: readonly Book[]): SplitImport {
  const library = emptyIndex();
  for (const book of existing) addKeys(library, keysOf(book));

  const seen = emptyIndex();
  const split: SplitImport = { fresh: [], known: [], repeated: [] };
  for (const book of imported) {
    const keys = keysOf(book);
    if (hasKeys(library, keys)) split.known.push(book);
    else if (hasKeys(seen, keys)) split.repeated.push(book);
    else {
      split.fresh.push(book);
      addKeys(seen, keys);
    }
  }
  return split;
}

/* Books ready to write: each gets a new id and no collection (imported books are not put in collections). */
export function prepareBooks(list: readonly ImportedBook[]): Book[] {
  return list.map((book) => ({ ...book, id: crypto.randomUUID(), collectionIds: [] }));
}

/* Writes books[from..] in groups. Stops at the first failed group: the books before it are in the library, the others are
   not, so the caller can continue from `written` without adding anything twice. */
export async function writeImportedBooks(
  books: readonly Book[],
  from: number,
  onProgress: (written: number) => void
): Promise<{ written: number; failure: { error: unknown } | null }> {
  let written = from;
  while (written < books.length) {
    const group = books.slice(written, written + IMPORT_GROUP_SIZE);
    try {
      await libraryApi.createBooks(group);
    } catch (error) {
      return { written, failure: { error } };
    }
    written += group.length;
    onProgress(written);
  }
  return { written, failure: null };
}
