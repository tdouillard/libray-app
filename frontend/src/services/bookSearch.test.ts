import type { Book } from "../types";
import { findDuplicate, foldText, matchesBook } from "./bookSearch";

const book = (overrides: Partial<Book>): Book => ({
  id: "1", kind: "Book", title: "", author: "", writer: "", artist: "", volume: "", publisher: "", editorCollection: "",
  originalTitle: "", isbn: "", year: 2000, status: "owned", description: "", tags: [], cover: "", rating: 0, collectionIds: [],
  ...overrides,
});

describe("foldText", () => {
  it("drops accents, case, ligatures and apostrophes", () => {
    expect(foldText("  L’Œuvre  d'Astérix ")).toBe("loeuvre dasterix");
  });
});

describe("matchesBook", () => {
  const asterix = book({ title: "Astérix le Gaulois", author: "René Goscinny", publisher: "Hachette", isbn: "978-2-01-210133-3", tags: ["humour"] });

  it("finds a book without the accents, and with the words in any order", () => {
    expect(matchesBook(asterix, "goscinny asterix")).toBe(true);
    expect(matchesBook(asterix, "asterix tolkien")).toBe(false);
  });
  it("looks in the publisher, the tags and the ISBN, with or without dashes", () => {
    for (const query of ["hachette", "HUMOUR", "9782012101333", "978-2-01"]) expect(matchesBook(asterix, query)).toBe(true);
  });
  it("matches everything with an empty query", () => {
    expect(matchesBook(asterix, "  ")).toBe(true);
  });
  it("finds an ISBN-13 book by its ISBN-10, with or without separators", () => {
    const stored = book({ title: "Dune", isbn: "9782070612888" });
    for (const query of ["2070612880", "2-07-061288-0", "2 07 061288 0"]) expect(matchesBook(stored, query)).toBe(true);
  });
  it("finds an ISBN-10 book by its ISBN-13", () => {
    expect(matchesBook(book({ title: "Dune", isbn: "2070612880" }), "9782070612888")).toBe(true);
  });
  it("does not match another valid ISBN, nor an ISBN with a wrong check digit", () => {
    const stored = book({ title: "Dune", isbn: "2070612880" });
    expect(matchesBook(stored, "2012100015")).toBe(false);
    expect(matchesBook(stored, "2070612881")).toBe(false);
  });
});

describe("findDuplicate", () => {
  const library = [book({ id: "a", title: "Vagabond", volume: "1", isbn: "9782012101333" }), book({ id: "b", title: "Vagabond", volume: "2" })];

  it("finds the same ISBN whatever the title", () => {
    expect(findDuplicate(library, { isbn: "978-2-01-210133-3", title: "Other", volume: "" })?.id).toBe("a");
  });
  it("finds the same title only with the same volume", () => {
    expect(findDuplicate(library, { isbn: "", title: "VAGABOND", volume: "2" })?.id).toBe("b");
    expect(findDuplicate(library, { isbn: "", title: "Vagabond", volume: "3" })).toBeUndefined();
  });
  it("never matches an empty title", () => {
    expect(findDuplicate([book({ title: "" })], { isbn: "", title: "", volume: "" })).toBeUndefined();
  });
});
