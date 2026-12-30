import { fireEvent, render, screen, within } from "@testing-library/react";
import { BookCard } from "./BookCard";
import { setLanguage } from "../i18n";
import type { Book } from "../types";

function makeBook(overrides: Partial<Book>): Book {
  return {
    id: "id",
    kind: "Book",
    title: "Dune",
    author: "Frank Herbert",
    writer: "",
    artist: "",
    volume: "",
    publisher: "",
    editorCollection: "",
    originalTitle: "",
    isbn: "",
    year: 2000,
    status: "owned",
    description: "",
    tags: [],
    cover: "",
    rating: 4,
    collectionIds: [],
    ...overrides,
  };
}

const dune = makeBook({ id: "1", title: "Dune", author: "Frank Herbert" });

afterEach(() => setLanguage("en"));

describe("BookCard", () => {
  it("is named by its title and author", () => {
    render(<BookCard book={dune} />);
    expect(screen.getByRole("button", { name: "Dune by Frank Herbert" })).toBeTruthy();
  });

  it("shows a generated cover instead of a grey placeholder when there is no picture", () => {
    const { container } = render(<BookCard book={dune} />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("img", { name: "Dune" })).toBeTruthy();
  });

  it("chips every status but owned, on the cover, and describes the status to screen readers", () => {
    const { rerender } = render(<BookCard book={makeBook({ status: "wishlist" })} />);
    const card = screen.getByRole("button", { name: "Dune by Frank Herbert" });
    expect(within(card).getByText("Wishlist", { selector: "span.rounded-full" })).toBeTruthy();
    expect(card).toHaveAccessibleDescription("Wishlist");

    rerender(<BookCard book={makeBook({ status: "owned" })} />);
    expect(within(card).queryByText("Owned", { selector: "span.rounded-full" })).toBeNull();
    expect(card).toHaveAccessibleDescription("Owned");
  });

  it("shows the rating only for a rated book", () => {
    const { rerender } = render(<BookCard book={dune} />);
    expect(screen.getByText("★ 4.0")).toBeTruthy();

    rerender(<BookCard book={makeBook({ rating: 0 })} />);
    expect(screen.queryByText(/★/)).toBeNull();
  });

  it("reports the pressed state only in selection mode", () => {
    const { rerender } = render(<BookCard book={dune} selected />);
    expect(screen.getByRole("button", { name: "Dune by Frank Herbert" }).hasAttribute("aria-pressed")).toBe(false);

    rerender(<BookCard book={dune} selectionMode selected />);
    expect(screen.getByRole("button", { name: "Dune by Frank Herbert" }).getAttribute("aria-pressed")).toBe("true");

    rerender(<BookCard book={dune} selectionMode selected={false} />);
    expect(screen.getByRole("button", { name: "Dune by Frank Herbert" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("calls onSelectBook with the book on click", () => {
    const onSelect = vi.fn();
    render(<BookCard book={dune} onSelectBook={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Dune by Frank Herbert" }));
    expect(onSelect).toHaveBeenCalledWith(dune);
  });

  it("translates the status and the rating with the current language", () => {
    setLanguage("fr");
    render(<BookCard book={makeBook({ status: "borrowed", rating: 3.5 })} />);
    const card = screen.getByRole("button", { name: "Dune de Frank Herbert" });
    expect(within(card).getByText("Emprunté", { selector: "span.rounded-full" })).toBeTruthy();
    expect(screen.getByText("★ 3,5")).toBeTruthy();
  });

  it("shows who a lent book is with, next to its status", () => {
    render(<BookCard book={makeBook({ id: "2", status: "reading", lentTo: "Alice" })} />);
    const card = screen.getByRole("button", { name: "Dune by Frank Herbert" });
    expect(within(card).getByText("Lent to Alice", { selector: "span.rounded-full" })).toBeTruthy();
    expect(within(card).getByText("Reading", { selector: "span.rounded-full" })).toBeTruthy();
  });

  it("shows no lent chip for a blank name", () => {
    render(<BookCard book={makeBook({ id: "3", lentTo: "  " })} />);
    expect(screen.queryByText(/Lent to/)).toBeNull();
  });
});
