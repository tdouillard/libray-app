import type { LookupResult } from "../bookLookup";
import { CatalogueError, abortError } from "../catalogueError";
import { rest } from "../hub";
import { get, isFrenchIsbn } from "../shelfCatalogue";
import type { CatalogueRecord } from "../shelfMatchTypes";
import { readAnswer } from "./readAnswer";
import type { Capability, CustomSource, SourceDefinition, SourceRecord, TextSource } from "./types";

/** Asks the sources that are described by data (types.ts), and gives their answers the shapes the app works with. */

/** What the database answers for a request it sent: library.source_fetch and library.test_source. */
interface ServerAnswer {
  status: number;
  body: string;
}

/** Whole files (CSV) already downloaded by this page: one file answers every question. */
const files = new Map<string, Promise<string>>();

async function fromBrowser(definition: SourceDefinition, capability: Capability, query: string, signal?: AbortSignal): Promise<string> {
  const operation = definition.operations[capability]!;
  const url = operation.url.replaceAll("{query}", encodeURIComponent(query));
  const init: RequestInit = {
    method: operation.method,
    headers: { ...definition.headers, ...(operation.method === "POST" ? { "Content-Type": "application/json" } : {}) },
    // Inside a JSON string: escaped as JSON, without the quotes around it.
    body: operation.method === "POST" ? operation.body?.replaceAll("{query}", () => JSON.stringify(query).slice(1, -1)) : undefined,
  };
  const load = async (stop?: AbortSignal) => (await get(url, stop, undefined, init)).text();
  if (definition.format !== "csv") return load(signal);
  // Not aborted with the search that asked first: the next ones use the same file.
  let file = files.get(url);
  if (!file) {
    file = load();
    files.set(url, file);
    file.catch(() => files.delete(url));
  }
  return file;
}

const bodyOf = (answer: ServerAnswer | null): string => {
  if (!answer) throw new CatalogueError("no answer");
  if (answer.status < 200 || answer.status > 299) throw new CatalogueError(`HTTP ${answer.status}`, answer.status);
  return answer.body;
};

/** The records of a source for an ISBN, words or the name of a series. Rejects when the source fails. */
export async function askSource(source: CustomSource, capability: Capability, query: string, signal?: AbortSignal): Promise<SourceRecord[]> {
  const { definition, id } = source;
  const body =
    definition.transport === "browser"
      ? await fromBrowser(definition, capability, query, signal)
      : bodyOf(await rest<ServerAnswer>("/rpc/source_fetch", { method: "POST", body: { source_id: id, capability, query } }));
  // throwIfAborted is Safari 15.4+: the same check by hand.
  if (signal?.aborted) throw abortError();
  return readAnswer(body, definition.format, definition.operations[capability]!, capability, query);
}

/**
 * The raw answer of a definition that may not be saved yet (administrators). `key` is the one just typed; empty = the
 * stored key of `sourceId`, which the database only uses for the hosts it was saved for.
 */
export async function tryDefinition(definition: SourceDefinition, capability: Capability, query: string, key = "", sourceId: string | null = null): Promise<string> {
  if (definition.transport === "browser") return fromBrowser(definition, capability, query);
  return bodyOf(await rest<ServerAnswer>("/rpc/test_source", { method: "POST", body: { definition, capability, query, secret: key, source_id: sourceId } }));
}

const fullTitle = ({ title, subtitle }: SourceRecord) => (title && subtitle ? `${title} - ${subtitle}` : title);

/** A record as the lookup of a book by ISBN reads it. */
export const toLookupResult = (record: SourceRecord | undefined): (Omit<LookupResult, "sources"> & { url?: string }) | null =>
  record?.title
    ? {
        title: fullTitle(record),
        author: record.authors?.join(", "),
        volume: record.volume === undefined ? undefined : String(record.volume),
        publisher: record.publisher,
        year: record.year,
        description: record.description,
        cover: record.cover,
        url: record.url,
      }
    : null;

/** Records as the searches read them: the ones without ISBN or title cannot be added to a library. */
export const toCatalogueRecords = (records: SourceRecord[]): CatalogueRecord[] =>
  records.flatMap(({ isbn, title, subtitle, series, volume, authors, publisher, year, language }) =>
    isbn && title
      ? [{ isbn, title, series, volume, authors, author: authors?.join(", "), publisher, year, extra: subtitle, french: /^fr/i.test(language ?? "") || isFrenchIsbn(isbn) }]
      : []
  );

/** The volumes published in a series: the largest count, because one series can have several editions. */
export const toSeriesTotal = (records: SourceRecord[]): number | null => Math.max(0, ...records.map((record) => record.volumes ?? 0)) || null;

/** The source as the typed search asks it. */
export const toTextSource = (source: CustomSource): TextSource => ({
  name: source.name,
  // Its daily limit is small: only when the free catalogues have nothing good.
  lastResort: source.daily_limit !== null,
  search: async (text, signal) => toCatalogueRecords(await askSource(source, "search", text, signal)),
});
