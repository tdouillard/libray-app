import { act, renderHook, waitFor } from "@testing-library/react";
import type { Book, Collection } from "../types";
import { useLibraryData, type DeletedBooks } from "./useLibraryData";

const api = vi.hoisted(() => ({
  getBooks: vi.fn(),
  getCollections: vi.fn(),
  addBooksToCollection: vi.fn().mockResolvedValue(undefined),
  updateBooks: vi.fn().mockResolvedValue(undefined),
  deleteBooks: vi.fn().mockResolvedValue(undefined),
  restoreBooks: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/libraryApi", () => ({ libraryApi: api }));

const book = (id: string, collectionIds: string[] = []): Book => ({
  id, kind: "Book", title: `Title ${id}`, author: "", writer: "", artist: "", volume: "", publisher: "", editorCollection: "",
  originalTitle: "", isbn: "", year: 2000, status: "owned", description: "", tags: [], cover: "", rating: 0, collectionIds,
});
const collection: Collection = { id: "c1", name: "Theme", description: "", accent: "", type: "Theme", bookIds: ["b"] };

async function loaded() {
  const { result } = renderHook(() => useLibraryData());
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  return result;
}

describe("useLibraryData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getBooks.mockResolvedValue([book("a"), book("b", ["c1"]), book("c")]);
    api.getCollections.mockResolvedValue([collection]);
  });

  it("says why the library could not be loaded, and loads it on a new try", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    api.getBooks.mockRejectedValueOnce(new Error("Network down"));
    const result = await loaded();
    expect(result.current.loadError).toBe("Network down");
    expect(result.current.books).toEqual([]);

    await act(async () => void (await result.current.refreshLibrary()));
    expect(result.current.loadError).toBeNull();
    expect(result.current.books).toHaveLength(3);
    log.mockRestore();
  });

  it("changes many books at once", async () => {
    const result = await loaded();
    await act(() => result.current.updateBooks(["a", "c"], { status: "reading" }));
    expect(api.updateBooks).toHaveBeenCalledWith(["a", "c"], { status: "reading" });
    expect(result.current.books.map((b) => b.status)).toEqual(["reading", "owned", "reading"]);
  });

  it("deletes books and puts them back at their place, in their collections", async () => {
    const result = await loaded();
    let removed: DeletedBooks = [];
    await act(async () => {
      removed = await result.current.deleteBooks(["a", "b"]);
    });
    expect(result.current.books.map((b) => b.id)).toEqual(["c"]);
    expect(result.current.collections[0].bookIds).toEqual([]);

    await act(() => result.current.restoreBooks(removed));
    expect(result.current.books.map((b) => b.id)).toEqual(["a", "b", "c"]);
    expect(result.current.collections[0].bookIds).toEqual(["b"]);
  });

  it("keeps the books when the deletion fails", async () => {
    const result = await loaded();
    api.deleteBooks.mockRejectedValueOnce(new Error("no"));
    await expect(act(() => result.current.deleteBooks(["a"]))).rejects.toThrow("no");
    expect(result.current.books).toHaveLength(3);
  });
});
