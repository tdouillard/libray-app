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

  it("marks a match in the middle of the text", () => {
    expect(highlightParts("Le Bâtard de Kosigan", "BATARD")).toEqual([
      { text: "Le ", hit: false },
      { text: "Bâtard", hit: true },
      { text: " de Kosigan", hit: false },
    ]);
  });
});
