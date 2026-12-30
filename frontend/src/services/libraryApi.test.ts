import type { Book } from "../types";
import { libraryApi } from "./libraryApi";

const rest = vi.hoisted(() => vi.fn().mockResolvedValue([]));
vi.mock("./hub", () => ({ rest }));

const book: Book = {
  id: "b1", kind: "Book", title: "Dune", author: "Frank Herbert", writer: "", artist: "", volume: "", publisher: "", editorCollection: "",
  originalTitle: "", isbn: "", year: 1965, status: "owned", description: "", tags: [], cover: "", rating: 0, collectionIds: ["c1"],
  createdAt: "2026-01-02T00:00:00Z",
};

describe("libraryApi, many books", () => {
  beforeEach(() => void rest.mockClear());

  it("cuts a long list of ids into several requests", async () => {
    await libraryApi.updateBooks(Array.from({ length: 150 }, (_, i) => `id${i}`), { status: "reading" });
    expect(rest).toHaveBeenCalledTimes(2);
    expect(rest.mock.calls[0][1]).toEqual({ method: "PATCH", body: { status: "reading" } });
    expect(rest.mock.calls[1][0]).toContain("id149");
  });

  it("reads and writes who the book is lent to", async () => {
    rest.mockResolvedValueOnce([{ id: "b1", isbn: "", title: "Dune", author: "", year: 0, status: "owned", description: "", tags: [], cover: "", rating: 0, lent_to: "Alice" }]);
    expect((await libraryApi.getBooks())[0].lentTo).toBe("Alice");
    await libraryApi.updateBook("b1", { lentTo: "  Bob " });
    expect(rest.mock.calls[1][1]).toEqual({ method: "PATCH", body: { lent_to: "Bob" } });
    await libraryApi.updateBook("b1", { lentTo: "" });
    expect(rest.mock.calls[2][1]).toEqual({ method: "PATCH", body: { lent_to: "" } });
  });

  it("leaves lent_to out of a book that does not set it", async () => {
    await libraryApi.updateBook("b1", { status: "reading" });
    expect(rest.mock.calls[0][1]).toEqual({ method: "PATCH", body: { status: "reading" } });
  });

  it("never sends a delete without ids", async () => {
    await libraryApi.deleteBooks([]);
    expect(rest).not.toHaveBeenCalled();
  });

  it("restores a book with its id, its date and its collections", async () => {
    await libraryApi.restoreBooks([book]);
    expect(rest.mock.calls[0]).toEqual(["/books", { method: "POST", body: [expect.objectContaining({ id: "b1", created_at: book.createdAt })] }]);
    expect(rest.mock.calls[1]).toEqual(["/collection_books", { method: "POST", body: [{ collection_id: "c1", book_id: "b1" }] }]);
  });
});
