import { hub, rest } from "../hub";
import type { Capability, CustomSource, SourceRow } from "./types";

/**
 * Every source the app can ask, in one place: the built-in ones (written in code, listed here) and the ones the
 * administrators add (rows of library.sources). A built-in source is on unless a row says otherwise, so the app works
 * the same when the table is empty or cannot be read.
 */
export interface BuiltinSource {
  id: string;
  /** A proper name, not translated: shown to the user and in the traces. */
  name: string;
  capabilities: readonly (Capability | "authors" | "spelling" | "cover")[];
}

const BUILTINS = {
  bnf: { name: "BnF", capabilities: ["isbn", "search"] },
  openlibrary: { name: "Open Library", capabilities: ["isbn", "search", "cover"] },
  sudoc: { name: "Sudoc", capabilities: ["isbn"] },
  leslibraires: { name: "Leslibraires.fr", capabilities: ["isbn"] },
  swisscovery: { name: "swisscovery", capabilities: ["isbn", "search"] },
  inventaire: { name: "Inventaire", capabilities: ["isbn", "search"] },
  anilist: { name: "AniList", capabilities: ["series"] },
  wikidata: { name: "Wikidata", capabilities: ["series"] },
  idref: { name: "IdRef", capabilities: ["authors"] },
  wikipedia: { name: "Wikipedia", capabilities: ["spelling"] },
  epagine: { name: "Epagine", capabilities: ["cover"] },
} as const satisfies Record<string, Omit<BuiltinSource, "id">>;

export type BuiltinId = keyof typeof BUILTINS;

export const BUILTIN_SOURCES: BuiltinSource[] = Object.entries(BUILTINS).map(([id, source]) => ({ id, ...source }));
export const builtinName = (id: BuiltinId): string => BUILTINS[id].name;
// Object.hasOwn is Safari 15.4+: the older form works everywhere the app runs.
export const isBuiltin = (id: string): id is BuiltinId => Object.prototype.hasOwnProperty.call(BUILTINS, id);

/** How long the rows are used before they are read again. */
const FRESH_MS = 5 * 60_000;
/** A search does not wait longer than this for the rows: it goes on with the last ones known. */
const WAIT_MS = 2000;

let rows: SourceRow[] = [];
let loading: Promise<void> | undefined;
let loadedAt = 0;

/** Reads the rows again: after an administrator changes one. Rejects when they cannot be read. */
export async function refreshSources(): Promise<SourceRow[]> {
  rows = (await rest<SourceRow[]>("/sources?select=*&order=created_at,id")) ?? [];
  loadedAt = Date.now();
  return rows;
}

/** To call before asking the sources. Never rejects, and never holds a search longer than WAIT_MS. */
export function sourcesReady(): Promise<void> {
  if (!hub.user || Date.now() - loadedAt < FRESH_MS) return Promise.resolve();
  loading ??= refreshSources()
    .then(
      () => undefined,
      (error: unknown) => {
        // The last rows known are kept; not asked again at every search.
        loadedAt = Date.now();
        console.info("The sources could not be read", error);
      }
    )
    .finally(() => {
      loading = undefined;
    });
  return Promise.race([loading, new Promise<void>((resolve) => setTimeout(resolve, WAIT_MS))]);
}

/** Whether a built-in source may be asked. */
export const isEnabled = (id: BuiltinId): boolean => rows.find((row) => row.id === id)?.enabled ?? true;

/** The sources added by the administrators that are on and can answer this. */
export const customSources = (capability: Capability): CustomSource[] =>
  rows.filter((row): row is CustomSource => row.enabled && Boolean(row.definition?.operations[capability]));

/** Tests only. */
export function setSourceRows(next: SourceRow[]): void {
  rows = next;
  loadedAt = next.length > 0 ? Date.now() : 0;
}
