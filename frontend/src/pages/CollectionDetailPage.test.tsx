import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { AutoCollection, SeriesTotal } from "../collections/types";
import type { Book, Collection } from "../types";
import { CollectionDetailPage } from "./CollectionDetailPage";

const mocks = vi.hoisted(() => ({
  library: vi.fn(),
  auto: vi.fn(),
  totals: vi.fn(),
}));

vi.mock("../hooks/useLibraryData", () => ({ useLibraryData: () => mocks.library() }));
vi.mock("../hooks/useAutoCollections", () => ({ useAutoCollections: () => mocks.auto() }));
vi.mock("../hooks/useSeriesTotals", () => ({ useSeriesTotals: (queries: unknown) => mocks.totals(queries) }));

function book(overrides: Partial<Book> & Pick<Book, "id" | "title">): Book {
  return {
    kind: "Manga",
    author: "Makoto Yukimura",
    writer: "",
    artist: "",
    volume: "",
    publisher: "Kodansha",
    editorCollection: "",
    originalTitle: "",
    isbn: "",
    year: 2014,
    status: "owned",
    description: "",
    tags: [],
    cover: "",
    rating: 4.5,
    collectionIds: [],
    ...overrides,
  };
}

function collection(overrides: Partial<Collection> & Pick<Collection, "id" | "name">): Collection {
  return {
    description: "",
    accent: "from-violet-500 to-fuchsia-500",
    type: "Default",
    bookIds: [],
    ...overrides,
  };
}

function autoCollection(overrides: Partial<AutoCollection> & Pick<AutoCollection, "id" | "grouping" | "name">): AutoCollection {
  return {
    key: overrides.name.toLowerCase(),
    originalName: overrides.name,
    variants: [overrides.name],
    bookIds: [],
    kind: "Manga",
    pinned: false,
    ...overrides,
  };
}

interface Setup {
  books: Book[];
  collections?: Collection[];
  autos?: AutoCollection[];
  totals?: Record<string, SeriesTotal | undefined>;
}

/** Wires the mocked hooks and returns the library mock functions to assert on. */
function setup({ books, collections = [], autos = [], totals = {} }: Setup) {
  const lib = {
    books,
    collections,
    isLoading: false,
    addCollection: vi.fn().mockResolvedValue(undefined),
    updateCollection: vi.fn().mockResolvedValue(undefined),
    deleteCollection: vi.fn().mockResolvedValue(undefined),
    addBooksToCollection: vi.fn().mockResolvedValue(undefined),
    removeBooksFromCollection: vi.fn().mockResolvedValue(undefined),
  };
  mocks.library.mockReturnValue(lib);
  mocks.auto.mockReturnValue({
    result: { collections: autos, hidden: [] },
    findById: (id: string) => autos.find((auto) => auto.id === id),
    togglePin: vi.fn(),
    hide: vi.fn(),
  });
  mocks.totals.mockReturnValue({ totals, setManualTotal: vi.fn() });
  return lib;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/collections/:id" element={<CollectionDetailPage />} />
        <Route path="/collections" element={<p>Collections index</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("CollectionDetailPage", () => {
  beforeEach(() => {
    mocks.library.mockReset();
    mocks.auto.mockReset();
    mocks.totals.mockReset();
  });

  it("shows the volume tracker with missing volumes for a saved series", () => {
    const books = [
      book({ id: "b1", title: "Vinland Saga", volume: "1" }),
      book({ id: "b2", title: "Vinland Saga", volume: "2" }),
      book({ id: "b3", title: "Vinland Saga", volume: "3", status: "reading" }),
    ];
    setup({
      books,
      collections: [collection({ id: "c1", name: "Vinland Saga", type: "Series", bookIds: ["b1", "b2", "b3"] })],
      totals: { c1: { total: 5, ongoing: false, source: "anilist", fetchedAt: 0 } },
    });

    renderAt("/collections/c1");

    expect(screen.getByText("3 / 5 owned")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Missing vol. 4" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Missing vol. 5" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Missing vol. 1" })).toBeNull();
  });

  it("offers Save as collection and no remove buttons for an automatic collection", () => {
    const books = [
      book({ id: "b1", title: "Vinland Saga", volume: "1" }),
      book({ id: "b2", title: "Vinland Saga", volume: "2" }),
    ];
    const autoId = "author:makoto yukimura";
    setup({
      books,
      autos: [autoCollection({ id: autoId, grouping: "author", name: "Makoto Yukimura", bookIds: ["b1", "b2"] })],
    });

    renderAt(`/collections/${encodeURIComponent(autoId)}`);

    expect(screen.getByRole("button", { name: "Save as collection" })).not.toBeNull();
    expect(screen.queryAllByRole("button", { name: /from collection/ })).toHaveLength(0);
  });

  it("removes a book from a saved collection", () => {
    const dune = book({ id: "b9", title: "Dune", kind: "Book", author: "Frank Herbert", year: 1965 });
    const lib = setup({
      books: [dune],
      collections: [collection({ id: "c2", name: "Favourites", bookIds: ["b9"] })],
    });

    renderAt("/collections/c2");
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove Dune from collection" }));
    expect(lib.removeBooksFromCollection).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove Dune from collection" }));
    expect(confirm).toHaveBeenCalledTimes(2);

    expect(lib.removeBooksFromCollection).toHaveBeenCalledWith("c2", ["b9"]);
  });

  it("adds the books picked in the drawer to a saved collection", () => {
    const dune = book({ id: "b9", title: "Dune", kind: "Book", author: "Frank Herbert", year: 1965 });
    const hyperion = book({ id: "b4", title: "Hyperion", kind: "Book", author: "Dan Simmons", year: 1989 });
    const lib = setup({
      books: [dune, hyperion],
      collections: [collection({ id: "c2", name: "Favourites", bookIds: ["b9"] })],
    });

    renderAt("/collections/c2");
    fireEvent.click(screen.getByRole("button", { name: "+ Add books" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Hyperion/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add 1 book" }));

    expect(lib.addBooksToCollection).toHaveBeenCalledWith("c2", ["b4"]);
  });

  it("shows a not-found state with a link back for an unknown id", () => {
    setup({ books: [] });

    renderAt("/collections/unknown-id");

    expect(screen.getByText("Collection not found")).not.toBeNull();
    expect(screen.getByRole("link", { name: "Back to collections" }).getAttribute("href")).toBe("/collections");
  });
});
