import { describe, expect, it } from "vitest";
import type { Book } from "../types";
import { computeStats, MAX_SERIES_GAPS, TOP_AUTHORS, TOP_TAGS } from "./libraryStats";

let seq = 0;
/* A complete owned book with a cover and an ISBN, so each test only sets what it is about. */
const book = (over: Partial<Book> = {}): Book => ({
  id: `b${++seq}`,
  kind: "Book",
  title: "A title",
  author: "An author",
  writer: "",
  artist: "",
  volume: "",
  publisher: "",
  editorCollection: "",
  originalTitle: "",
  isbn: "9780000000001",
  year: 2000,
  status: "owned",
  description: "",
  tags: [],
  cover: "cover.jpg",
  rating: 0,
  collectionIds: [],
  ...over,
});

// Friday 15 January 2026, local time: the month window runs from February 2025 to January 2026.
const NOW = new Date(2026, 0, 15, 12, 0);

describe("computeStats: empty library", () => {
  it("counts nothing and returns empty lists", () => {
    const stats = computeStats([], NOW);
    expect(stats.totals).toEqual({
      inLibrary: 0,
      owned: 0,
      reading: 0,
      borrowed: 0,
      wishlist: 0,
      lent: 0,
      authors: 0,
      series: 0,
      averageRating: null,
      rated: 0,
    });
    expect(stats.kinds).toEqual({ Book: 0, BD: 0, Manga: 0 });
    expect(stats.authors).toEqual([]);
    expect(stats.publishers).toEqual([]);
    expect(stats.tags).toEqual([]);
    expect(stats.decades).toEqual([]);
    expect(stats.ratingCounts).toEqual([0, 0, 0, 0, 0]);
    expect(stats.unrated).toBe(0);
    expect(stats.seriesGaps).toEqual([]);
    expect(stats.improve).toEqual({ withoutCover: 0, withoutIsbn: 0, withoutRating: 0 });
    expect(stats.months).toHaveLength(12);
    expect(stats.months.every((month) => month.count === 0)).toBe(true);
  });
});

describe("computeStats: totals", () => {
  it("counts the statuses and averages the rated books only", () => {
    const stats = computeStats(
      [
        book({ status: "owned", rating: 4 }),
        book({ status: "reading" }),
        book({ status: "borrowed", rating: 5 }),
        book({ status: "wishlist", rating: 5 }),
      ],
      NOW
    );
    expect(stats.totals).toMatchObject({
      inLibrary: 3,
      owned: 1,
      reading: 1,
      borrowed: 1,
      wishlist: 1,
      rated: 2,
    });
    // The wishlist's 5 stars would move the mean to 4.67: it is not in the library.
    expect(stats.totals.averageRating).toBe(4.5);
  });

  it("counts the lent books whatever their status, a blank name being not lent", () => {
    const stats = computeStats(
      [book({ lentTo: "Alice" }), book({ status: "reading", lentTo: "Bob" }), book({ lentTo: "  " }), book()],
      NOW
    );
    expect(stats.totals.lent).toBe(2);
    expect(stats.totals.owned).toBe(3);
  });

  it("gives a null average when no book is rated", () => {
    expect(computeStats([book(), book({ status: "reading" })], NOW).totals.averageRating).toBeNull();
  });

  it("counts distinct authors across the library", () => {
    const stats = computeStats(
      [book({ author: "Frank Herbert" }), book({ author: "frank herbert" }), book({ author: "Brian Herbert" })],
      NOW
    );
    expect(stats.totals.authors).toBe(2);
  });

  it("counts the series of the library, not the wishlist's", () => {
    const stats = computeStats(
      [
        book({ title: "Monster", volume: "1", kind: "Manga" }),
        book({ title: "Monster", volume: "2", kind: "Manga" }),
        book({ title: "Monster", volume: "3", kind: "Manga", status: "wishlist" }),
        book({ title: "Monster", volume: "4", kind: "Manga", status: "wishlist" }),
      ],
      NOW
    );
    expect(stats.totals.series).toBe(1);
  });
});

describe("computeStats: wishlist", () => {
  it("is counted apart and never feeds the other figures", () => {
    const wish = book({
      status: "wishlist",
      author: "Only Wished",
      publisher: "Wish Editions",
      tags: ["wished"],
      year: 1950,
      cover: "",
      isbn: "",
      rating: 0,
      createdAt: new Date(2026, 0, 5).toISOString(),
      kind: "Manga",
    });
    const stats = computeStats([wish, book({ author: "Real Author" })], NOW);
    expect(stats.totals.wishlist).toBe(1);
    expect(stats.authors.map((a) => a.name)).toEqual(["Real Author"]);
    expect(stats.publishers).toEqual([]);
    expect(stats.tags).toEqual([]);
    expect(stats.decades.map((d) => d.decade)).toEqual([2000]);
    expect(stats.kinds).toEqual({ Book: 1, BD: 0, Manga: 0 });
    expect(stats.months.reduce((sum, m) => sum + m.count, 0)).toBe(0);
    expect(stats.improve).toEqual({ withoutCover: 0, withoutIsbn: 0, withoutRating: 1 });
    expect(stats.unrated).toBe(1);
  });
});

describe("computeStats: kinds", () => {
  it("counts books, BD and manga", () => {
    const stats = computeStats(
      [book({ kind: "Book" }), book({ kind: "BD" }), book({ kind: "BD" }), book({ kind: "Manga" })],
      NOW
    );
    expect(stats.kinds).toEqual({ Book: 1, BD: 2, Manga: 1 });
  });
});

describe("computeStats: authors", () => {
  it("uses writer and artist for BD and manga when set", () => {
    const stats = computeStats(
      [book({ kind: "BD", author: "Jean Van Hamme, William Vance", writer: "Jean Van Hamme", artist: "William Vance" })],
      NOW
    );
    expect(stats.authors.map((a) => a.name)).toEqual(["Jean Van Hamme", "William Vance"]);
    expect(stats.totals.authors).toBe(2);
  });

  it("splits the author line on ', ' when no writer or artist is set", () => {
    const stats = computeStats([book({ author: "Frank Herbert, Brian Herbert" })], NOW);
    expect(stats.authors.map((a) => a.name)).toEqual(["Brian Herbert", "Frank Herbert"]);
  });

  it("counts a person once per book, even when writer and artist are the same", () => {
    const stats = computeStats(
      [book({ kind: "Manga", writer: "Makoto Yukimura", artist: "makoto yukimura" })],
      NOW
    );
    expect(stats.authors).toEqual([{ name: "Makoto Yukimura", count: 1 }]);
  });

  it("groups spellings that differ by case or accents, showing the most used one", () => {
    const stats = computeStats(
      [
        book({ author: "Hervé Le Tellier" }),
        book({ author: "Hervé Le Tellier" }),
        book({ author: "herve le tellier" }),
      ],
      NOW
    );
    expect(stats.authors).toEqual([{ name: "Hervé Le Tellier", count: 3 }]);
    expect(stats.totals.authors).toBe(1);
  });

  it("skips empty names", () => {
    const stats = computeStats([book({ author: ", Frank Herbert, " }), book({ author: "  " })], NOW);
    expect(stats.authors).toEqual([{ name: "Frank Herbert", count: 1 }]);
    expect(stats.totals.authors).toBe(1);
  });

  it("keeps the top authors, most books first", () => {
    const books: Book[] = [];
    for (let k = 1; k <= 10; k++) {
      for (let n = 0; n < k; n++) books.push(book({ author: `Auteur ${k}` }));
    }
    const stats = computeStats(books, NOW);
    expect(stats.authors).toHaveLength(TOP_AUTHORS);
    expect(stats.authors[0]).toEqual({ name: "Auteur 10", count: 10 });
    expect(stats.authors[TOP_AUTHORS - 1]).toEqual({ name: "Auteur 3", count: 3 });
    expect(stats.totals.authors).toBe(10);
  });
});

describe("computeStats: publishers and tags", () => {
  it("ranks publishers, folding spellings", () => {
    const stats = computeStats(
      [book({ publisher: "Dargaud" }), book({ publisher: "dargaud" }), book({ publisher: "" }), book({ publisher: "Glénat" })],
      NOW
    );
    expect(stats.publishers).toEqual([
      { name: "Dargaud", count: 2 },
      { name: "Glénat", count: 1 },
    ]);
  });

  it("counts a tag once per book and folds its spellings", () => {
    const stats = computeStats(
      [book({ tags: ["SF", "sf", " "] }), book({ tags: ["Science-Fiction", "sf"] })],
      NOW
    );
    expect(stats.tags).toEqual([
      { name: "SF", count: 2 },
      { name: "Science-Fiction", count: 1 },
    ]);
  });

  it("keeps the top 10 tags", () => {
    const tags = Array.from({ length: 12 }, (_, i) => `tag${String(i).padStart(2, "0")}`);
    const stats = computeStats([book({ tags })], NOW);
    expect(stats.tags).toHaveLength(TOP_TAGS);
  });
});

describe("computeStats: decades", () => {
  it("gives every decade between the first and the last one, empty ones at 0", () => {
    const stats = computeStats([book({ year: 1985 }), book({ year: 2003 }), book({ year: 2007 })], NOW);
    expect(stats.decades).toEqual([
      { decade: 1980, before: false, count: 1 },
      { decade: 1990, before: false, count: 0 },
      { decade: 2000, before: false, count: 2 },
    ]);
  });

  it("ignores books without a year (year 0 or negative)", () => {
    const stats = computeStats([book({ year: 0 }), book({ year: -20 }), book({ year: 1999 })], NOW);
    expect(stats.decades).toEqual([{ decade: 1990, before: false, count: 1 }]);
  });

  it("groups everything older into one 'before' bar when the span is over 12 decades", () => {
    // 1850 to 2010 is 17 decades: the newest 11 get their own bar, the rest one "before 1910" bar.
    const stats = computeStats([book({ year: 1850 }), book({ year: 1960 }), book({ year: 2010 })], NOW);
    expect(stats.decades).toHaveLength(12);
    expect(stats.decades[0]).toEqual({ decade: 1910, before: true, count: 1 });
    expect(stats.decades[1]).toEqual({ decade: 1910, before: false, count: 0 });
    expect(stats.decades.find((d) => d.decade === 1960)).toEqual({ decade: 1960, before: false, count: 1 });
    expect(stats.decades[11]).toEqual({ decade: 2010, before: false, count: 1 });
  });

  it("keeps every decade when the span is exactly 12", () => {
    const stats = computeStats([book({ year: 1900 }), book({ year: 2010 })], NOW);
    expect(stats.decades).toHaveLength(12);
    expect(stats.decades.some((d) => d.before)).toBe(false);
  });
});

describe("computeStats: ratings", () => {
  it("rounds to whole stars, clamps to 1..5, and counts the unrated", () => {
    const stats = computeStats(
      [book({ rating: 4.4 }), book({ rating: 4.5 }), book({ rating: 0.3 }), book({ rating: 5.4 }), book({ rating: 0 })],
      NOW
    );
    expect(stats.ratingCounts).toEqual([1, 0, 0, 1, 2]);
    expect(stats.unrated).toBe(1);
    expect(stats.totals.rated).toBe(4);
    expect(stats.totals.averageRating).toBeCloseTo((4.4 + 4.5 + 0.3 + 5.4) / 4);
  });
});

describe("computeStats: books added per month", () => {
  it("covers the last 12 months, zeros included, across the year change", () => {
    const stats = computeStats(
      [
        book({ createdAt: new Date(2025, 0, 31, 23, 30).toISOString() }), // January 2025: outside the window
        book({ createdAt: new Date(2025, 1, 1, 0, 0).toISOString() }), // first month of the window
        book({ createdAt: new Date(2025, 11, 31, 23, 59).toISOString() }), // last day of 2025
        book({ createdAt: new Date(2026, 0, 1, 0, 1).toISOString() }), // first minute of 2026
        book({ createdAt: "2026-01-02" }), // a date alone is a local day, not UTC
        book({ createdAt: "not a date" }),
        book({}), // no date
        book({ createdAt: new Date(2026, 2, 3).toISOString() }), // in the future
      ],
      NOW
    );
    expect(stats.months).toHaveLength(12);
    expect(stats.months[0]).toEqual({ year: 2025, month: 1, count: 1 });
    expect(stats.months[10]).toEqual({ year: 2025, month: 11, count: 1 });
    expect(stats.months[11]).toEqual({ year: 2026, month: 0, count: 2 });
    expect(stats.months.slice(1, 10).every((m) => m.count === 0)).toBe(true);
  });
});

describe("computeStats: series with gaps", () => {
  const volumes = (title: string, numbers: string[], over: Partial<Book> = {}) =>
    numbers.map((volume) => book({ title, volume, kind: "Manga", ...over }));

  it("lists the missing whole-number volumes between the first and the last one owned", () => {
    const stats = computeStats(volumes("Monster", ["1", "2", "5", "6", "9"]), NOW);
    expect(stats.seriesGaps).toEqual([{ key: "monster", name: "Monster", missing: [3, 4, 7, 8] }]);
  });

  it("skips a series with no gap, and a series with one owned volume", () => {
    const stats = computeStats([...volumes("Beta", ["1", "2", "3"]), ...volumes("Solo", ["1", "4"])], NOW);
    expect(stats.seriesGaps.map((g) => g.name)).toEqual(["Solo"]);
  });

  it("sorts by fewest missing first", () => {
    const stats = computeStats(
      [...volumes("Gamma", ["1", "2", "4", "6"]), ...volumes("Alpha", ["1", "3"]), ...volumes("Monster", ["1", "4", "9"])],
      NOW
    );
    expect(stats.seriesGaps.map((g) => [g.name, g.missing])).toEqual([
      ["Alpha", [2]],
      ["Gamma", [3, 5]],
      ["Monster", [2, 3, 5, 6, 7, 8]],
    ]);
  });

  it("shows at most six series", () => {
    const books: Book[] = [];
    const names = ["Aldebaran", "Brocéliande", "Cassiopée", "Dorothée", "Eldorado", "Frontière", "Galaxie", "Hyperion"];
    names.forEach((name, k) => books.push(...volumes(name, ["1", String(k + 3)])));
    const stats = computeStats(books, NOW);
    expect(stats.seriesGaps).toHaveLength(MAX_SERIES_GAPS);
  });

  it("does not count a wishlist volume as owned", () => {
    const stats = computeStats(
      [...volumes("Alpha", ["1", "3"]), ...volumes("Alpha", ["2"], { status: "wishlist" })],
      NOW
    );
    expect(stats.seriesGaps).toEqual([{ key: "alpha", name: "Alpha", missing: [2] }]);
  });

  it("ignores volumes that are not whole numbers and gaps too wide to be real", () => {
    const stats = computeStats(
      [
        ...volumes("Delta", ["1", "2.5", "4"]),
        ...volumes("Epsilon", ["1", "2024"]),
        book({ title: "Epsilon", volume: "Intégrale", kind: "Manga" }),
      ],
      NOW
    );
    expect(stats.seriesGaps).toEqual([{ key: "delta", name: "Delta", missing: [2, 3] }]);
  });
});

describe("computeStats: to improve", () => {
  it("counts the library books without a cover, an ISBN or a rating", () => {
    const stats = computeStats(
      [
        book({ cover: "", isbn: "", rating: 0 }),
        book({ cover: "x.jpg", isbn: "9780000000002", rating: 3 }),
        book({ cover: "y.jpg", isbn: "", rating: 4 }),
        book({ cover: "", isbn: "", rating: 0, status: "wishlist" }),
      ],
      NOW
    );
    expect(stats.improve).toEqual({ withoutCover: 1, withoutIsbn: 2, withoutRating: 1 });
  });
});
