import { fireEvent, render, screen, within } from "@testing-library/react";
import { BookRow } from "./BookRow";
import { setLanguage } from "../i18n";
import type { Book } from "../types";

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
    year: 1965,
    status: "owned",
    description: "",
    tags: [],
    cover: "",
    rating: 4.5,
    collectionIds: [],
    ...overrides,
  };
}

const dune = makeBook({ id: "1", title: "Dune", author: "Frank Herbert" });
const row = () => screen.getByRole("button");

afterEach(() => setLanguage("en"));

describe("BookRow", () => {
  it("shows the title, author, kind, year, status and rating", () => {
    render(<BookRow book={dune} />);
    expect(within(row()).getByText("Dune")).toBeTruthy();
    expect(within(row()).getByText("Frank Herbert")).toBeTruthy();
    expect(within(row()).getByText("Book")).toBeTruthy();
    expect(within(row()).getByText("1965")).toBeTruthy();
    expect(within(row()).getByText("Owned")).toBeTruthy();
    expect(within(row()).getByText("★ 4.5")).toBeTruthy();
  });

  it("shows a discreet dash, announced as Not rated, for an unrated book", () => {
    render(<BookRow book={makeBook({ rating: 0 })} />);
    expect(within(row()).getByText("Not rated")).toBeTruthy();
    expect(screen.queryByText(/★ 0/)).toBeNull();
  });

  it("shows a dash for a missing year", () => {
    render(<BookRow book={makeBook({ year: 0 })} />);
    expect(within(row()).getByText("–")).toBeTruthy();
    expect(screen.queryByText("0")).toBeNull();
  });

  it("shows the status as a chip for every status, owned included", () => {
    const { rerender } = render(<BookRow book={makeBook({ status: "borrowed" })} />);
    expect(within(row()).getByText("Borrowed", { selector: "span.rounded-full" })).toBeTruthy();

    rerender(<BookRow book={makeBook({ status: "wishlist" })} />);
    expect(within(row()).getByText("Wishlist", { selector: "span.rounded-full" })).toBeTruthy();

    rerender(<BookRow book={makeBook({ status: "owned" })} />);
    expect(within(row()).getByText("Owned", { selector: "span.rounded-full" })).toBeTruthy();
  });

  it("reports the pressed state only in selection mode", () => {
    const { rerender } = render(<BookRow book={dune} selected />);
    expect(row().hasAttribute("aria-pressed")).toBe(false);

    rerender(<BookRow book={dune} selectionMode selected />);
    expect(row().getAttribute("aria-pressed")).toBe("true");

    rerender(<BookRow book={dune} selectionMode selected={false} />);
    expect(row().getAttribute("aria-pressed")).toBe("false");
  });

  it("calls onSelectBook with the book on click", () => {
    const onSelect = vi.fn();
    render(<BookRow book={dune} onSelectBook={onSelect} />);
    fireEvent.click(row());
    expect(onSelect).toHaveBeenCalledWith(dune);
  });

  it("uses the translated kind and labels", () => {
    setLanguage("de");
    render(<BookRow book={makeBook({ kind: "Manga", rating: 0 })} />);
    expect(within(row()).getByText("Manga")).toBeTruthy();
    expect(within(row()).getByText("Nicht bewertet")).toBeTruthy();
  });
});
