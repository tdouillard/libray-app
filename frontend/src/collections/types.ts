/**
 * Shared contracts for the smart (auto-generated) collections feature.
 * See docs/plans/smart-collections.md. Do not change these shapes without updating every user.
 */
import type { BookKind, Collection } from "../types";

/** A field that books can share to form an automatic collection. */
export type Grouping = "series" | "author" | "artist" | "publisher" | "imprint" | "tag";
export const GROUPINGS: readonly Grouping[] = ["series", "author", "artist", "publisher", "imprint", "tag"];

/** What the Collections page shows: one grouping, the saved (manual) collections, or everything in sections. */
export type CollectionsView = Grouping | "manual" | "all";

export type CollectionsSort = "recent" | "name" | "size" | "completion";
export type CollectionsLayout = "grid" | "list";

/** Book type filter of the Collections page: a collection shows when it holds at least one book of that type. */
export type CollectionsKindFilter = BookKind | "all";

/** Saved collection type used when an automatic collection is converted to a manual one. */
export const GROUPING_TO_TYPE: Record<Grouping, Collection["type"]> = {
  series: "Series",
  author: "Author",
  artist: "Author",
  publisher: "Theme",
  imprint: "Theme",
  tag: "Theme",
};

/** Rules for building automatic collections. Stored on this device (localStorage). */
export interface AutoCollectionSettings {
  /** Groupings that produce collections. Default: all on except "tag". */
  enabled: Record<Grouping, boolean>;
  /** Minimum number of books for a collection to exist (never below 2). Default 2; publisher and tag 3. */
  thresholds: Record<Grouping, number>;
  /** Whether wishlist books create or grow collections. Default false. */
  countWishlist: boolean;
}

/** Per-collection choices and page state. Stored on this device (localStorage). */
export interface AutoCollectionPrefs {
  /** Automatic collection ids pinned to the top. */
  pinned: string[];
  /** Automatic collection ids the user hid. */
  hidden: string[];
  /** Custom display name per automatic collection id (the collection keeps updating). */
  renamed: Record<string, string>;
  /** Default "series". */
  view: CollectionsView;
  /** Default "size". */
  sort: CollectionsSort;
  /** Default "grid". */
  layout: CollectionsLayout;
  /** Default "all". */
  kind: CollectionsKindFilter;
}

/** A collection derived from the library. Never stored in the database. */
export interface AutoCollection {
  /** Stable id: `${grouping}:${key}` (use encodeURIComponent in URLs). */
  id: string;
  grouping: Grouping;
  /** Normalized key (case, accent, punctuation and whitespace insensitive). */
  key: string;
  /** Display name: the custom name if renamed, otherwise the most frequent spelling. */
  name: string;
  /** Most frequent spelling, ignoring any rename. */
  originalName: string;
  /** Every distinct spelling folded into this collection (length > 1 means spellings were merged). */
  variants: string[];
  /** Member books, sorted by volume (numeric when possible), then title. */
  bookIds: string[];
  /** Dominant kind of the member books (used to pick the series-total source). */
  kind: BookKind;
  /** Series only: the original title shared by members, if any (better AniList search key). */
  originalTitle?: string;
  pinned: boolean;
}

export interface AutoCollectionsResult {
  /** Visible automatic collections (not hidden, not shadowed by a saved collection), pinned first. */
  collections: AutoCollection[];
  /** Hidden by the user; restorable from settings. */
  hidden: AutoCollection[];
}

/** One line of the activity feed. */
export interface ActivityEvent {
  id: string;
  /** Epoch milliseconds. */
  at: number;
  kind: "created" | "updated" | "removed";
  collectionId: string;
  grouping: Grouping;
  name: string;
  /** Change in book count for "updated" (+1, -2…). */
  delta?: number;
}

/** What the activity feed remembers about each collection between renders / visits. */
export type ActivitySnapshot = Record<string, { name: string; grouping: Grouping; count: number }>;

/** Total number of volumes of a series, as published. */
export interface SeriesTotal {
  /** null when no source knows it. */
  total: number | null;
  /** True when the source says the series is still running (total is then a lower bound). */
  ongoing: boolean;
  /** A known source, or the id of a source the administrators added (its id is any text). */
  source: "anilist" | "wikidata" | "openlibrary" | "manual" | "unknown" | (string & Record<never, never>);
  /** No total because a source did not answer (refused, down): asked again soon, unlike a total nobody knows. */
  failed?: boolean;
  /** Epoch milliseconds of the lookup. */
  fetchedAt: number;
}

/** What a series-total lookup needs to know about a series. */
export interface SeriesQuery {
  /** AutoCollection id (or saved collection id). Used as the cache key. */
  id: string;
  name: string;
  kind: BookKind;
  originalTitle?: string;
}
