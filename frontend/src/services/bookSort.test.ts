import { sortBooks } from "./bookSort";
import type { Book } from "../types";

function makeBook(overrides: Partial<Book> & Pick<Book, "id">): Book {
  return {
    kind: "Book",
    title: "Title",
    author: "Author",
    writer: "",
    artist: "",
    volume: "",
    publisher: "",
    editorCollection: "",
    originalTitle: "",
    isbn: "",
    year: 2000,
    status: "owned",
    description: "",
    tags: [],
    cover: "",
    rating: 0,
    collectionIds: [],
    ...overrides,
  };
}

const ids = (books: Book[]) => books.map((book) => book.id);

describe("sortBooks", () => {
  const library = [
    makeBook({ id: "v10", title: "Vagabond", volume: "10", author: "Inoue" }),
    makeBook({ id: "dune", title: "Dune", author: "Frank Herbert", year: 1965, rating: 4 }),
    makeBook({ id: "v2", title: "Vagabond", volume: "2", author: "Inoue" }),
    makeBook({ id: "emile", title: "Émile", author: "Zola", year: 1870, rating: 2.5 }),
    makeBook({ id: "berserk", title: "Berserk", author: "Miura", year: 0, rating: 5, volume: "1" }),
    makeBook({ id: "eragon", title: "Eragon", author: "Paolini", year: 2002 }),
  ];

  it("keeps the library order for recent", () => {
    expect(ids(sortBooks(library, "recent", "en-GB"))).toEqual(ids(library));
  });

  it("sorts titles accent-free and numerically, then by volume", () => {
    const sorted = ids(sortBooks(library, "title", "en-GB"));
    // "Émile" sorts with the E's, and Vagabond 2 comes before Vagabond 10.
    expect(sorted).toEqual(["berserk", "dune", "emile", "eragon", "v2", "v10"]);
  });

  it("sorts authors, breaking ties by series and volume", () => {
    expect(ids(sortBooks(library, "author", "en-GB"))).toEqual(["dune", "v2", "v10", "berserk", "eragon", "emile"]);
  });

  it("sorts by rating, high first, unrated last", () => {
    expect(ids(sortBooks(library, "rating", "en-GB"))).toEqual(["berserk", "dune", "emile", "eragon", "v2", "v10"]);
  });

  it("sorts by year, newest first, unknown years last", () => {
    expect(ids(sortBooks(library, "year", "en-GB"))).toEqual(["eragon", "v2", "v10", "dune", "emile", "berserk"]);
  });

  it("sorts by series, then volume, then title", () => {
    const sorted = ids(sortBooks(library, "series", "en-GB"));
    expect(sorted).toEqual(["berserk", "dune", "emile", "eragon", "v2", "v10"]);
  });

  it("does not modify the array it is given", () => {
    const copy = [...library];
    sortBooks(library, "title", "en-GB");
    expect(library).toEqual(copy);
  });
});
