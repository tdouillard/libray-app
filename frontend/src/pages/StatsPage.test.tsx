import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Book } from "../types";
import { StatsPage } from "./StatsPage";

const mocks = vi.hoisted(() => ({
  refreshLibrary: vi.fn().mockResolvedValue(true),
  state: {
    books: [] as Book[],
    isLoading: false,
    loadError: null as string | null,
  },
}));

vi.mock("../hooks/useLibraryData", () => ({
  useLibraryData: () => ({
    books: mocks.state.books,
    isLoading: mocks.state.isLoading,
    loadError: mocks.state.loadError,
    refreshLibrary: mocks.refreshLibrary,
  }),
}));

const book = (over: Partial<Book> & Pick<Book, "id" | "title">): Book => ({
  kind: "Book",
  author: "",
  writer: "",
  artist: "",
  volume: "",
  publisher: "",
  editorCollection: "",
  originalTitle: "",
  isbn: "9780000000001",
  year: 1990,
  status: "owned",
  description: "",
  tags: [],
  cover: "cover.jpg",
  rating: 0,
  collectionIds: [],
  ...over,
});

const library: Book[] = [
  book({ id: "1", title: "Monster", volume: "1", kind: "Manga", author: "Naoki Urasawa", publisher: "Kana", rating: 5, tags: ["Thriller"], year: 1995, createdAt: new Date().toISOString() }),
  book({ id: "2", title: "Monster", volume: "2", kind: "Manga", author: "Naoki Urasawa", publisher: "Kana", rating: 4, tags: ["Thriller"], year: 1995 }),
  book({ id: "3", title: "Monster", volume: "5", kind: "Manga", author: "Naoki Urasawa", publisher: "Kana", status: "reading", year: 1995 }),
  book({ id: "4", title: "Dune", author: "Frank Herbert", publisher: "Robert Laffont", cover: "", isbn: "", year: 1965 }),
  book({ id: "5", title: "Dune Messiah", author: "Frank Herbert", kind: "BD", status: "wishlist", year: 1969 }),
];

function renderPage() {
  return render(
    <MemoryRouter>
      <StatsPage />
    </MemoryRouter>
  );
}

const card = (title: string) => screen.getByRole("heading", { name: title }).closest("section") as HTMLElement;

describe("StatsPage", () => {
  beforeEach(() => {
    mocks.refreshLibrary.mockClear();
    mocks.state.books = library;
    mocks.state.isLoading = false;
    mocks.state.loadError = null;
  });

  it("shows the header with the eyebrow, title and subtitle", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 2, name: "Statistics" })).toBeInTheDocument();
    expect(screen.getByText("Your library in numbers")).toBeInTheDocument();
    expect(screen.getByText(/what your shelves hold/i)).toBeInTheDocument();
  });

  it("shows a loading skeleton marked busy while the library loads", () => {
    mocks.state.isLoading = true;
    mocks.state.books = [];
    const { container } = renderPage();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Loading statistics…");
    expect(screen.queryByText("Nothing to count yet")).not.toBeInTheDocument();
  });

  it("shows the load error with a Try again button that reloads the library", () => {
    mocks.state.loadError = "Network down";
    mocks.state.books = [];
    renderPage();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("The statistics could not be loaded.");
    expect(alert).toHaveTextContent("Network down");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(mocks.refreshLibrary).toHaveBeenCalledTimes(1);
  });

  it("explains an empty library and links to the books and to the scanner", () => {
    mocks.state.books = [];
    renderPage();
    expect(screen.getByText("Nothing to count yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the books" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Scan a book" })).toHaveAttribute("href", "/scan");
  });

  it("shows the headline tiles, the wishlist apart", () => {
    renderPage();
    const tile = (label: string) => screen.getByText(label, { selector: "span" }).closest("li") as HTMLElement;
    expect(tile("In the library")).toHaveTextContent("4");
    expect(tile("Owned")).toHaveTextContent("3");
    expect(tile("Reading")).toHaveTextContent("1");
    expect(tile("Wishlist")).toHaveTextContent("1");
    expect(tile("Series")).toHaveTextContent("1");
    expect(tile("Average rating")).toHaveTextContent("4.5");
    expect(screen.getByRole("link", { name: /Wishlist/ })).toHaveAttribute("href", "/?status=wishlist");
    expect(screen.getByRole("link", { name: /Reading/ })).toHaveAttribute("href", "/?status=reading");
  });

  it("links author, publisher and tag rows to the books page search", () => {
    renderPage();
    expect(within(card("Top authors")).getByRole("link", { name: /Naoki Urasawa/ })).toHaveAttribute(
      "href",
      "/?q=Naoki%20Urasawa"
    );
    expect(within(card("Top publishers")).getByRole("link", { name: /Kana/ })).toHaveAttribute("href", "/?q=Kana");
    expect(within(card("Top tags")).getByRole("link", { name: /Thriller/ })).toHaveAttribute("href", "/?q=Thriller");
  });

  it("lists the types with their numbers, each linking to the kind filter", () => {
    renderPage();
    expect(within(card("Types")).getByRole("link", { name: /Manga/ })).toHaveAttribute("href", "/?kind=Manga");
    expect(within(card("Types")).getByRole("link", { name: /BD/ })).toHaveAttribute("href", "/?kind=BD");
  });

  it("reads each decade and month as text for screen readers", () => {
    renderPage();
    expect(within(card("Publication decades")).getByText("1960s: 1 book")).toBeInTheDocument();
    expect(within(card("Publication decades")).getByText("1990s: 3 books")).toBeInTheDocument();
    // Only the current month has a book; the other 11 bars read as zero.
    expect(within(card("Books added, last 12 months")).getAllByText(/: 0 books$/)).toHaveLength(11);
    expect(within(card("Books added, last 12 months")).getByText(/: 1 book$/)).toBeInTheDocument();
  });

  it("links a series with gaps to its series collection, with the missing numbers", () => {
    renderPage();
    const gaps = card("Series with gaps");
    const link = within(gaps).getByRole("link", { name: /Monster/ });
    expect(link).toHaveAttribute("href", "/collections/series%3Amonster");
    expect(link).toHaveTextContent("Missing: 3, 4");
  });

  it("counts the books without a cover, an ISBN or a rating in the library only", () => {
    renderPage();
    const improve = card("To improve");
    expect(within(improve).getByText("Without a cover").nextElementSibling).toHaveTextContent("1");
    expect(within(improve).getByText("Without an ISBN").nextElementSibling).toHaveTextContent("1");
    expect(within(improve).getByText("Without a rating").nextElementSibling).toHaveTextContent("2");
  });

  it("hides a card that has no data", () => {
    mocks.state.books = [book({ id: "x", title: "Plain", author: "Someone" })];
    renderPage();
    expect(screen.queryByRole("heading", { name: "Ratings" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Series with gaps" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Top publishers" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Top tags" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Top authors" })).toBeInTheDocument();
  });

  it("shows the unrated count under the ratings", () => {
    renderPage();
    expect(within(card("Ratings")).getByText("Not rated").nextElementSibling).toHaveTextContent("2");
    expect(within(card("Ratings")).getByText("5 stars")).toBeInTheDocument();
  });

  it("shows a dash and a hint for the average when nothing is rated", () => {
    mocks.state.books = [book({ id: "x", title: "Plain" })];
    renderPage();
    expect(screen.getByText("No rating yet")).toBeInTheDocument();
    expect(screen.getByText("Average rating", { selector: "span" }).closest("li")).toHaveTextContent("—");
  });
});
