import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { GROUPING_TO_TYPE } from "../collections/types";
import { CollectionsPage } from "./CollectionsPage";

const mocks = vi.hoisted(() => ({
  setPrefs: vi.fn(),
  hide: vi.fn(),
  addCollection: vi.fn().mockResolvedValue(undefined),
  deleteCollection: vi.fn().mockResolvedValue(undefined),
  kind: "all" as string,
  loadError: { current: null as string | null },
  refreshLibrary: vi.fn(),
}));

const fixtures = vi.hoisted(() => {
  const book = (id: string, title: string, author: string, volume: string) => ({
    id,
    kind: "Book",
    title,
    author,
    writer: "",
    artist: "",
    volume,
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
  });

  const books = [
    { ...book("b1", "Vinland Saga", "Makoto Yukimura", "1"), kind: "Manga" },
    { ...book("b2", "Vinland Saga", "Makoto Yukimura", "2"), kind: "Manga" },
    book("b3", "Dune", "Frank Herbert", ""),
    book("b4", "Dune Messiah", "Frank Herbert", ""),
    book("b5", "A Christmas Carol", "Charles Dickens", ""),
  ];

  const collections = [
    {
      id: "series:vinland",
      grouping: "series",
      key: "vinland",
      name: "Vinland Saga",
      originalName: "Vinland Saga",
      variants: ["Vinland Saga", "Vinland saga"],
      bookIds: ["b1", "b2"],
      kind: "Manga",
      pinned: false,
    },
    {
      id: "author:frank herbert",
      grouping: "author",
      key: "frank herbert",
      name: "Frank Herbert",
      originalName: "Frank Herbert",
      variants: ["Frank Herbert"],
      bookIds: ["b3", "b4"],
      kind: "Book",
      pinned: false,
    },
  ];

  const saved = [
    {
      id: "c1",
      name: "Summer reads",
      description: "Long light, short chapters.",
      accent: "from-sky-500 to-cyan-500",
      type: "Default",
      bookIds: ["b3"],
    },
  ];

  return { books, collections, saved };
});

vi.mock("../hooks/useLibraryData", () => ({
  useLibraryData: () => ({
    books: fixtures.books,
    collections: fixtures.saved,
    isLoading: false,
    loadError: mocks.loadError.current,
    refreshLibrary: mocks.refreshLibrary,
    addCollection: mocks.addCollection,
    deleteCollection: mocks.deleteCollection,
  }),
}));

vi.mock("../hooks/useAutoCollections", () => ({
  useAutoCollections: () => ({
    result: { collections: fixtures.collections, hidden: [] },
    settings: {
      enabled: { series: true, author: true, artist: true, publisher: true, imprint: true, tag: false },
      thresholds: { series: 2, author: 2, artist: 2, publisher: 3, imprint: 2, tag: 3 },
      countWishlist: false,
    },
    setSettings: vi.fn(),
    prefs: { pinned: [], hidden: [], renamed: {}, view: "all", sort: "name", layout: "grid", kind: mocks.kind },
    setPrefs: mocks.setPrefs,
    togglePin: vi.fn(),
    hide: mocks.hide,
    unhide: vi.fn(),
    rename: vi.fn(),
    activity: [],
    clearActivity: vi.fn(),
    findById: () => undefined,
  }),
}));

vi.mock("../hooks/useSeriesTotals", () => ({
  useSeriesTotals: () => ({
    totals: {
      "series:vinland": { total: 10, ongoing: false, source: "anilist", fetchedAt: 0 },
    },
    setManualTotal: vi.fn(),
  }),
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <CollectionsPage />
    </MemoryRouter>
  );
}

describe("CollectionsPage", () => {
  beforeEach(() => {
    mocks.setPrefs.mockReset();
    mocks.hide.mockReset();
    mocks.addCollection.mockClear();
    mocks.kind = "all";
  });

  it("says that the library could not be loaded instead of showing nothing, and tries again", () => {
    mocks.loadError.current = "Network error";
    renderPage();
    mocks.loadError.current = null;

    expect(within(screen.getByRole("alert")).getByText("Network error")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refreshLibrary).toHaveBeenCalledTimes(1);
  });

  it("shows the view tabs with counts and switching a view saves it", () => {
    renderPage();

    const tabs = screen.getByRole("group", { name: "Collection views" });
    expect(within(tabs).getByRole("button", { name: /^All\s*3$/ })).not.toBeNull();
    expect(within(tabs).getByRole("button", { name: /^Series\s*1$/ })).not.toBeNull();

    fireEvent.click(within(tabs).getByRole("button", { name: /^Author\s*1$/ }));

    expect(mocks.setPrefs).toHaveBeenCalledWith({ view: "author" });
  });

  it("filters the cards by collection name or by a member book", () => {
    renderPage();

    const search = screen.getByRole("searchbox", { name: "Search collections" });
    fireEvent.change(search, { target: { value: "vinland" } });

    expect(screen.getByText("Vinland Saga")).toBeInTheDocument();
    expect(screen.queryByText("Frank Herbert")).toBeNull();
    expect(screen.queryByText("Summer reads")).toBeNull();

    // A member book's author matches too.
    fireEvent.change(search, { target: { value: "herbert" } });
    expect(screen.getByText("Frank Herbert")).toBeInTheDocument();
    expect(screen.queryByText("Vinland Saga")).toBeNull();
  });

  it("hides an automatic collection from its ⋯ menu", () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "More actions for Vinland Saga" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide" }));

    expect(mocks.hide).toHaveBeenCalledWith("series:vinland");
  });

  it("converts an automatic collection to a manual one with the matching type", () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "More actions for Frank Herbert" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Convert to manual" }));

    expect(mocks.addCollection).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Frank Herbert",
        type: GROUPING_TO_TYPE.author,
        bookIds: ["b3", "b4"],
      })
    );
  });

  it("creates a saved collection from the new collection modal", async () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "+ New collection" }));
    const dialog = screen.getByRole("dialog", { name: "New collection" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Reading list" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create collection" }));

    await waitFor(() =>
      expect(mocks.addCollection).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Reading list", type: "Default", bookIds: [] })
      )
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("saves the type filter when a type is picked", () => {
    renderPage();

    const types = screen.getByRole("group", { name: "Filter by type" });
    fireEvent.click(within(types).getByRole("button", { name: "Manga" }));

    expect(mocks.setPrefs).toHaveBeenCalledWith({ kind: "Manga" });
  });

  it("keeps only collections holding a book of the chosen type, counts included", () => {
    mocks.kind = "Manga";
    renderPage();

    expect(screen.getByText("Vinland Saga")).toBeInTheDocument();
    expect(screen.queryByText("Frank Herbert")).toBeNull();
    expect(screen.queryByText("Summer reads")).toBeNull();

    const tabs = screen.getByRole("group", { name: "Collection views" });
    expect(within(tabs).getByRole("button", { name: /^All\s*1$/ })).not.toBeNull();
    expect(within(tabs).getByRole("button", { name: /^Manual\s*0$/ })).not.toBeNull();
  });

  it("offers to clear the type filter when nothing matches", () => {
    mocks.kind = "BD";
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(mocks.setPrefs).toHaveBeenCalledWith({ kind: "all" });
  });
});
