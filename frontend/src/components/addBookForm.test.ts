import { changeKind, EMPTY_DRAFT } from "./addBookForm";

describe("changeKind", () => {
  it("moves the author to the writer", () => {
    expect(changeKind({ ...EMPTY_DRAFT, author: "Goscinny" }, "BD")).toMatchObject({ kind: "BD", writer: "Goscinny", artist: "" });
  });

  it("keeps the writer and the artist apart after a trip through Book", () => {
    const bd = { ...EMPTY_DRAFT, kind: "BD" as const, writer: "Goscinny", artist: "Uderzo" };
    const book = changeKind(bd, "Book");
    expect(book.author).toBe("Goscinny, Uderzo");
    expect(changeKind(book, "BD")).toMatchObject({ writer: "Goscinny", artist: "Uderzo" });
  });

  it("does not bring back a name that was corrected", () => {
    const bd = changeKind({ ...EMPTY_DRAFT, author: "Gosciny" }, "BD");
    expect(changeKind({ ...bd, writer: "Goscinny" }, "Book").author).toBe("Goscinny");
  });
});
