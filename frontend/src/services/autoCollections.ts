/* Derives every automatic collection from the book list. See docs/plans/smart-collections.md. */
import type { Book, BookKind, Collection } from "../types";
import type {
  ActivityEvent,
  ActivitySnapshot,
  AutoCollection,
  AutoCollectionPrefs,
  AutoCollectionSettings,
  AutoCollectionsResult,
  Grouping,
} from "../collections/types";
import { GROUPINGS } from "../collections/types";
import { stripVolume } from "./bookLookup";
import { seriesKey } from "./seriesKey";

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
  kind: "all",
};

const MIN_THRESHOLD = 2;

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

/* ------------------------------------------------------------------ series detection */

const ORDINALS: Record<string, number> = {
  premier: 1, premiere: 1, première: 1, deuxieme: 2, deuxième: 2, second: 2, seconde: 2,
  troisieme: 3, troisième: 3, quatrieme: 4, quatrième: 4, cinquieme: 5, cinquième: 5,
};
const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };

function romanToNumber(text: string): number | null {
  let total = 0;
  const letters = text.toLowerCase();
  for (let i = 0; i < letters.length; i++) {
    const value = ROMAN[letters[i]];
    if (!value) return null;
    const next = ROMAN[letters[i + 1]] ?? 0;
    total += value < next ? -value : value;
  }
  return total || null;
}

/*
 * Volume wording left in titles by catalogues and stores. Each match ends the series name.
 * Word edges are written (^|[^\p{L}\d]) / (?![\p{L}\d]) because \b is ASCII only and fails before "É". The first group
 * is what precedes the wording and stays in the name. No lookbehind: Safari before 16.4 throws on it when the module
 * loads, which leaves the whole app blank.
 */
const TITLE_MARKERS: Array<{ re: RegExp; number: (m: RegExpMatchArray) => number | null }> = [
  // "La Horde du contrevent T03 - La Flaque de Lapsane", "Black-Box T06" (capital T only: "t" is a common word end).
  { re: /(^|[^\p{L}\d])T\s?0*(\d+)(?![\p{L}\d]).*$/u, number: (m) => Number(m[2]) },
  // "L'âge d'eau. Deuxième partie", "Terra prohibita. Premier acte"
  {
    re: /(^|[^\p{L}\d])(premi[eè]re?|premier|deuxi[eè]me|seconde?|troisi[eè]me|quatri[eè]me|cinqui[eè]me|derni[eè]re?)\s+(partie|acte|[ée]poque|livre|cycle)(?![\p{L}\d]).*$/iu,
    number: (m) => ORDINALS[m[2].toLowerCase()] ?? null,
  },
  // "Les guerres de Lucas. Épisode II"
  {
    re: /(^|[^\p{L}\d])(?:[ée]pisode|partie|livre|cycle|acte)\s+([ivxlc]+|\d+)(?![\p{L}\d]).*$/iu,
    number: (m) => (/^\d+$/.test(m[2]) ? Number(m[2]) : romanToNumber(m[2])),
  },
];
/** "Les aventures de Laink et Terracid (1)" */
const BRACKETED_VOLUME = /\s*\((\d+)\)\s*$/;

/** Series name of a title, plus the volume read from it ("Black-Box T06" -> "Black-Box", 6). */
export function seriesTitle(title: string): { name: string; volume: number | null } {
  let name = title.trim();
  let volume: number | null = null;
  for (const marker of TITLE_MARKERS) {
    const match = name.match(marker.re);
    if (!match) continue;
    const before = name.slice(0, match.index! + match[1].length).replace(/[\s.,:\-–]+$/, "");
    if (before) {
      volume ??= marker.number(match);
      name = before;
    }
  }
  const bracketed = name.match(BRACKETED_VOLUME);
  if (bracketed?.index) {
    volume ??= Number(bracketed[1]);
    name = name.slice(0, bracketed.index);
  }
  name = stripVolume(name).replace(/[\s.,:;\-–/]+$/, "").trim();
  return { name: name || title.trim(), volume };
}

/** Volume of a book: the volume field, else the number read from the title ("Black-Box T06", "Deuxième partie"). */
export function bookVolume(book: Pick<Book, "volume" | "title">): number | null {
  return volumeNumber(book.volume) ?? seriesTitle(book.title).volume;
}

function sortBooks(books: Book[]): Book[] {
  return [...books].sort((a, b) => {
    const va = bookVolume(a);
    const vb = bookVolume(b);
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

  // Series are grouped across books by seriesGroups().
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
  /** Display name when it is not simply the most frequent spelling (series named after a collection field). */
  name?: string;
  /** Series only: the series name read from each member's title. */
  titleKeys?: string[];
}

/** Every name a series answers to: its key, its name and each volume's series title. */
const seriesKeysOf = (group: Group) =>
  [...new Set([group.key, seriesKey(group.name ?? ""), ...(group.titleKeys ?? [])])].filter(Boolean);

export interface DetectedSeries {
  /** Same key as the automatic collection id (`series:<key>`). */
  key: string;
  name: string;
  /** Every name the series answers to (see seriesKeysOf). */
  keys: string[];
  /** Member books, in volume order. */
  bookIds: string[];
}

/** The series of the library, wishlist included (used to complete saved "Series" collections). */
export function detectSeries(books: Book[]): DetectedSeries[] {
  return seriesGroups(books).map((group) => ({
    key: group.key,
    name: group.name ?? group.key,
    keys: seriesKeysOf(group),
    bookIds: sortBooks([...group.books.values()]).map((book) => book.id),
  }));
}

/** Union-find over book indexes. */
function disjointSet(size: number) {
  const parent = Array.from({ length: size }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  return { find, union: (a: number, b: number) => void (parent[find(a)] = find(b)) };
}

/**
 * Series across the library. Catalogues describe the volumes of one series inconsistently (original title on some
 * volumes only, "T06" left in the title, the series name kept in the collection field, unnumbered sequels), so books
 * are linked when they share any of:
 *  - the series name read from the title ("Kujô l'implacable", "Black-Box" from "Black-Box T06");
 *  - the original title ("Kujo no taizai"), compared with titles too ("MONSTER" joins "Monster.");
 *  - a collection field that is really a series: it starts a member's title ("Le convoyeur" for "Le Convoyeur - La
 *    Cité des mille flèches", "Yojimbot"), or all its books share one writer and belong to no other series.
 * A group needs a numbered book (volume, number in the title or original title) unless it comes from a collection
 * field, so two editions of the same unnumbered book never make a series.
 */
function seriesGroups(books: Book[]): Group[] {
  const sets = disjointSet(books.length);
  const parsed = books.map((book) => {
    const { name, volume } = seriesTitle(book.title);
    const original = book.originalTitle.trim();
    return {
      name,
      titleKey: seriesKey(name),
      originalKey: seriesKey(original),
      original,
      numbered: Boolean(book.volume.trim() || volume !== null || original),
    };
  });

  // 1. Same series name or original title (one key space: an original title may equal another volume's title).
  const byKey = new Map<string, number>();
  const link = (key: string, index: number) => {
    if (!key) return;
    const first = byKey.get(key);
    if (first === undefined) byKey.set(key, index);
    else sets.union(index, first);
  };
  parsed.forEach((p, i) => {
    link(p.titleKey, i);
    if (p.numbered) link(p.originalKey, i);
  });

  const numberedRoots = new Map<number, number>();
  parsed.forEach((p, i) => {
    if (!p.numbered) return;
    const root = sets.find(i);
    numberedRoots.set(root, (numberedRoots.get(root) ?? 0) + 1);
  });
  // Snapshot before collection fields merge anything: is the book already in a numbered series of 2+?
  const componentSize = new Map<number, number>();
  books.forEach((_, i) => componentSize.set(sets.find(i), (componentSize.get(sets.find(i)) ?? 0) + 1));
  const titleSeries = books.map((_, i) => numberedRoots.has(sets.find(i)) && (componentSize.get(sets.find(i)) ?? 0) > 1);
  const inTitleSeries = (i: number) => titleSeries[i];

  // 2. Collection fields that name a series.
  const byCollection = new Map<string, number[]>();
  books.forEach((book, i) => {
    const key = seriesKey(book.editorCollection);
    if (key) byCollection.set(key, [...(byCollection.get(key) ?? []), i]);
  });
  const seriesName = new Map<number, string>(); // root -> name taken from the collection field
  const promoted = new Set<number>();
  for (const [key, inField] of byCollection) {
    // Books whose own series name is the collection field belong too ("Terra prohibita. Premier acte" for "Patient
    // zéro", catalogued in the collection "Terra prohibita").
    const named = parsed.flatMap((p, i) => (p.titleKey === key && !inField.includes(i) ? [i] : []));
    const members = [...inField, ...named];
    if (members.length < 2) continue;
    const startsTitle = members.some((i) => {
      const titleKey = seriesKey(books[i].title);
      return titleKey === key || titleKey.startsWith(`${key} `);
    });
    const writers = members.map((i) => seriesKey(books[i].writer || books[i].author));
    const oneWriter = writers.every((w) => w && w === writers[0]) && !members.some(inTitleSeries);
    if (!startsTitle && !oneWriter) continue;
    for (const i of members.slice(1)) sets.union(i, members[0]);
    members.forEach((i) => promoted.add(i));
    seriesName.set(sets.find(members[0]), mostFrequent(inField.map((i) => books[i].editorCollection.trim()))!);
  }

  // 3. Build the groups.
  const components = new Map<number, number[]>();
  books.forEach((_, i) => {
    const root = sets.find(i);
    components.set(root, [...(components.get(root) ?? []), i]);
  });
  const groups: Group[] = [];
  for (const [root, members] of components) {
    if (members.length < 2) continue;
    const fromCollection = members.some((i) => promoted.has(i));
    if (!fromCollection && !members.some((i) => parsed[i].numbered)) continue;
    const named = [...seriesName.entries()].find(([r]) => sets.find(r) === root)?.[1];
    const raws = members.map((i) => parsed[i].name);
    const name = named ?? mostFrequent(raws)!;
    const originals = members.map((i) => parsed[i].original).filter(Boolean);
    groups.push({
      grouping: "series",
      // Keyed by the original title when known, as before: pinned / hidden / renamed preferences keep their id.
      key: seriesKey(named ?? mostFrequent(originals) ?? name),
      name,
      // Volume titles of a series named by its collection field are not spellings of its name.
      raws: named ? [named] : raws,
      titleKeys: members.map((i) => parsed[i].titleKey),
      kinds: members.map((i) => books[i].kind),
      originalTitles: originals,
      books: new Map(members.map((i) => [books[i].id, books[i]])),
    });
  }
  return groups;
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

  if (settings.enabled.series) {
    const counted = books.filter((book) => book.status !== "wishlist" || settings.countWishlist);
    for (const series of seriesGroups(counted)) {
      const id = `series:${series.key}`;
      const twin = groups.get(id);
      if (twin) for (const [bookId, b] of series.books) twin.books.set(bookId, b);
      else groups.set(id, series);
    }
  }

  // An artist group with exactly the books of the author group of the same key is a duplicate.
  for (const [id, group] of [...groups]) {
    if (group.grouping !== "artist") continue;
    const twin = groups.get(`author:${group.key}`);
    if (twin && sameBooks(twin.books, group.books)) groups.delete(id);
  }
  // A collection field holding exactly the books of a series ("Pika seinen" = Black-box, "Yojimbot") repeats it.
  const seriesList = [...groups.values()].filter((group) => group.grouping === "series");
  for (const [id, group] of [...groups]) {
    if (group.grouping === "imprint" && seriesList.some((series) => sameBooks(series.books, group.books))) groups.delete(id);
  }

  const savedKeys = new Set(saved.map((c) => seriesKey(c.name)).filter(Boolean));
  // A saved "Series" collection also stands for a series whose volumes it is named after ("Monster." for Monster).
  const savedSeriesKeys = new Set(saved.filter((c) => c.type === "Series").map((c) => seriesKey(c.name)).filter(Boolean));
  const replacedBySaved = (group: Group) =>
    savedKeys.has(group.key) ||
    (group.grouping === "series" &&
      (savedKeys.has(seriesKey(group.name ?? "")) || seriesKeysOf(group).some((key) => savedSeriesKeys.has(key))));
  const hiddenIds = new Set(prefs.hidden);
  const visible: AutoCollection[] = [];
  const hidden: AutoCollection[] = [];

  for (const [id, group] of groups) {
    // A saved collection with the same name wins over the automatic one.
    if (replacedBySaved(group)) continue;

    const size = group.books.size;
    const threshold = thresholdOf(group.grouping, settings);
    const bookIds = sortBooks([...group.books.values()]).map((b) => b.id);
    const originalName = group.name ?? mostFrequent(group.raws) ?? group.key;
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
    }
  }

  visible.sort(compareCollections);
  hidden.sort(compareCollections);

  return { collections: visible, hidden };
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
