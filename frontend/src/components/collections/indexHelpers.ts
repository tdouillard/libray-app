import { useEffect } from "react";
import type { MessageKey } from "../../i18n";
import { displayTitle } from "../../bookTitle";
import type { Book, BookKind, BookStatus, Collection } from "../../types";
import type {
  AutoCollection,
  CollectionsSort,
  CollectionsView,
  Grouping,
  SeriesTotal,
} from "../../collections/types";

/** Statuses that count as "in the library" for completion. */
const OWNED_STATUSES: readonly BookStatus[] = ["owned", "reading", "borrowed"];

export const GROUPING_LABEL: Record<Grouping, MessageKey> = {
  series: "collections.grouping.series",
  author: "collections.grouping.author",
  artist: "collections.grouping.artist",
  publisher: "collections.grouping.publisher",
  imprint: "collections.grouping.imprint",
  tag: "collections.grouping.tag",
};

export const RULE_KEY: Record<Grouping, MessageKey> = {
  series: "collections.index.ruleSeries",
  author: "collections.index.ruleAuthor",
  artist: "collections.index.ruleArtist",
  publisher: "collections.index.rulePublisher",
  imprint: "collections.index.ruleImprint",
  tag: "collections.index.ruleTag",
};

export const KIND_KEY: Record<BookKind, MessageKey> = {
  Book: "collections.index.kindBook",
  BD: "collections.index.kindBD",
  Manga: "collections.index.kindManga",
};

export const TYPE_KEY: Record<Collection["type"], MessageKey> = {
  Default: "collections.index.typeDefault",
  Series: "collections.index.typeSeries",
  Author: "collections.index.typeAuthor",
  Theme: "collections.index.typeTheme",
  Wishlist: "collections.index.typeWishlist",
};

export const STATUS_KEY: Record<BookStatus, MessageKey> = {
  owned: "collections.index.statusOwned",
  reading: "collections.index.statusReading",
  borrowed: "collections.index.statusBorrowed",
  wishlist: "collections.index.statusWishlist",
};

/** Label of a view tab (the "all" tab and the saved collections tab included). */
export function viewLabelKey(view: CollectionsView): MessageKey {
  if (view === "all") return "collections.index.viewAll";
  if (view === "manual") return "collections.grouping.manual";
  return GROUPING_LABEL[view];
}

/**
 * Distinct volumes owned among the given books: a volume counted once however many copies,
 * a book without a volume counts on its own. Owned = owned, reading or borrowed.
 */
export function ownedVolumeCount(bookIds: string[], booksById: Map<string, Book>): number {
  const keys = new Set<string>();
  for (const id of bookIds) {
    const book = booksById.get(id);
    if (!book || !OWNED_STATUSES.includes(book.status)) continue;
    const volume = book.volume?.trim().toLowerCase();
    keys.add(volume ? `v:${volume}` : `id:${book.id}`);
  }
  return keys.size;
}

export interface Completion {
  owned: number;
  total: number | null;
  ongoing: boolean;
  /** 0..1 when the total is known, otherwise null. */
  ratio: number | null;
}

export function completionOf(owned: number, total: SeriesTotal | undefined): Completion {
  const known = total?.total ?? null;
  return {
    owned,
    total: known,
    ongoing: total?.ongoing ?? false,
    ratio: known && known > 0 ? Math.min(1, owned / known) : null,
  };
}

/** Whether a collection matches a search: its name, or a member book's title or author. */
export function matchesQuery(
  name: string,
  bookIds: string[],
  booksById: Map<string, Book>,
  query: string
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (name.toLowerCase().includes(q)) return true;
  return bookIds.some((id) => {
    const book = booksById.get(id);
    if (!book) return false;
    return displayTitle(book).toLowerCase().includes(q) || book.author.toLowerCase().includes(q);
  });
}

export interface AutoSortContext {
  /** Collection id -> position in the activity feed (0 = most recent). */
  activityRank: Map<string, number>;
  /** Completion ratio per collection id, -1 when unknown. */
  ratioOf: (collection: AutoCollection) => number;
  locale: string;
}

/** Pinned first, then the chosen order. "recent" uses the activity feed and falls back to name. */
export function sortAutoCollections(
  list: AutoCollection[],
  sort: CollectionsSort,
  ctx: AutoSortContext
): AutoCollection[] {
  const byName = (a: AutoCollection, b: AutoCollection) => a.name.localeCompare(b.name, ctx.locale, { sensitivity: "base" });
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (sort === "recent") {
      const ra = ctx.activityRank.get(a.id) ?? Number.POSITIVE_INFINITY;
      const rb = ctx.activityRank.get(b.id) ?? Number.POSITIVE_INFINITY;
      if (ra !== rb) return ra < rb ? -1 : 1;
    } else if (sort === "size") {
      if (a.bookIds.length !== b.bookIds.length) return b.bookIds.length - a.bookIds.length;
    } else if (sort === "completion") {
      const ca = ctx.ratioOf(a);
      const cb = ctx.ratioOf(b);
      if (ca !== cb) return cb - ca;
    }
    return byName(a, b);
  });
}

/**
 * Saved collections have no activity timestamp. "recent" keeps the order given (newest first from the
 * library), "size" and "completion" sort by book count, "name" alphabetically.
 */
export function sortSavedCollections(list: Collection[], sort: CollectionsSort, locale: string): Collection[] {
  if (sort === "recent") return list;
  if (sort === "name") {
    return [...list].sort((a, b) => a.name.localeCompare(b.name, locale, { sensitivity: "base" }));
  }
  return [...list].sort((a, b) => b.bookIds.length - a.bookIds.length);
}

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** "1 book" / "7 books". */
export function bookCountText(t: Translate, count: number): string {
  return count === 1 ? t("collections.index.booksOne", { count }) : t("collections.index.booksMany", { count });
}

/**
 * Progress line of a series: "7 / 10 owned", "7 / 10+ owned" (ongoing), "7 volumes · ongoing" (ongoing,
 * no total). Other series and unknown totals: the plain book count.
 */
export function progressText(t: Translate, grouping: Grouping, count: number, completion: Completion): string {
  if (grouping === "series") {
    if (completion.total !== null) {
      return completion.ongoing
        ? t("collections.index.ownedAtLeast", { owned: completion.owned, total: completion.total })
        : t("collections.index.ownedOf", { owned: completion.owned, total: completion.total });
    }
    if (completion.ongoing) return t("collections.index.ownedOngoing", { owned: completion.owned });
  }
  return bookCountText(t, count);
}

/** "3 days ago", "in 2 hours", "now". */
export function relativeTime(at: number, now: number, locale: string): string {
  const seconds = (at - now) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 365 * 24 * 3600],
    ["month", 30 * 24 * 3600],
    ["week", 7 * 24 * 3600],
    ["day", 24 * 3600],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
  }
  return rtf.format(Math.round(seconds), "second");
}

/** Calls onEscape when Esc is pressed while mounted. */
export function useEscapeKey(onEscape: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onEscape();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onEscape]);
}
