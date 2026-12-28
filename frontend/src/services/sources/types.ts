import type { CatalogueRecord } from "../shelfMatchTypes";

/**
 * One free catalogue that can be searched by text from the browser (it must allow calls from another site).
 * `text` is what the user typed or what was read on a spine: title and author words in any order.
 * Rejects when the catalogue fails or when aborted; an unknown book is an empty list.
 */
export interface TextSource {
  /** Shown to the user while the source is searched: a proper name, not translated. */
  name: string;
  /** Asked only when the other catalogues have nothing good: it allows few searches. */
  lastResort?: boolean;
  search: (text: string, signal?: AbortSignal) => Promise<CatalogueRecord[]>;
}

/** What a source can answer: a book by ISBN, books by words, the published volumes of a series. */
export const CAPABILITIES = ["isbn", "search", "series"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const SOURCE_FORMATS = ["json", "xml", "csv"] as const;
export type SourceFormat = (typeof SOURCE_FORMATS)[number];

/**
 * Who sends the request. "browser": the catalogue allows calls from another site and needs no key. "server": the
 * database sends it (library.source_fetch), which keeps the key secret, counts the daily limit and keeps the answers.
 */
export const TRANSPORTS = ["browser", "server"] as const;
export type Transport = (typeof TRANSPORTS)[number];

/** The fields an answer can fill. `volumes` is the number of volumes of a series, or the list of them (then counted). */
export const SOURCE_FIELDS = [
  "isbn", "title", "subtitle", "series", "volume", "authors", "publisher", "year", "language", "description", "cover", "url", "volumes",
] as const;
export type SourceField = (typeof SOURCE_FIELDS)[number];

/**
 * The fields the app uses in each answer (custom.ts turns them into its own shapes): the main ones, and the ones that
 * only complete them. An operation cannot be used without its required fields. The form, the suggestion and the check
 * all read this table.
 */
export const OPERATION_FIELDS: Record<Capability, { main: SourceField[]; more: SourceField[]; required: SourceField[] }> = {
  isbn: { main: ["isbn", "title", "authors", "publisher", "year", "cover"], more: ["subtitle", "volume", "description", "url"], required: ["title"] },
  search: { main: ["isbn", "title", "authors"], more: ["subtitle", "series", "volume", "publisher", "year", "language"], required: ["title", "isbn"] },
  series: { main: ["series", "volumes"], more: [], required: ["volumes"] },
};

/**
 * One request and how its answer is read. In `url` and `body`, `{query}` is what is looked for and `{key}` the secret
 * key (server only); both are encoded for where they stand. Paths: see readAnswer.ts.
 */
export interface SourceOperation {
  method: "GET" | "POST";
  url: string;
  /** A JSON text, for POST. */
  body?: string;
  /** Path of the list of books in the answer; empty when the answer is the list, or the book itself. */
  items: string;
  /** Only the items whose value at the path is this one ({"language": "fr"}). */
  where?: Record<string, string>;
  fields: Partial<Record<SourceField, string>>;
}

/** A source described by data only: what an administrator adds in the settings. */
export interface SourceDefinition {
  transport: Transport;
  format: SourceFormat;
  /** `{key}` is allowed in the values. */
  headers: Record<string, string>;
  operations: Partial<Record<Capability, SourceOperation>>;
}

/** A row of library.sources. A built-in source has no definition: its row only says whether it is on. */
export interface SourceRow {
  id: string;
  name: string;
  enabled: boolean;
  definition: SourceDefinition | null;
  /** Requests a day for everybody (server transport); null = no limit. */
  daily_limit: number | null;
  /** Days an answer is kept (server transport). */
  cache_days: number;
  /** A key is stored. The key itself never leaves the database. */
  has_key: boolean;
}

export type CustomSource = SourceRow & { definition: SourceDefinition };

/** One item of an answer, read with the paths of the operation. */
export interface SourceRecord {
  isbn?: string;
  title?: string;
  subtitle?: string;
  series?: string;
  volume?: number;
  authors?: string[];
  publisher?: string;
  year?: number;
  language?: string;
  description?: string;
  cover?: string;
  url?: string;
  volumes?: number;
}
