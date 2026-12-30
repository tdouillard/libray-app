import { createRef } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { BooksToolbar, type BooksToolbarProps } from "./BooksToolbar";
import { setLanguage } from "../i18n";

function makeProps(overrides: Partial<BooksToolbarProps> = {}): BooksToolbarProps {
  return {
    search: "",
    searchRef: createRef<HTMLInputElement>(),
    onSearchChange: vi.fn(),
    onClearSearch: vi.fn(),
    sort: "recent",
    onSortChange: vi.fn(),
    view: "grid",
    onViewChange: vi.fn(),
    selectionMode: false,
    selectionDisabled: false,
    onToggleSelection: vi.fn(),
    onScan: vi.fn(),
    onAdd: vi.fn(),
    status: "all",
    onStatusChange: vi.fn(),
    statusCounts: { all: 5, owned: 2, reading: 1, borrowed: 1, wishlist: 1, lent: 1 },
    kind: "all",
    onKindChange: vi.fn(),
    ...overrides,
  };
}

afterEach(() => setLanguage("en"));

describe("BooksToolbar", () => {
  it("shows the search, with the ✕ button only when there is text", () => {
    const props = makeProps({ search: "dune" });
    const { rerender } = render(<BooksToolbar {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(props.onClearSearch).toHaveBeenCalledTimes(1);

    rerender(<BooksToolbar {...props} search="" />);
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    expect(screen.getByText("/")).not.toBeNull();
  });

  it("passes the typed text and Escape to the page", () => {
    const props = makeProps({ search: "dune" });
    render(<BooksToolbar {...props} />);
    const input = screen.getByRole("textbox", { name: "Search books" });

    fireEvent.change(input, { target: { value: "dunes" } });
    expect(props.onSearchChange).toHaveBeenCalledWith("dunes");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(props.onClearSearch).toHaveBeenCalledTimes(1);
  });

  it("switches views with icon buttons that keep their English labels", () => {
    const props = makeProps({ view: "grid" });
    render(<BooksToolbar {...props} />);

    expect(screen.getByRole("button", { name: "grid view" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "list view" }));
    expect(props.onViewChange).toHaveBeenCalledWith("list");
    expect(screen.getByRole("button", { name: "shelf view" })).not.toBeNull();
  });

  it("offers the sorts, and hides the sort in the shelf view", () => {
    const { rerender } = render(<BooksToolbar {...makeProps()} />);
    const select = screen.getByRole("combobox", { name: "Sort books" });

    expect(within(select).getByRole("option", { name: "Year" })).not.toBeNull();
    expect(within(select).getByRole("option", { name: "Series" })).not.toBeNull();

    rerender(<BooksToolbar {...makeProps({ view: "shelf" })} />);
    expect(screen.queryByRole("combobox", { name: "Sort books" })).toBeNull();
  });

  it("uses role tablist and tab for the status filter, with counts", () => {
    const props = makeProps({ status: "reading" });
    render(<BooksToolbar {...props} />);

    expect(screen.getByRole("tablist", { name: "Filter by status" })).not.toBeNull();
    expect(screen.getByRole("tab", { name: "All 5" }).getAttribute("aria-selected")).toBe("false");
    expect(screen.getByRole("tab", { name: "Reading 1" }).getAttribute("aria-selected")).toBe("true");

    fireEvent.click(screen.getByRole("tab", { name: "Wishlist 1" }));
    expect(props.onStatusChange).toHaveBeenCalledWith("wishlist");
  });

  it("opens the scanner, the add form and the selection", () => {
    const props = makeProps();
    render(<BooksToolbar {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "Scan a book" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add a book" }));
    fireEvent.click(screen.getByRole("button", { name: "Select books" }));

    expect(props.onScan).toHaveBeenCalledTimes(1);
    expect(props.onAdd).toHaveBeenCalledTimes(1);
    expect(props.onToggleSelection).toHaveBeenCalledTimes(1);
  });

  it("translates its labels", () => {
    setLanguage("fr");
    render(<BooksToolbar {...makeProps()} />);

    expect(screen.getByRole("textbox", { name: "Rechercher des livres" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "+ Ajouter un livre" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "affichage en grille" })).not.toBeNull();
    expect(screen.getByRole("tab", { name: "Tous 5" })).not.toBeNull();
  });
});
