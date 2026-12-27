import type { Candidate } from "./shelfMatchTypes";

/** What is known so far of a search typed by the user: sent again each time a catalogue answers. */
export interface CatalogueSearchUpdate {
  /** One per book, best first; the editions of a book are inside its candidate. */
  candidates: Candidate[];
  /** Names of the catalogues still searched. */
  pending: string[];
  /** Names of the catalogues that failed. */
  failed: string[];
}

export interface CatalogueSearchOptions {
  signal?: AbortSignal;
  onUpdate?: (update: CatalogueSearchUpdate) => void;
}

/** Searches every catalogue at once for a text typed by the user. Resolves with the last update; rejects only when aborted. */
export async function searchCatalogues(_text: string, _options: CatalogueSearchOptions = {}): Promise<CatalogueSearchUpdate> {
  return { candidates: [], pending: [], failed: [] };
}
