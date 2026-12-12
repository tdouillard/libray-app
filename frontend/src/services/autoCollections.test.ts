import { describe, expect, it } from "vitest";
import {
  DEFAULT_PREFS,
  DEFAULT_SETTINGS,
  computeAutoCollections,
  diffSnapshots,
  snapshotOf,
  volumeNumber,
} from "./autoCollections";
import type { Book, Collection } from "../types";
import type { AutoCollectionPrefs, AutoCollectionSettings } from "../collections/types";

const book = (id: string, over: Partial<Book> = {}): Book => ({
  id, kind: "Book", title: id, author: "", writer: "", artist: "", volume: "", publisher: "", editorCollection: "",
  originalTitle: "", isbn: "", year: 2020, status: "owned", description: "", tags: [], cover: "", rating: 0,
  collectionIds: [], ...over,
});

const saved = (id: string, name: string): Collection => ({
  id, name, description: "", accent: "", type: "Default", bookIds: [],
});

interface Options {
  saved?: Collection[];
  settings?: AutoCollectionSettings;
  prefs?: Partial<AutoCollectionPrefs>;
}

const compute = (books: Book[], opts: Options = {}) =>
  computeAutoCollections(books, opts.saved ?? [], opts.settings ?? DEFAULT_SETTINGS, { ...DEFAULT_PREFS, ...opts.prefs });

const ids = (list: { id: string }[]) => list.map((item) => item.id);

describe("volumeNumber", () => {
  it("reads leading numbers with common prefixes", () => {
    expect(volumeNumber("12")).toBe(12);
    expect(volumeNumber("2.5")).toBe(2.5);
    expect(volumeNumber("T12")).toBe(12);
    expect(volumeNumber("Vol. 3")).toBe(3);
    expect(volumeNumber("tome 4")).toBe(4);
  });

  it("returns null when there is no leading number", () => {
    expect(volumeNumber("Intégrale")).toBeNull();
    expect(volumeNumber("")).toBeNull();
  });
});

describe("series", () => {
  it("merges spelling variants of the same series", () => {
    const r = compute([
      book("b1", { kind: "Manga", title: "Vinland Saga", volume: "1" }),
      book("b2", { kind: "Manga", title: "vinland saga", volume: "2" }),
      book("b3", { kind: "Manga", title: "Vinland Saga, Tome 3", volume: "3" }),
    ]);
    expect(r.collections).toHaveLength(1);
    expect(r.collections[0]).toMatchObject({
      id: "series:vinland saga",
      grouping: "series",
      name: "Vinland Saga",
      originalName: "Vinland Saga",
      bookIds: ["b1", "b2", "b3"],
      kind: "Manga",
      pinned: false,
    });
    expect(r.collections[0].variants).toEqual(["Vinland Saga", "vinland saga"]);
  });

  it("never forms a series from a book without volume or original title", () => {
    const r = compute([
      book("n1", { title: "Dune", author: "" }),
      book("n2", { title: "Dune", author: "" }),
    ]);
    expect(r.collections.filter((c) => c.grouping === "series")).toHaveLength(0);
  });

  it("keys a series by its original title when set", () => {
    const r = compute([
      book("h1", { title: "Le Hobbit", volume: "1", originalTitle: "The Hobbit" }),
      book("h2", { title: "Bilbo le Hobbit", volume: "2", originalTitle: "The Hobbit" }),
    ]);
    const series = r.collections.find((c) => c.grouping === "series");
    expect(series).toMatchObject({ id: "series:the hobbit", originalTitle: "The Hobbit", bookIds: ["h1", "h2"] });
  });

  const seriesOf = (books: Book[]) =>
    compute(books).collections.filter((c) => c.grouping === "series").map((c) => ({ name: c.name, bookIds: c.bookIds }));

  it("keeps volumes together when only some of them carry the original title", () => {
    const books = [1, 2, 3, 4].map((n) =>
      book(`k${n}`, { kind: "Manga", title: "Kujô l'implacable", volume: String(n), originalTitle: n % 2 ? "Kujo no taizai" : "" })
    );
    const r = compute(books);
    expect(r.collections.filter((c) => c.grouping === "series")).toEqual([
      expect.objectContaining({ id: "series:kujo no taizai", name: "Kujô l'implacable", bookIds: ["k1", "k2", "k3", "k4"] }),
    ]);
  });

  it("joins a volume whose original title is another volume's title", () => {
    expect(
      seriesOf([
        book("m1", { kind: "Manga", title: "Monster.", volume: "1", originalTitle: "Monsutā : kanzenban" }),
        book("m2", { kind: "Manga", title: "Monster.", volume: "2" }),
        book("m6", { kind: "Manga", title: "Monster Intégrale Deluxe (Big Kana)", volume: "6", originalTitle: "MONSTER" }),
      ])
    ).toEqual([{ name: "Monster", bookIds: ["m1", "m2", "m6"] }]);
  });

  it("reads volume wording left in titles (T06, Épisode II, Première partie)", () => {
    expect(
      seriesOf([
        book("b1", { kind: "Manga", title: "Black-box", volume: "1" }),
        book("b6", { kind: "Manga", title: "Black-Box T06" }),
        book("l1", { kind: "BD", title: "Les guerres de Lucas" }),
        book("l2", { kind: "BD", title: "Les guerres de Lucas. Épisode II" }),
        book("a2", { kind: "BD", title: "L'âge d'eau. Deuxième partie" }),
        book("a1", { kind: "BD", title: "L'âge d'eau. Première partie" }),
      ])
    ).toEqual([
      { name: "Black-box", bookIds: ["b1", "b6"] },
      { name: "L'âge d'eau", bookIds: ["a1", "a2"] },
      { name: "Les guerres de Lucas", bookIds: ["l2", "l1"] },
    ]);
  });

  it("uses a collection field that names a series (starts a title, or one writer)", () => {
    const r = compute([
      book("y1", { kind: "BD", title: "Yojimbot", volume: "1", editorCollection: "Yojimbot" }),
      book("y2", { kind: "BD", title: "Nuits de rouille", editorCollection: "Yojimbot" }),
      book("c2", { kind: "BD", title: "Le Convoyeur - La Cité des mille flèches", volume: "2", editorCollection: "Le convoyeur" }),
      book("c3", { kind: "BD", title: "La saison des spores", editorCollection: "Le convoyeur" }),
      book("t1", { kind: "BD", title: "Coeur", writer: "Tristan Roulot", editorCollection: "Talion" }),
      book("t2", { kind: "BD", title: "Racines", writer: "Tristan Roulot", editorCollection: "Talion" }),
    ]);
    const series = r.collections.filter((c) => c.grouping === "series").map((c) => [c.name, c.bookIds]);
    expect(series).toEqual([
      ["Le convoyeur", ["c2", "c3"]],
      ["Talion", ["t1", "t2"]],
      ["Yojimbot", ["y1", "y2"]],
    ]);
    // The same books as a "Theme" (imprint) collection would only repeat the series.
    expect(r.collections.filter((c) => c.grouping === "imprint")).toEqual([]);
  });

  it("leaves a series to the saved Series collection named after it or after one of its volumes", () => {
    const books = [
      book("k1", { kind: "Manga", title: "Kujô l'implacable", volume: "1", originalTitle: "Kujo no taizai" }),
      book("k2", { kind: "Manga", title: "Kujô l'implacable", volume: "2" }),
      book("m1", { kind: "Manga", title: "Monster.", volume: "1" }),
      book("m6", { kind: "Manga", title: "Monster Intégrale Deluxe (Big Kana)", volume: "6", originalTitle: "MONSTER" }),
    ];
    const asSeries = (id: string, name: string): Collection => ({ ...saved(id, name), type: "Series" });
    const r = compute(books, { saved: [asSeries("c1", "Kujô l'implacable"), asSeries("c2", "Monster Intégrale Deluxe (Big Kana)")] });
    expect(r.collections.filter((c) => c.grouping === "series")).toEqual([]);
  });

  it("keeps a real imprint as an imprint", () => {
    const r = compute([
      book("s1", { kind: "BD", title: "Sykes", writer: "Dimitri Armand", editorCollection: "Signé" }),
      book("s2", { kind: "BD", title: "Old Pa Anderson", writer: "Yves H.", editorCollection: "Signé" }),
      book("p1", { kind: "Manga", title: "Black-box", volume: "1", writer: "Tsutomu Takahashi", editorCollection: "Pika seinen" }),
      book("p2", { kind: "Manga", title: "Black-box", volume: "2", writer: "Tsutomu Takahashi", editorCollection: "Pika seinen" }),
      book("p3", { kind: "Manga", title: "Sidooh", volume: "1", writer: "Tsutomu Takahashi", editorCollection: "Pika seinen" }),
    ]);
    expect(r.collections.filter((c) => c.grouping === "series").map((c) => c.name)).toEqual(["Black-box"]);
    expect(r.collections.filter((c) => c.grouping === "imprint").map((c) => c.name).sort()).toEqual(["Pika seinen", "Signé"]);
  });

  it("drops wishlist books by default and counts them when the setting is on", () => {
    const books = [
      book("a1", { kind: "Manga", title: "Akira", volume: "1" }),
      book("a2", { kind: "Manga", title: "Akira", volume: "2", status: "wishlist" }),
    ];
    const byDefault = compute(books);
    expect(byDefault.collections.filter((c) => c.grouping === "series")).toHaveLength(0);

    const withWishlist = compute(books, { settings: { ...DEFAULT_SETTINGS, countWishlist: true } });
    expect(withWishlist.collections.find((c) => c.id === "series:akira")?.bookIds).toEqual(["a1", "a2"]);
  });

  it("sorts member books by volume, unnumbered last", () => {
    const r = compute([
      book("v10", { kind: "Manga", title: "Blame", volume: "10" }),
      book("v2", { kind: "Manga", title: "Blame", volume: "2" }),
      book("vint", { kind: "Manga", title: "Blame", volume: "Intégrale" }),
      book("v1", { kind: "Manga", title: "Blame", volume: "1" }),
    ]);
    expect(r.collections[0].bookIds).toEqual(["v1", "v2", "v10", "vint"]);
  });

  it("is shadowed by a saved collection with the same normalized name", () => {
    const r = compute(
      [
        book("a1", { kind: "Manga", title: "Akira", volume: "1" }),
        book("a2", { kind: "Manga", title: "Akira", volume: "2" }),
      ],
      { saved: [saved("s1", "  AKIRA! ")] }
    );
    expect(ids(r.collections)).not.toContain("series:akira");
  });
});

describe("author / artist", () => {
  const bd = (id: string, writer: string, artist: string, volume: string) =>
    book(id, { kind: "BD", title: `XIII ${volume}`, writer, artist, volume });

  it("puts a BD with writer and artist in two author collections", () => {
    const r = compute([
      bd("1", "Jean Van Hamme", "William Vance", "1"),
      bd("2", "Jean Van Hamme", "William Vance", "2"),
    ]);
    const authors = ids(r.collections).filter((id) => id.startsWith("author:")).sort();
    expect(authors).toEqual(["author:jean van hamme", "author:william vance"]);
  });

  it("puts a BD whose writer and artist are the same person in one author collection", () => {
    const r = compute([bd("1", "Moebius", "moebius", "1"), bd("2", "Moebius", "moebius", "2")]);
    const people = r.collections.filter((c) => c.grouping !== "series");
    expect(ids(people)).toEqual(["author:moebius"]);
    expect(people[0].name).toBe("Moebius");
  });

  it("drops an artist collection identical to the author collection with the same key", () => {
    const r = compute([bd("1", "Moebius", "Moebius", "1"), bd("2", "Moebius", "Moebius", "2")]);
    expect(r.collections.some((c) => c.grouping === "artist")).toBe(false);
  });

  it("keeps an artist collection whose books differ from the author collection", () => {
    const r = compute([
      bd("1", "A", "B", "1"),
      bd("2", "C", "B", "2"),
      bd("3", "B", "D", "3"),
    ]);
    const artist = r.collections.find((c) => c.id === "artist:b");
    expect(artist?.bookIds).toEqual(["1", "2"]);
  });

  it("keeps the whole author field of a book as one name", () => {
    const r = compute([
      book("p1", { author: "Ann X, Bob Y", title: "P1" }),
      book("p2", { author: "Ann X, Bob Y", title: "P2" }),
    ]);
    expect(ids(r.collections)).toEqual(["author:ann x bob y"]);
    expect(r.collections[0].name).toBe("Ann X, Bob Y");
  });
});

describe("publisher and thresholds", () => {
  it("needs three books for a publisher by default", () => {
    const two = compute([
      book("p1", { publisher: "Glénat" }),
      book("p2", { publisher: "Glenat" }),
    ]);
    expect(two.collections.some((c) => c.grouping === "publisher")).toBe(false);

    const three = compute([
      book("p1", { publisher: "Glénat" }),
      book("p2", { publisher: "Glenat" }),
      book("p3", { publisher: "GLÉNAT" }),
    ]);
    expect(three.collections.find((c) => c.id === "publisher:glenat")?.bookIds).toEqual(["p1", "p2", "p3"]);
  });

  it("needs three books for a tag by default", () => {
    const r = compute([book("t1", { tags: ["Shonen"] }), book("t2", { tags: ["Shonen"] })], {
      settings: { ...DEFAULT_SETTINGS, enabled: { ...DEFAULT_SETTINGS.enabled, tag: true } },
    });
    expect(r.collections.some((c) => c.grouping === "tag")).toBe(false);
  });
});

describe("prefs", () => {
  const akira = [
    book("a1", { kind: "Manga", title: "Akira", volume: "1" }),
    book("a2", { kind: "Manga", title: "Akira", volume: "2" }),
  ];
  const ann = [
    book("x1", { author: "Ann X", title: "First" }),
    book("x2", { author: "Ann X", title: "Second" }),
  ];

  it("renames, pins and moves hidden collections out of the visible list", () => {
    const r = compute([...akira, ...ann], {
      prefs: {
        pinned: ["series:akira"],
        renamed: { "series:akira": "Akira (manga)" },
        hidden: ["author:ann x"],
      },
    });
    expect(r.collections[0]).toMatchObject({
      id: "series:akira",
      name: "Akira (manga)",
      originalName: "Akira",
      pinned: true,
    });
    expect(ids(r.collections)).not.toContain("author:ann x");
    expect(ids(r.hidden)).toEqual(["author:ann x"]);
  });

  it("puts pinned collections first", () => {
    const r = compute([...akira, ...ann], { prefs: { pinned: ["author:ann x"] } });
    expect(ids(r.collections)[0]).toBe("author:ann x");
  });
});

describe("snapshots", () => {
  it("records name, grouping and count per collection", () => {
    const r = compute([
      book("a1", { kind: "Manga", title: "Akira", volume: "1" }),
      book("a2", { kind: "Manga", title: "Akira", volume: "2" }),
    ]);
    expect(snapshotOf(r.collections)).toEqual({
      "series:akira": { name: "Akira", grouping: "series", count: 2 },
    });
  });

  it("diffs created, updated and removed in that order", () => {
    const prev = {
      a: { name: "A", grouping: "series" as const, count: 2 },
      b: { name: "B", grouping: "author" as const, count: 1 },
    };
    const next = {
      a: { name: "A", grouping: "series" as const, count: 3 },
      c: { name: "C", grouping: "publisher" as const, count: 4 },
    };
    const events = diffSnapshots(prev, next, 1000);
    expect(events).toEqual([
      { id: "1000-c-created", at: 1000, kind: "created", collectionId: "c", grouping: "publisher", name: "C" },
      { id: "1000-a-updated", at: 1000, kind: "updated", collectionId: "a", grouping: "series", name: "A", delta: 1 },
      { id: "1000-b-removed", at: 1000, kind: "removed", collectionId: "b", grouping: "author", name: "B" },
    ]);
  });

  it("reports nothing when nothing changed", () => {
    const same = { a: { name: "A", grouping: "series" as const, count: 2 } };
    expect(diffSnapshots(same, { ...same }, 5)).toEqual([]);
  });
});
