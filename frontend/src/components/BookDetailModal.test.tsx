import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { BookDetailModal } from "./BookDetailModal";
import type { Book, Collection } from "../types";

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    id: "1",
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
    year: 1965,
    status: "owned",
    description: "",
    tags: [],
    cover: "",
    rating: 4,
    collectionIds: [],
    ...overrides,
  };
}

const noop = () => undefined;

// jsdom has no PointerEvent: a MouseEvent that also carries the pointer fields is enough for the swipe.
class PointerEventStub extends MouseEvent {
  pointerId: number;
  pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
    this.pointerType = init.pointerType ?? "";
  }
}

beforeAll(() => vi.stubGlobal("PointerEvent", PointerEventStub));
afterAll(() => vi.unstubAllGlobals());

function swipe(target: Element, from: { x: number; y: number }, to: { x: number; y: number }, pointerType = "touch") {
  fireEvent.pointerDown(target, { pointerId: 1, pointerType, clientX: from.x, clientY: from.y });
  fireEvent.pointerUp(target, { pointerId: 1, pointerType, clientX: to.x, clientY: to.y });
}

describe("BookDetailModal", () => {
  it("hides a year of 0 and says when the book is not rated", () => {
    render(<BookDetailModal book={makeBook({ year: 0, rating: 0 })} onClose={noop} />);

    // The line above the title is the category only: no " · 0".
    expect(screen.getByRole("heading", { name: "Dune" }).previousElementSibling?.textContent).toBe("Book");
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.getByText("Not rated")).not.toBeNull();
    expect(screen.queryByText("0.0")).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear rating" })).toBeNull();
  });

  it("marks the current star as pressed and clears the rating", () => {
    const onRatingChange = vi.fn();
    render(<BookDetailModal book={makeBook()} onClose={noop} onRatingChange={onRatingChange} />);

    expect(screen.getByRole("button", { name: "4 stars" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "3 stars" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("4.0")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear rating" }));
    expect(onRatingChange).toHaveBeenCalledWith("1", 0);

    fireEvent.click(screen.getByRole("button", { name: "4 stars" }));
    expect(onRatingChange).toHaveBeenLastCalledWith("1", 4);
  });

  it("makes authors, publisher and tags search buttons when onSearch is given", () => {
    const onSearch = vi.fn();
    const book = makeBook({
      author: "Frank Herbert, Brian Herbert",
      publisher: "Ace",
      tags: ["sci-fi"],
    });
    const { unmount } = render(<BookDetailModal book={book} onClose={noop} onSearch={onSearch} />);

    fireEvent.click(screen.getByRole("button", { name: "Brian Herbert" }));
    expect(onSearch).toHaveBeenLastCalledWith("Brian Herbert");
    fireEvent.click(screen.getByRole("button", { name: "Ace" }));
    expect(onSearch).toHaveBeenLastCalledWith("Ace");
    fireEvent.click(screen.getByRole("button", { name: "#sci-fi" }));
    expect(onSearch).toHaveBeenLastCalledWith("sci-fi");
    unmount();

    render(<BookDetailModal book={book} onClose={noop} />);
    expect(screen.queryByRole("button", { name: "Brian Herbert" })).toBeNull();
    expect(screen.getByText("Brian Herbert")).not.toBeNull();
  });

  it("adds to and removes from collections, and shows a failed change in place", async () => {
    const favourites: Collection = { id: "c1", name: "Favourites", description: "", accent: "", type: "Theme", bookIds: ["1"] };
    const later: Collection = { id: "c2", name: "Later", description: "", accent: "", type: "Theme", bookIds: [] };
    const onRemove = vi.fn().mockResolvedValue(undefined);
    const onAdd = vi.fn().mockRejectedValue(new Error("Database is down"));
    render(
      <BookDetailModal
        book={makeBook({ collectionIds: ["c1"] })}
        collections={[favourites, later]}
        onClose={noop}
        onRemoveFromCollection={onRemove}
        onAddToCollection={onAdd}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove from Favourites" }));
    expect(onRemove).toHaveBeenCalledWith("1", "c1");

    fireEvent.change(screen.getByRole("combobox", { name: "Add to a collection…" }), { target: { value: "c2" } });
    expect(onAdd).toHaveBeenCalledWith("1", "c2");
    expect((await screen.findByRole("alert")).textContent).toBe("The change could not be saved: Database is down");
    // The book is not in Later: the select still offers it.
    expect(screen.getByRole("combobox", { name: "Add to a collection…" })).not.toBeNull();
  });

  it("disables the collection controls while a change is being saved", async () => {
    let finish: () => void = noop;
    const onAdd = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const later: Collection = { id: "c2", name: "Later", description: "", accent: "", type: "Theme", bookIds: [] };
    render(<BookDetailModal book={makeBook()} collections={[later]} onClose={noop} onAddToCollection={onAdd} />);

    const select = screen.getByRole("combobox", { name: "Add to a collection…" });
    fireEvent.change(select, { target: { value: "c2" } });
    expect((select as HTMLSelectElement).disabled).toBe(true);

    await act(async () => finish());
    expect((select as HTMLSelectElement).disabled).toBe(false);
  });

  it("swipes sideways on the cover to step between books", () => {
    const onNavigate = vi.fn();
    render(<BookDetailModal book={makeBook()} onClose={noop} onNavigate={onNavigate} />);
    const cover = screen.getByTestId("book-cover-swipe");

    swipe(cover, { x: 200, y: 100 }, { x: 120, y: 110 });
    expect(onNavigate).toHaveBeenLastCalledWith(1);

    swipe(cover, { x: 100, y: 100 }, { x: 190, y: 105 });
    expect(onNavigate).toHaveBeenLastCalledWith(-1);
    expect(onNavigate).toHaveBeenCalledTimes(2);
  });

  it("ignores short, vertical and mouse drags on the cover", () => {
    const onNavigate = vi.fn();
    render(<BookDetailModal book={makeBook()} onClose={noop} onNavigate={onNavigate} />);
    const cover = screen.getByTestId("book-cover-swipe");

    swipe(cover, { x: 100, y: 100 }, { x: 140, y: 102 }); // under 60 px
    swipe(cover, { x: 100, y: 100 }, { x: 110, y: 300 }); // a scroll
    swipe(cover, { x: 200, y: 100 }, { x: 60, y: 100 }, "mouse"); // a drag with the mouse
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("keeps focus in the window through several moves and gives it back to the opener when closed", () => {
    render(<Shelf books={[makeBook({ id: "a", title: "Alpha" }), makeBook({ id: "b", title: "Bravo" }), makeBook({ id: "c", title: "Charlie" })]} />);
    const opener = screen.getByRole("button", { name: "Open" });
    act(() => opener.focus());
    fireEvent.click(opener);

    let dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Alpha" })).not.toBeNull();
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Each move re-creates the window: focus stays on the step button that was used.
    act(() => within(dialog).getByRole("button", { name: "Next book" }).focus());
    fireEvent.click(within(dialog).getByRole("button", { name: "Next book" }));
    dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Bravo" })).not.toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Next book" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "Next book" }));
    dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Charlie" })).not.toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Next book" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "Previous book" }));
    dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Bravo" })).not.toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Previous book" }));

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

/** A minimal shelf: the opener, and the window moving between the books. */
function Shelf({ books }: { books: Book[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const index = books.findIndex((book) => book.id === openId);
  const book = index === -1 ? null : books[index];
  return (
    <>
      <button type="button" onClick={() => setOpenId(books[0].id)}>
        Open
      </button>
      <BookDetailModal
        book={book}
        onClose={() => setOpenId(null)}
        onNavigate={(direction) => setOpenId(books[(index + direction + books.length) % books.length].id)}
      />
    </>
  );
}
