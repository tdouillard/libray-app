import { highlightParts, matchesSharedQuery } from "./sharedSearch";

const book = { title: "Le Bâtard de Kosigan", author: "Pierre Pevel", isbn: "978-2-07-044836-3", kind: "Book" };

describe("matchesSharedQuery", () => {
  it("matches everything for an empty query", () => {
    expect(matchesSharedQuery(book, "   ")).toBe(true);
  });

  it("matches the type (Book / BD / Manga), regardless of case", () => {
    const bd = { title: "Blacksad", author: "Juan Díaz Canales", isbn: "9782505004509", kind: "BD" };
    const manga = { title: "Berserk", author: "Kentaro Miura", isbn: "9781593070120", kind: "Manga" };
    expect(matchesSharedQuery(bd, "bd")).toBe(true);
    expect(matchesSharedQuery(bd, "BD")).toBe(true);
    expect(matchesSharedQuery(manga, "manga")).toBe(true);
    expect(matchesSharedQuery(manga, "book")).toBe(false);
    expect(matchesSharedQuery(book, "book")).toBe(true);
  });

  it("matches title and author regardless of case", () => {
    expect(matchesSharedQuery(book, "KOSIGAN")).toBe(true);
    expect(matchesSharedQuery(book, "pevel")).toBe(true);
  });

  it("ignores accents in both directions", () => {
    expect(matchesSharedQuery(book, "batard")).toBe(true);
    expect(matchesSharedQuery({ title: "", author: "Éric Chevillard", isbn: "", kind: "" }, "eric")).toBe(true);
  });

  it("matches the ISBN with or without hyphens and spaces", () => {
    expect(matchesSharedQuery(book, "9782070448363")).toBe(true);
    expect(matchesSharedQuery(book, "978-2-07")).toBe(true);
    expect(matchesSharedQuery(book, "978 2 07 0448")).toBe(true);
  });

  it("does not match unrelated text", () => {
    expect(matchesSharedQuery(book, "dune")).toBe(false);
    expect(matchesSharedQuery(book, "9789999")).toBe(false);
  });

  it("matches an ISBN-13 by its ISBN-10, and the other way round", () => {
    const stored13 = { title: "Dune", author: "Frank Herbert", isbn: "9782070612888", kind: "Book" };
    const stored10 = { ...stored13, isbn: "2070612880" };
    expect(matchesSharedQuery(stored13, "2-07-061288-0")).toBe(true);
    expect(matchesSharedQuery(stored10, "9782070612888")).toBe(true);
    expect(matchesSharedQuery(stored13, "2012100015")).toBe(false);
    expect(matchesSharedQuery(stored13, "2070612881")).toBe(false);
  });
});

describe("highlightParts", () => {
  it("returns the text unchanged when nothing matches", () => {
    expect(highlightParts("Dune", "xyz")).toEqual([{ text: "Dune", hit: false }]);
  });

  it("marks the matching part, keeping accents in place", () => {
    expect(highlightParts("Éric Chevillard", "eric")).toEqual([
      { text: "Éric", hit: true },
      { text: " Chevillard", hit: false },
    ]);
  });

  it("highlights the whole ISBN when the query is the same ISBN in another form", () => {
    expect(highlightParts("9782070612888", "2070612880")).toEqual([{ text: "9782070612888", hit: true }]);
    expect(highlightParts("2070612880", "978-2-07-061288-8")).toEqual([{ text: "2070612880", hit: true }]);
  });

  it("does not highlight a title for an ISBN query", () => {
    expect(highlightParts("Le Bâtard de Kosigan", "2070612880")).toEqual([{ text: "Le Bâtard de Kosigan", hit: false }]);
    expect(highlightParts("1984", "9782070612888")).toEqual([{ text: "1984", hit: false }]);
  });

  it("marks a match in the middle of the text", () => {
    expect(highlightParts("Le Bâtard de Kosigan", "BATARD")).toEqual([
      { text: "Le ", hit: false },
      { text: "Bâtard", hit: true },
      { text: " de Kosigan", hit: false },
    ]);
  });
});
