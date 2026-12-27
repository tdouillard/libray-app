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
