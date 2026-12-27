import { fireEvent, render, screen, within } from "@testing-library/react";
import { SeriesStrip } from "./SeriesStrip";
import type { Book } from "../types";

function makeBook(overrides: Partial<Book>): Book {
  return {
    id: "id",
    kind: "Manga",
    title: "Vagabond",
    author: "Takehiko Inoue",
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
    rating: 0,
    collectionIds: [],
    ...overrides,
  };
}

const volume = (id: string, number: string) => makeBook({ id, volume: number });

// Volumes 1, 2, 4 and 6 are in the library, given out of order: the strip shows them in order.
const library: Book[] = [volume("v6", "6"), volume("v1", "1"), volume("v4", "4"), volume("v2", "2"), makeBook({ id: "dune", title: "Dune", kind: "Book", author: "Frank Herbert" })];

describe("SeriesStrip", () => {
  it("lists the volumes in order, marks the current one and says which numbers are missing", () => {
    render(<SeriesStrip book={library[2]} library={library} onSelectBook={vi.fn()} />);

    const strip = screen.getByRole("region", { name: "In this series (4)" });
    const labels = within(strip)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(labels).toEqual(["Vagabond, vol. 1", "Vagabond, vol. 2", "Vagabond, vol. 4", "Vagabond, vol. 6"]);

    const current = within(strip).getAllByRole("button").filter((button) => button.getAttribute("aria-current") === "true");
    expect(current.map((button) => button.getAttribute("aria-label"))).toEqual(["Vagabond, vol. 4"]);

    expect(screen.getByText("Missing: 3, 5")).not.toBeNull();
  });

  it("calls onSelectBook with the volume that is clicked", () => {
    const onSelectBook = vi.fn();
    render(<SeriesStrip book={library[0]} library={library} onSelectBook={onSelectBook} />);

    fireEvent.click(screen.getByRole("button", { name: "Vagabond, vol. 2" }));

    expect(onSelectBook).toHaveBeenCalledWith("v2");
  });

  it("cuts a long list of missing numbers after ten", () => {
    const gap = [volume("v1", "1"), volume("v20", "20")];
    render(<SeriesStrip book={gap[0]} library={gap} />);

    expect(screen.getByText("Missing: 2, 3, 4, 5, 6, 7, 8, 9, 10, 11…")).not.toBeNull();
  });

  it("is not shown for a book that is in no series", () => {
    render(<SeriesStrip book={library[4]} library={library} onSelectBook={vi.fn()} />);

    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryByText(/In this series/)).toBeNull();
  });
});
