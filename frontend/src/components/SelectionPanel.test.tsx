import { fireEvent, render, screen, within } from "@testing-library/react";
import { SelectionPanel, type SelectionPanelProps } from "./SelectionPanel";
import type { RefreshProgress } from "../hooks/useMetadataRefresh";
import { ALL_REFRESH_FIELDS } from "../services/bookLookup";
import type { Book, Collection } from "../types";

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
    description: "",
    tags: [],
    cover: "",
    rating: 4,
    collectionIds: [],
    ...overrides,
  };
}

// Two books without a stored cover, one with one: "refresh without cover" must count 2.
const dune = makeBook({ id: "1", title: "Dune", author: "Frank Herbert" });
const berserk = makeBook({
  id: "2",
  title: "Berserk",
  author: "Kentaro Miura",
  kind: "Manga",
  status: "reading",
  cover: "https://example.test/berserk.jpg",
});
const blacksad = makeBook({ id: "3", title: "Blacksad", author: "Díaz Canales", kind: "BD", status: "wishlist" });
const library = [dune, berserk, blacksad];

const favourites: Collection = {
  id: "c1",
  name: "Favourites",
  description: "",
  accent: "indigo",
  type: "Default",
  bookIds: [],
};

function renderPanel(overrides: Partial<SelectionPanelProps> = {}) {
  const props: SelectionPanelProps = {
    books: library,
    shown: [dune, blacksad],
    checkedIds: new Set(["1", "3"]),
    onCheck: vi.fn(),
    onClose: vi.fn(),
    collections: [favourites],
    busy: false,
    onSetStatus: vi.fn(),
    onAddToCollection: vi.fn(),
    onDelete: vi.fn(),
    progress: null,
    onRefresh: vi.fn(),
    onCancelRefresh: vi.fn(),
    onDismissRefresh: vi.fn(),
    ...overrides,
  };
  const view = render(<SelectionPanel {...props} />);
  // Re-renders with some props changed, as the page does when the selection changes.
  const rerender = (changed: Partial<SelectionPanelProps>) => view.rerender(<SelectionPanel {...props} {...changed} />);
  return { props, rerender };
}

const region = () => screen.getByRole("region", { name: "Selected books" });

describe("SelectionPanel: selection", () => {
  it("shows the count and the selection buttons", () => {
    renderPanel();
    expect(within(region()).getByText("2 selected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Select all (3)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Select all shown (2)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear selection" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("hides select all shown when the filter shows the whole library", () => {
    renderPanel({ shown: library });
    expect(screen.queryByRole("button", { name: /Select all shown/ })).toBeNull();
  });

  it("select all, select shown and clear call onCheck with the right ids", () => {
    const { props } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Select all (3)" }));
    expect(props.onCheck).toHaveBeenLastCalledWith(new Set(["1", "2", "3"]));

    fireEvent.click(screen.getByRole("button", { name: "Select all shown (2)" }));
    expect(props.onCheck).toHaveBeenLastCalledWith(new Set(["1", "3"]));

    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(props.onCheck).toHaveBeenLastCalledWith(new Set());
  });

  it("turns select all off once every book is checked", () => {
    renderPanel({ checkedIds: new Set(["1", "2", "3"]) });
    expect(screen.getByRole("button", { name: "Select all (3)" }).hasAttribute("disabled")).toBe(true);
  });

  it("close leaves the selection mode", () => {
    const { props } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("SelectionPanel: actions on the checked books", () => {
  it("applies a chosen status at once to the checked books, then resets the select", () => {
    const { props } = renderPanel();
    const select = screen.getByLabelText("Set status") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "reading" } });
    expect(props.onSetStatus).toHaveBeenCalledWith([dune, blacksad], "reading");
    expect(select.value).toBe("");
  });

  it("adds the checked books to a collection chosen by name", () => {
    const { props } = renderPanel();
    const select = screen.getByLabelText("Add to collection") as HTMLSelectElement;
    expect(within(select).getByRole("option", { name: "Favourites" })).toBeTruthy();
    fireEvent.change(select, { target: { value: "c1" } });
    expect(props.onAddToCollection).toHaveBeenCalledWith([dune, blacksad], "c1");
  });

  it("hides the collection choice when there are no collections", () => {
    renderPanel({ collections: [] });
    expect(screen.queryByLabelText("Add to collection")).toBeNull();
  });

  it("asks in place before removing, and can back out", () => {
    const { props } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Remove 2 books?")).toBeTruthy();
    expect(props.onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Remove 2 books?")).toBeNull();
    expect(props.onDelete).not.toHaveBeenCalled();
  });

  it("removes the checked books once confirmed, then clears the selection", () => {
    const { props } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
    expect(props.onDelete).toHaveBeenCalledWith([dune, blacksad]);
    expect(props.onCheck).toHaveBeenLastCalledWith(new Set());
  });

  it("asks with the singular wording for one book", () => {
    renderPanel({ checkedIds: new Set(["2"]) });
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Remove 1 book?")).toBeTruthy();
  });

  it("refresh passes the checked books and the chosen fields, then ends the selection", () => {
    const { props } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Refresh metadata" }));
    fireEvent.click(screen.getByLabelText("Cover"));

    fireEvent.click(screen.getByRole("button", { name: "Refresh selected (2)" }));
    expect(props.onRefresh).toHaveBeenCalledWith([dune, blacksad], { ...ALL_REFRESH_FIELDS, cover: false });
    expect(props.onClose).toHaveBeenCalled();
  });

  it("refresh without cover looks at the whole library, not at the shown books", () => {
    const { props } = renderPanel({ shown: [berserk], checkedIds: new Set(["2"]) });
    fireEvent.click(screen.getByRole("button", { name: "Refresh metadata" }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh without cover (2)" }));
    expect(props.onRefresh).toHaveBeenCalledWith([dune, blacksad], ALL_REFRESH_FIELDS);
  });

  it("refresh is off when no field is chosen", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Refresh metadata" }));
    for (const label of ["Title", "Original title", "Author", "Volume", "Editor", "Collection", "Cover", "Category"]) {
      const box = screen.getByLabelText(label);
      if ((box as HTMLInputElement).checked) fireEvent.click(box);
    }
    expect(screen.getByRole("button", { name: "Refresh selected (2)" }).hasAttribute("disabled")).toBe(true);
  });

  it("the refresh sub-panel is announced as expanded", () => {
    renderPanel();
    const toggle = screen.getByRole("button", { name: "Refresh metadata" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("SelectionPanel: disabled states", () => {
  it("turns the actions off while a change is being saved", () => {
    renderPanel({ busy: true });
    expect((screen.getByLabelText("Set status") as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByLabelText("Add to collection") as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Remove" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Refresh metadata" }).hasAttribute("disabled")).toBe(true);
  });

  it("turns the bulk actions off when nothing is checked", () => {
    renderPanel({ checkedIds: new Set() });
    expect(within(region()).getByText("0 selected")).toBeTruthy();
    expect((screen.getByLabelText("Set status") as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Remove" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Clear selection" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Refresh metadata" }));
    expect(screen.getByRole("button", { name: "Refresh selected (0)" }).hasAttribute("disabled")).toBe(true);
  });

  it("an open removal question closes when the selection empties", () => {
    const { props, rerender } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Remove 2 books?")).toBeTruthy();

    rerender({ checkedIds: new Set() });
    expect(screen.queryByText(/Remove \d+ books?/)).toBeNull();
    expect(props.onDelete).not.toHaveBeenCalled();
  });
});

describe("SelectionPanel: metadata refresh progress", () => {
  const running: RefreshProgress = {
    total: 4,
    done: 2,
    refreshed: 2,
    changed: 1,
    failed: 0,
    providers: { "Open Library": { found: 1, notFound: 1, error: 0 } },
    cancelled: false,
    running: true,
  };

  it("replaces the selection rows with the progress, and offers Cancel", () => {
    const { props } = renderPanel({ progress: running });
    const panel = screen.getByRole("region", { name: "Metadata refresh" });
    expect(within(panel).getByRole("status").textContent).toBe("Refreshing 2 / 4… (2 refreshed, 1 changed)");
    expect(within(panel).getByRole("progressbar", { name: "Metadata refresh progress" }).getAttribute("aria-valuenow")).toBe(
      "2"
    );
    expect(within(panel).getByRole("list", { name: "Sources queried" }).textContent).toContain(
      "Open Library: 1 found, 1 not found"
    );
    expect(screen.queryByRole("button", { name: /Select all/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onCancelRefresh).toHaveBeenCalled();
  });

  it("shows the result with the failures once done, and Dismiss clears it", () => {
    const { props } = renderPanel({
      progress: { ...running, done: 4, refreshed: 3, changed: 1, failed: 1, running: false },
    });
    expect(screen.getByRole("status").textContent).toBe("Done: 3 refreshed, 1 changed, 1 not found or failed");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(props.onDismissRefresh).toHaveBeenCalled();
  });

  it("says Cancelled for a stopped refresh", () => {
    renderPanel({ progress: { ...running, cancelled: true, running: false, refreshed: 1, changed: 0 } });
    expect(screen.getByRole("status").textContent).toBe("Cancelled: 1 refreshed, 0 changed");
  });
});
