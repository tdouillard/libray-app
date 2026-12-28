import { rest } from "../hub";
import { isBuiltin, refreshSources } from "./registry";
import type { SourceRow } from "./types";

/* The administrators' changes to the sources (the database refuses everyone else). Each change reads the rows again, so
   the registry and the settings screen follow. */

/** A new source was saved, but its key was not: it exists without a key, the administrator must type the key again. */
export class SourceSavedWithoutKeyError extends Error {
  constructor(cause: unknown) {
    super("source_saved_without_key");
    this.name = "SourceSavedWithoutKeyError";
    this.cause = cause;
  }
}

const MAX_ID_LENGTH = 40;

/** Runs a change, then reads the rows again. The rows are read again too when the change fails. */
async function change(work: () => Promise<unknown>): Promise<SourceRow[]> {
  try {
    await work();
  } catch (error) {
    await refreshSources().catch(() => undefined);
    throw error;
  }
  return refreshSources();
}

const upsert = (row: object) =>
  rest("/sources", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: row });

/** Turns a source on or off. A built-in source without a row gets one; an added one keeps its definition. */
export function switchSource(source: { id: string; name: string }, enabled: boolean): Promise<SourceRow[]> {
  return change(() => upsert({ id: source.id, name: source.name, enabled }));
}

async function storeKey(sourceId: string, secret: string | null, isNew: boolean): Promise<void> {
  try {
    await rest("/rpc/set_source_key", { method: "POST", body: { source_id: sourceId, secret } });
  } catch (error) {
    if (isNew) throw new SourceSavedWithoutKeyError(error);
    throw error;
  }
}

async function exists(id: string): Promise<boolean> {
  const rows = await rest<{ id: string }[]>(`/sources?select=id&id=eq.${encodeURIComponent(id)}`);
  return (rows ?? []).length > 0;
}

/**
 * Saves a source (added or built-in). `key` is the one typed: empty or missing keeps the stored key. The key is never
 * part of the row. When it is a new source whose key cannot be stored, the error says the source was saved without it.
 */
export function saveSource(
  source: Pick<SourceRow, "id" | "name" | "enabled" | "definition" | "daily_limit" | "cache_days">,
  key?: string
): Promise<SourceRow[]> {
  return change(async () => {
    const isNew = key ? !(await exists(source.id)) : false;
    await upsert({
      id: source.id,
      name: source.name,
      enabled: source.enabled,
      definition: source.definition,
      daily_limit: source.daily_limit,
      cache_days: source.cache_days,
    });
    if (key) await storeKey(source.id, key, isNew);
  });
}

/** Deletes an added source; its stored key goes with it. */
export function deleteSource(id: string): Promise<SourceRow[]> {
  return change(() => rest(`/sources?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" }));
}

/** Removes the stored key of a source: the source then needs its key typed again. */
export function forgetKey(id: string): Promise<SourceRow[]> {
  return change(() => storeKey(id, null, false));
}

/**
 * A new source id: lowercase letters, digits and dashes, at most 40 characters, not in `taken` and never the id of a
 * built-in source. "Ma source" becomes "ma-source", then "ma-source-2" if that one is taken.
 */
export function newSourceId(name: string, taken: string[]): string {
  const slug =
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, MAX_ID_LENGTH)
      .replace(/-+$/, "") || "source";
  const unavailable = (id: string) => isBuiltin(id) || taken.includes(id);
  let id = slug;
  for (let n = 2; unavailable(id); n++) {
    const suffix = `-${n}`;
    id = `${slug.slice(0, MAX_ID_LENGTH - suffix.length).replace(/-+$/, "")}${suffix}`;
  }
  return id;
}
