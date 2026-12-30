import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { BooksPage } from "./BooksPage";
import { ToastProvider } from "../components/Toast";
import { updateAppSetting } from "../appSettings";
import type { Book } from "../types";

const updateBookMock = vi.fn();
const updateBooksMock = vi.fn();
const deleteBooksMock = vi.fn();
const restoreBooksMock = vi.fn();
const refreshLibraryMock = vi.fn();
const addBooksToCollectionMock = vi.fn();

// The library the mocked hook returns; tests replace it for a bigger shelf or a failed load.
let libraryState: { books: Book[]; isLoading: boolean; loadError: string | null } = {
  books: [],
  isLoading: false,
  loadError: null,
};

function makeBook(overrides: Partial<Book>): Book {
  return {
    id: "id",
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
    description: "Description",
    tags: [],
    cover: "",
    rating: 4,
    collectionIds: [],
    ...overrides,
  };
}

const library: Book[] = [
  makeBook({ id: "1", title: "Dune", author: "Frank Herbert", status: "owned" }),
  makeBook({ id: "2", title: "Berserk", author: "Kentaro Miura", kind: "Manga", status: "reading" }),
  makeBook({ id: "3", title: "Blacksad", author: "Díaz Canales", kind: "BD", status: "wishlist" }),
];

vi.mock("../hooks/useLibraryData", () => ({
  useLibraryData: () => ({
    books: libraryState.books,
    collections: [],
    isLoading: libraryState.isLoading,
    loadError: libraryState.loadError,
    addBook: vi.fn(),
    updateBook: updateBookMock,
    updateBooks: updateBooksMock,
    deleteBook: vi.fn(),
    deleteBooks: deleteBooksMock,
    restoreBooks: restoreBooksMock,
    refreshLibrary: refreshLibraryMock,
    addBooksToCollection: addBooksToCollectionMock,
    removeBooksFromCollection: vi.fn(),
  }),
}));

vi.mock("barcode-detector/ponyfill", () => ({ prepareZXingModule: vi.fn(), BarcodeDetector: class {} }));
vi.mock("zxing-wasm/reader/zxing_reader.wasm?url", () => ({ default: "/zxing_reader.wasm" }));

/* Shows the URL the page writes, and a Back button (the phone's Back gesture). */
function UrlProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <span data-testid="url">{location.search}</span>
      <button type="button" onClick={() => navigate(-1)}>
        history back
      </button>
    </>
  );
}

function renderPage(path = "/") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>
        <BooksPage />
        <UrlProbe />
      </ToastProvider>
    </MemoryRouter>
  );
}

const urlOf = () => screen.getByTestId("url").textContent;

describe("BooksPage library view", () => {
  beforeEach(() => {
    updateBookMock.mockReset();
    updateBooksMock.mockReset();
    deleteBooksMock.mockReset();
    restoreBooksMock.mockReset();
    refreshLibraryMock.mockReset();
    addBooksToCollectionMock.mockReset();
    libraryState = { books: library, isLoading: false, loadError: null };
    window.localStorage.clear();
    updateAppSetting("defaultView", "grid");
    updateAppSetting("defaultSort", "recent");
  });

  it("shows live counts on the status tabs", () => {
    renderPage();

    expect(screen.getByRole("tab", { name: "All 3" })).not.toBeNull();
    expect(screen.getByRole("tab", { name: "Reading 1" })).not.toBeNull();
    expect(screen.getByRole("tab", { name: "Borrowed 0" })).not.toBeNull();
  });

  it("keeps the lent books with the Lent tab, whatever their status, and writes it to the URL", () => {
    libraryState = {
      ...libraryState,
      books: [library[0], { ...library[1], lentTo: "Alice" }, library[2]],
    };
    renderPage();

    fireEvent.click(screen.getByRole("tab", { name: "Lent 1" }));
    expect(screen.getByRole("button", { name: "Berserk by Kentaro Miura" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Dune by Frank Herbert" })).toBeNull();
    expect(urlOf()).toBe("?status=lent");
  });

  it("filters by status and by type, and can clear the filters", () => {
    renderPage();

    fireEvent.click(screen.getByRole("tab", { name: /Reading/ }));
    expect(screen.getByRole("button", { name: "Berserk by Kentaro Miura" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Dune by Frank Herbert" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "BD" }));
    expect(screen.getByText("No books match")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByRole("button", { name: "Dune by Frank Herbert" })).not.toBeNull();
    expect(screen.getByText("3 of 3 items")).not.toBeNull();
  });

  it("falls back to a per-kind placeholder when a book has no cover", () => {
    renderPage();

    expect(document.querySelector("img")).toBeNull();
    expect(screen.getAllByText("Manga").length).toBeGreaterThan(0);
  });

  it("opens the detail dialog, changes status and closes on Escape", () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Dune by Frank Herbert" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Dune" })).not.toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Reading" }));
    expect(updateBookMock).toHaveBeenCalledWith("1", { status: "reading" });

    fireEvent.click(within(dialog).getByRole("button", { name: "4 stars" }));
    expect(updateBookMock).toHaveBeenCalledWith("1", { rating: 4 });

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks for confirmation before removing a book", () => {
    deleteBooksMock.mockResolvedValue([{ book: library[0], index: 0 }]);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Dune by Frank Herbert" }));
    const dialog = screen.getByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(deleteBooksMock).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, remove" }));
    expect(deleteBooksMock).toHaveBeenCalledWith(["1"]);
  });

  it("steps through the visible books from the dialog", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Dune by Frank Herbert" }));

    fireEvent.click(screen.getByRole("button", { name: "Next book" }));
    expect(within(screen.getByRole("dialog")).getByRole("heading", { name: "Berserk" })).not.toBeNull();
  });

  describe("filters in the URL", () => {
    it("reads the filters from the address", () => {
      renderPage("/?status=reading&kind=Manga&sort=title&q=ber");

      expect(screen.getByRole("tab", { name: /Reading/ }).getAttribute("aria-selected")).toBe("true");
      expect(screen.getByRole("button", { name: "Manga" }).getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByLabelText("Sort books")).toHaveProperty("value", "title");
      expect(screen.getByRole("button", { name: "Berserk by Kentaro Miura" })).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Dune by Frank Herbert" })).toBeNull();
    });

    it("ignores invalid values and keeps the other parameters", () => {
      renderPage("/?status=nope&kind=Video&sort=colour&view=x");

      expect(screen.getByRole("tab", { name: /All/ }).getAttribute("aria-selected")).toBe("true");
      expect(screen.getByRole("button", { name: "Any" }).getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByLabelText("Sort books")).toHaveProperty("value", "recent");
    });

    it("writes the filters, leaves the defaults out and keeps the other parameters", () => {
      renderPage("/?foo=bar");

      fireEvent.click(screen.getByRole("tab", { name: /Wishlist/ }));
      expect(urlOf()).toBe("?foo=bar&status=wishlist");

      fireEvent.click(screen.getByRole("tab", { name: /All/ }));
      expect(urlOf()).toBe("?foo=bar");

      fireEvent.change(screen.getByLabelText("Sort books"), { target: { value: "title" } });
      expect(urlOf()).toBe("?foo=bar&sort=title");
    });

    it("starts with the sort of the settings when the address has none", () => {
      updateAppSetting("defaultSort", "author");
      renderPage();

      expect(screen.getByLabelText("Sort books")).toHaveProperty("value", "author");
    });

    it("writes the typed search after a short pause, not on every key", () => {
      vi.useFakeTimers();
      try {
        renderPage();
        const input = screen.getByRole("textbox", { name: "Search books" });

        fireEvent.change(input, { target: { value: "du" } });
        fireEvent.change(input, { target: { value: "dune" } });
        expect(urlOf()).toBe("");

        act(() => {
          vi.advanceTimersByTime(250);
        });
        expect(urlOf()).toBe("?q=dune");
        expect((input as HTMLInputElement).value).toBe("dune");
      } finally {
        vi.useRealTimers();
      }
    });

    it("follows the address when Back changes it, and drops a typed text that was not yet written", () => {
      vi.useFakeTimers();
      try {
        render(
          <MemoryRouter initialEntries={["/", "/?q=dune"]} initialIndex={1}>
            <ToastProvider>
              <BooksPage />
              <UrlProbe />
            </ToastProvider>
          </MemoryRouter>
        );
        const input = screen.getByRole("textbox", { name: "Search books" }) as HTMLInputElement;
        expect(input.value).toBe("dune");

        // Typed, then Back before the pause ends: the late write must not bring the text back.
        fireEvent.change(input, { target: { value: "dunes" } });
        fireEvent.click(screen.getByRole("button", { name: "history back" }));
        act(() => {
          vi.advanceTimersByTime(250);
        });

        expect(input.value).toBe("");
        expect(urlOf()).toBe("");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("the book window and the history", () => {
    it("opens a book in a new history entry, and Back closes it", () => {
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: "Dune by Frank Herbert" }));
      expect(urlOf()).toBe("?book=1");
      expect(screen.getByRole("dialog")).not.toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "history back" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(urlOf()).toBe("");
    });

    it("closes with Escape by going back when the page opened the book", () => {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Dune by Frank Herbert" }));

      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(urlOf()).toBe("");
    });

    it("removes the book parameter when the window was opened from a link", () => {
      renderPage("/?book=1");
      expect(screen.getByRole("dialog")).not.toBeNull();

      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(urlOf()).toBe("");
    });

    it("steps to the next book without adding history, so Back still closes the window", () => {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Dune by Frank Herbert" }));

      fireEvent.click(screen.getByRole("button", { name: "Next book" }));
      expect(urlOf()).toBe("?book=2");

      fireEvent.click(screen.getByRole("button", { name: "history back" }));
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("load and save states", () => {
    it("shows the load error with a retry, never the empty library", () => {
      libraryState = { books: [], isLoading: false, loadError: "Network down" };
      renderPage();

      const alert = screen.getByRole("alert");
      expect(within(alert).getByText("Your library could not be loaded")).not.toBeNull();
      expect(within(alert).getByText("Network down")).not.toBeNull();
      expect(screen.queryByText("Your library is empty")).toBeNull();
      expect(screen.queryByText("No books match")).toBeNull();

      fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
      expect(refreshLibraryMock).toHaveBeenCalledTimes(1);
    });

    it("offers scanning and importing an empty library", () => {
      libraryState = { books: [], isLoading: false, loadError: null };
      renderPage();

      expect(screen.getByText("Your library is empty")).not.toBeNull();
      expect(screen.getByRole("link", { name: "Scan a whole shelf" }).getAttribute("href")).toBe("/scan");
      expect(screen.getByRole("link", { name: "Import a file" }).getAttribute("href")).toBe("/settings");
    });

    it("offers to undo a removal, and gives it back", async () => {
      const removed = [{ book: library[0], index: 0 }];
      deleteBooksMock.mockResolvedValue(removed);
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Dune by Frank Herbert" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Yes, remove" }));

      const toast = await screen.findByRole("status");
      expect(within(toast).getByText("1 book removed")).not.toBeNull();
      fireEvent.click(within(toast).getByRole("button", { name: "Undo" }));

      expect(restoreBooksMock).toHaveBeenCalledWith(removed);
    });

    it("shows a failed save as an error toast", async () => {
      updateBookMock.mockRejectedValue(new Error("Offline"));
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Dune by Frank Herbert" }));

      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reading" }));

      const toast = await screen.findByRole("alert");
      expect(toast.textContent).toContain("The change could not be saved: Offline");
    });
  });

  describe("search and sorting", () => {
    it("finds books without accents, with every word, and in the publisher", () => {
      libraryState = {
        books: [
          ...library,
          makeBook({ id: "4", title: "Astérix", author: "Goscinny", publisher: "Hachette", isbn: "9782012101340" }),
        ],
        isLoading: false,
        loadError: null,
      };
      renderPage();
      const search = screen.getByRole("textbox", { name: "Search books" });

      fireEvent.change(search, { target: { value: "diaz canales" } });
      expect(screen.getByRole("button", { name: "Blacksad by Díaz Canales" })).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Dune by Frank Herbert" })).toBeNull();

      fireEvent.change(search, { target: { value: "asterix" } });
      expect(screen.getByRole("button", { name: "Astérix by Goscinny" })).not.toBeNull();

      fireEvent.change(search, { target: { value: "hachette" } });
      expect(screen.getByRole("button", { name: "Astérix by Goscinny" })).not.toBeNull();

      fireEvent.change(search, { target: { value: "9782012101340" } });
      expect(screen.getByRole("button", { name: "Astérix by Goscinny" })).not.toBeNull();
      expect(screen.getAllByRole("button", { name: / by / })).toHaveLength(1);
    });

    it("clears the search with the ✕ button and with Escape", () => {
      renderPage("/?q=dune");
      const search = screen.getByRole("textbox", { name: "Search books" }) as HTMLInputElement;

      fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
      expect(search.value).toBe("");
      expect(urlOf()).toBe("");

      fireEvent.change(search, { target: { value: "dune" } });
      fireEvent.keyDown(search, { key: "Escape" });
      expect(search.value).toBe("");
    });

    it("sorts by title with the numbered volumes in order", () => {
      libraryState = {
        books: [
          makeBook({ id: "v10", title: "Vagabond", volume: "10" }),
          makeBook({ id: "v2", title: "Vagabond", volume: "2" }),
        ],
        isLoading: false,
        loadError: null,
      };
      renderPage("/?sort=title");

      const names = screen.getAllByRole("button", { name: /^Vagabond/ }).map((button) => button.getAttribute("aria-label"));
      expect(names).toEqual(["Vagabond Vol.2 by Author", "Vagabond Vol.10 by Author"]);
    });
  });

  describe("long libraries", () => {
    it("shows the first 120 books, then more on request", () => {
      libraryState = {
        books: Array.from({ length: 130 }, (_, index) => makeBook({ id: `b${index}`, title: `Book ${index}` })),
        isLoading: false,
        loadError: null,
      };
      renderPage();

      expect(screen.getAllByRole("button", { name: / by / })).toHaveLength(120);

      fireEvent.click(screen.getByRole("button", { name: "Show more" }));
      expect(screen.getAllByRole("button", { name: / by / })).toHaveLength(130);
      expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    });
  });

  it("leaves selection mode with Escape", () => {
    renderPage();
    const select = screen.getByRole("button", { name: "Select books" });

    fireEvent.click(select);
    expect(select.getAttribute("aria-pressed")).toBe("true");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(select.getAttribute("aria-pressed")).toBe("false");
  });
});
