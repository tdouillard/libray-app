/* Derives every automatic collection from the book list. See docs/plans/smart-collections.md. */
import type { Book, BookKind, Collection } from "../types";
import type {
  ActivityEvent,
  ActivitySnapshot,
  AlmostCollection,
  AutoCollection,
  AutoCollectionPrefs,
  AutoCollectionSettings,
  AutoCollectionsResult,
  Grouping,
} from "../collections/types";
import { GROUPINGS } from "../collections/types";
import { stripVolume } from "./bookLookup";
import { seriesKey } from "./series";

export const DEFAULT_SETTINGS: AutoCollectionSettings = {
  enabled: { series: true, author: true, artist: true, publisher: true, imprint: true, tag: false },
  thresholds: { series: 2, author: 2, artist: 2, publisher: 3, imprint: 2, tag: 3 },
  countWishlist: false,
};

export const DEFAULT_PREFS: AutoCollectionPrefs = {
  pinned: [],
  hidden: [],
  renamed: {},
  view: "series",
  sort: "size",
  layout: "grid",
};

const MIN_THRESHOLD = 2;
const ALMOST_LIMIT = 12;
/** Tags and artists never show as "almost": that would crowd the strip. */
const ALMOST_GROUPINGS: readonly Grouping[] = ["series", "author", "publisher", "imprint"];

/** "12" -> 12, "2.5" -> 2.5, "Intégrale" / "" -> null. */
export function volumeNumber(volume: string): number | null {
  const match = /^\s*(?:(?:tome|vol(?:ume)?|t|n[°o]|#)\.?\s*)?(\d+(?:[.,]\d+)?)/i.exec(volume);
  if (!match) return null;
  return Number(match[1].replace(",", "."));
}

/** Most frequent value; ties go to the value seen first. */
function mostFrequent<T>(values: readonly T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: T | undefined;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

function thresholdOf(grouping: Grouping, settings: AutoCollectionSettings): number {
  const value = settings.thresholds[grouping];
  return Number.isFinite(value) ? Math.max(MIN_THRESHOLD, Math.floor(value)) : DEFAULT_SETTINGS.thresholds[grouping];
}

function sortBooks(books: Book[]): Book[] {
  return [...books].sort((a, b) => {
    const va = volumeNumber(a.volume);
    const vb = volumeNumber(b.volume);
    if (va !== null && vb !== null && va !== vb) return va - vb;
    if (va === null && vb !== null) return 1;
    if (va !== null && vb === null) return -1;
    return a.title.localeCompare(b.title);
  });
}

interface Membership {
  grouping: Grouping;
  key: string;
  /** Trimmed spelling shown for this book. */
  raw: string;
  originalTitle?: string;
}

/** Every (grouping, key) a book belongs to. A book appears at most once per grouping. */
function membershipsOf(book: Book, enabled: AutoCollectionSettings["enabled"]): Membership[] {
  const out: Membership[] = [];
  const seen = new Set<string>();
  const add = (grouping: Grouping, raw: string, keySource: string = raw, originalTitle?: string) => {
    const text = raw.trim();
    const key = seriesKey(keySource.trim());
    if (!text || !key) return;
    const token = `${grouping}:${key}`;
    if (seen.has(token)) return;
    seen.add(token);
    out.push({ grouping, key, raw: text, originalTitle });
  };

  if (enabled.series) {
    const original = book.originalTitle.trim();
    // Only numbered books (or books with an original title) can form a series.
    if (book.volume.trim() || original) {
      const shown = stripVolume(book.title).trim();
      add("series", shown || original, original || shown, original || undefined);
    }
  }
  if (enabled.author) {
    if (book.kind === "Book") {
      add("author", book.author);
    } else if (book.writer.trim() || book.artist.trim()) {
      add("author", book.writer);
      add("author", book.artist);
    } else {
      add("author", book.author);
    }
  }
  if (enabled.artist && book.kind !== "Book") add("artist", book.artist);
  if (enabled.publisher) add("publisher", book.publisher);
  if (enabled.imprint) add("imprint", book.editorCollection);
  if (enabled.tag) for (const tag of book.tags) add("tag", tag);
  return out;
}

interface Group {
  grouping: Grouping;
  key: string;
  raws: string[];
  kinds: BookKind[];
  originalTitles: string[];
  books: Map<string, Book>;
}

function sameBooks(a: Map<string, Book>, b: Map<string, Book>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a.keys()) if (!b.has(id)) return false;
  return true;
}

const groupIndex = (grouping: Grouping) => GROUPINGS.indexOf(grouping);

function compareCollections(a: AutoCollection, b: AutoCollection): number {
  return (
    Number(b.pinned) - Number(a.pinned) ||
    groupIndex(a.grouping) - groupIndex(b.grouping) ||
    b.bookIds.length - a.bookIds.length ||
    a.name.localeCompare(b.name)
  );
}

export function computeAutoCollections(
  books: Book[],
  saved: Collection[],
  settings: AutoCollectionSettings,
  prefs: AutoCollectionPrefs
): AutoCollectionsResult {
  const groups = new Map<string, Group>();
  for (const book of books) {
    if (book.status === "wishlist" && !settings.countWishlist) continue;
    for (const m of membershipsOf(book, settings.enabled)) {
      const id = `${m.grouping}:${m.key}`;
      let group = groups.get(id);
      if (!group) {
        group = { grouping: m.grouping, key: m.key, raws: [], kinds: [], originalTitles: [], books: new Map() };
        groups.set(id, group);
      }
      group.raws.push(m.raw);
      group.kinds.push(book.kind);
      if (m.originalTitle) group.originalTitles.push(m.originalTitle);
      group.books.set(book.id, book);
    }
  }

  // An artist group with exactly the books of the author group of the same key is a duplicate.
  for (const [id, group] of [...groups]) {
    if (group.grouping !== "artist") continue;
    const twin = groups.get(`author:${group.key}`);
    if (twin && sameBooks(twin.books, group.books)) groups.delete(id);
  }

  const savedKeys = new Set(saved.map((c) => seriesKey(c.name)).filter(Boolean));
  const hiddenIds = new Set(prefs.hidden);
  const visible: AutoCollection[] = [];
  const hidden: AutoCollection[] = [];
  const almost: AlmostCollection[] = [];

  for (const [id, group] of groups) {
    // A saved collection with the same name wins over the automatic one.
    if (savedKeys.has(group.key)) continue;

    const size = group.books.size;
    const threshold = thresholdOf(group.grouping, settings);
    const bookIds = sortBooks([...group.books.values()]).map((b) => b.id);
    const originalName = mostFrequent(group.raws) ?? group.key;
    const custom = prefs.renamed[id]?.trim();
    const name = custom ? custom : originalName;

    if (size >= threshold) {
      const originalTitle = group.grouping === "series" ? mostFrequent(group.originalTitles) : undefined;
      const collection: AutoCollection = {
        id,
        grouping: group.grouping,
        key: group.key,
        name,
        originalName,
        variants: [...new Set(group.raws)],
        bookIds,
        kind: mostFrequent(group.kinds) ?? "Book",
        pinned: prefs.pinned.includes(id),
        ...(originalTitle ? { originalTitle } : {}),
      };
      (hiddenIds.has(id) ? hidden : visible).push(collection);
    } else if (
      size === threshold - 1 &&
      size >= 1 &&
      ALMOST_GROUPINGS.includes(group.grouping) &&
      !hiddenIds.has(id)
    ) {
      almost.push({ id, grouping: group.grouping, key: group.key, name, bookIds, missing: 1 });
    }
  }

  visible.sort(compareCollections);
  hidden.sort(compareCollections);
  almost.sort((a, b) => groupIndex(a.grouping) - groupIndex(b.grouping) || a.name.localeCompare(b.name));

  return { collections: visible, hidden, almost: almost.slice(0, ALMOST_LIMIT) };
}

export function snapshotOf(collections: AutoCollection[]): ActivitySnapshot {
  const snapshot: ActivitySnapshot = {};
  for (const c of collections) {
    snapshot[c.id] = { name: c.name, grouping: c.grouping, count: c.bookIds.length };
  }
  return snapshot;
}

const hasKey = (record: object, key: string) => Object.prototype.hasOwnProperty.call(record, key);

export function diffSnapshots(prev: ActivitySnapshot, next: ActivitySnapshot, now: number): ActivityEvent[] {
  const created: ActivityEvent[] = [];
  const updated: ActivityEvent[] = [];
  const removed: ActivityEvent[] = [];

  for (const id of Object.keys(next)) {
    const after = next[id];
    if (!hasKey(prev, id)) {
      created.push({
        id: `${now}-${id}-created`,
        at: now,
        kind: "created",
        collectionId: id,
        grouping: after.grouping,
        name: after.name,
      });
    } else if (prev[id].count !== after.count) {
      updated.push({
        id: `${now}-${id}-updated`,
        at: now,
        kind: "updated",
        collectionId: id,
        grouping: after.grouping,
        name: after.name,
        delta: after.count - prev[id].count,
      });
    }
  }

  for (const id of Object.keys(prev)) {
    if (hasKey(next, id)) continue;
    const before = prev[id];
    removed.push({
      id: `${now}-${id}-removed`,
      at: now,
      kind: "removed",
      collectionId: id,
      grouping: before.grouping,
      name: before.name,
    });
  }

  return [...created, ...updated, ...removed];
}
