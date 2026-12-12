import type { Book, Collection } from "../types";
import { detectSeries } from "./autoCollections";
import { seriesKey } from "./seriesKey";

export { seriesKey };

const SERIES_ACCENTS = [
  "from-amber-500 to-orange-500",
  "from-sky-500 to-cyan-500",
  "from-violet-500 to-fuchsia-500",
  "from-emerald-500 to-teal-500",
  "from-pink-500 to-rose-500",
];

export interface SeriesPlan {
  /** Collections to create (already containing their books). */
  create: Collection[];
  /** Existing collections that are missing some books. */
  addBooks: { collectionId: string; bookIds: string[] }[];
}

/**
 * Series are detected like the automatic collections (services/autoCollections: title, original title, collection
 * field). A saved "Series" collection is completed with the volumes it misses when its name is the series name; when
 * it only matches one volume's title ("Monster Intégrale Deluxe" in the Monster series) it is completed only if it is
 * the single saved collection of that series, so two saved editions never end up with the same books.
 */
export function planSeriesCollections(books: Book[], collections: Collection[]): SeriesPlan {
  const saved = collections.filter((c) => c.type === "Series");
  const plan: SeriesPlan = { create: [], addBooks: [] };

  for (const series of detectSeries(books)) {
    const names = new Set([series.key, seriesKey(series.name)]);
    const primary = saved.filter((c) => names.has(seriesKey(c.name)));
    const secondary = saved.filter((c) => series.keys.includes(seriesKey(c.name)));
    const targets = primary.length > 0 ? primary : secondary.length === 1 ? secondary : [];

    for (const collection of targets) {
      const missing = series.bookIds.filter((id) => !collection.bookIds.includes(id));
      if (missing.length > 0) plan.addBooks.push({ collectionId: collection.id, bookIds: missing });
    }
    if (targets.length > 0 || secondary.length > 0) continue;

    plan.create.push({
      id: crypto.randomUUID(),
      name: series.name,
      description: "",
      accent: SERIES_ACCENTS[(collections.length + plan.create.length) % SERIES_ACCENTS.length],
      type: "Series",
      bookIds: series.bookIds,
    });
  }
  return plan;
}
