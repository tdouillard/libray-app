import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { AddBookDrawer, type AddBookDrawerProps } from "./AddBookDrawer";
import type { Book } from "../types";

const lookupMock = vi.fn();
const detectMock = vi.fn();

vi.mock("../services/bookLookup", async () => ({
  ...(await vi.importActual<typeof import("../services/bookLookup")>("../services/bookLookup")),
  lookupBookByIsbn: (isbn: string) => lookupMock(isbn),
}));

vi.mock("barcode-detector/ponyfill", () => ({
  prepareZXingModule: vi.fn(),
  BarcodeDetector: class {
    detect = detectMock;
  },
}));

vi.mock("zxing-wasm/reader/zxing_reader.wasm?url", () => ({ default: "/zxing_reader.wasm" }));

const DUNE_ISBN = "9782344059487"; // valid ISBN-13
const OTHER_ISBN = "9780306406157"; // valid ISBN-13, a different book

const dune: Book = {
  id: "b1",
  kind: "Book",
  title: "Dune",
  author: "Frank Herbert",
  writer: "",
  artist: "",
  volume: "",
  publisher: "",
  editorCollection: "",
  originalTitle: "",
  isbn: DUNE_ISBN,
  year: 1965,
  status: "owned",
  description: "",
  tags: [],
  cover: "",
  rating: 0,
  collectionIds: [],
};

function renderDrawer(props: Partial<AddBookDrawerProps> = {}) {
  const onAdd = props.onAdd ?? vi.fn<AddBookDrawerProps["onAdd"]>().mockResolvedValue(undefined);
  const onClose = props.onClose ?? vi.fn();
  const onOpenExisting = props.onOpenExisting ?? vi.fn();
  render(
    <AddBookDrawer
      {...props}
      books={props.books ?? []}
      onAdd={onAdd}
      onClose={onClose}
      onOpenExisting={onOpenExisting}
    />
  );
  return { onAdd, onClose, onOpenExisting };
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const typeIn = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: /^(Save book|Add anyway)$/ }));

beforeEach(() => {
  lookupMock.mockReset();
  detectMock.mockReset();
  // jsdom: a secure context with no camera, so the scanner shows its message and nothing else.
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
});

describe("AddBookDrawer: saving", () => {
  it("adds a book with no ISBN: rating 0, no tags, empty description, no year", async () => {
    const { onAdd, onClose } = renderDrawer();

    typeIn("Title", "Goetz");
    save();

    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Goetz",
        kind: "Book",
        isbn: "",
        year: 0,
        status: "owned",
        rating: 0,
        tags: [],
        description: "",
        cover: "",
      })
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("the more-details part is closed by default", () => {
    renderDrawer();

    expect(screen.getByText("More details").closest("details")?.open).toBe(false);
  });

  it("refuses a typed ISBN that is not valid, and keeps the focus on the field", () => {
    const { onAdd } = renderDrawer();

    typeIn("Title", "Goetz");
    typeIn("ISBN", "123");
    save();

    expect(screen.getByRole("alert")).toHaveTextContent("This is not a valid ISBN");
    expect(onAdd).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field("ISBN"));
  });

  it("does not add the book twice on a double click", () => {
    const { onAdd } = renderDrawer({ onAdd: vi.fn(() => new Promise<void>(() => undefined)) });

    typeIn("Title", "Goetz");
    save();
    // The button is disabled now, but a second submit (Enter, a fast double tap) must still not add the book.
    const saving = screen.getByRole("button", { name: "Saving…" });
    expect(saving).toBeDisabled();
    fireEvent.submit(saving.closest("form") as HTMLFormElement);

    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("keeps the drawer open with everything typed when the save fails", async () => {
    const { onClose } = renderDrawer({ onAdd: vi.fn().mockRejectedValue(new Error("Disk full")) });

    typeIn("Title", "Dune");
    typeIn("Author", "Frank Herbert");
    save();

    expect(await screen.findByRole("alert")).toHaveTextContent("The book could not be added: Disk full");
    expect(field("Title").value).toBe("Dune");
    expect(field("Author").value).toBe("Frank Herbert");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save book" })).toBeEnabled();
  });

  it("add another: empties the form, keeps type and status, stays open and focuses the ISBN", async () => {
    const { onAdd, onClose } = renderDrawer();

    fireEvent.change(field("Type"), { target: { value: "BD" } });
    fireEvent.change(field("Status"), { target: { value: "reading" } });
    fireEvent.click(screen.getByLabelText("Add another"));
    typeIn("Title", "Goetz");
    typeIn("Writer", "Fane");
    save();

    await waitFor(() => expect(field("Title").value).toBe(""));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(field("Type").value).toBe("BD");
    expect(field("Status").value).toBe("reading");
    expect(field("Writer").value).toBe("");
    expect(document.activeElement).toBe(field("ISBN"));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent('Added "Goetz".');
  });
});

describe("AddBookDrawer: ISBN lookup", () => {
  it("fills the form from the lookup and opens the more-details part", async () => {
    lookupMock.mockResolvedValue({
      title: "Goetz",
      author: "Fane, Didier Cassegrain",
      publisher: "Big Kana",
      volume: "3",
      year: 2014,
      cover: "https://covers.example/goetz.jpg",
      tags: ["Manga"],
      description: "A summary.",
      sources: ["BnF"],
    });
    const { onAdd } = renderDrawer();

    typeIn("ISBN", "978-2-344-05948-7");
    fireEvent.click(screen.getByRole("button", { name: "Lookup" }));

    await waitFor(() => expect(field("Title").value).toBe("Goetz"));
    expect(lookupMock).toHaveBeenCalledWith(DUNE_ISBN);
    expect(field("Author").value).toBe("Fane, Didier Cassegrain");
    expect(field("Year").value).toBe("2014");
    expect(screen.getByText("Book information imported (BnF).")).toBeInTheDocument();
    expect(screen.getByText("More details").closest("details")?.open).toBe(true);
    expect(screen.getByAltText("Cover of Goetz")).toHaveAttribute("src", "https://covers.example/goetz.jpg");

    save();
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        isbn: DUNE_ISBN,
        publisher: "Big Kana",
        volume: "3",
        tags: ["Manga"],
        description: "A summary.",
        cover: "https://covers.example/goetz.jpg",
        rating: 0,
      })
    );
  });

  it("looks the ISBN up on Enter, without saving the book", async () => {
    lookupMock.mockResolvedValue({ title: "Goetz" });
    const { onAdd } = renderDrawer();

    typeIn("ISBN", DUNE_ISBN);
    fireEvent.keyDown(field("ISBN"), { key: "Enter" });

    await waitFor(() => expect(field("Title").value).toBe("Goetz"));
    expect(lookupMock).toHaveBeenCalledWith(DUNE_ISBN);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("says so when the lookup throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    lookupMock.mockRejectedValue(new Error("network down"));
    renderDrawer();

    typeIn("ISBN", DUNE_ISBN);
    fireEvent.click(screen.getByRole("button", { name: "Lookup" }));

    expect(await screen.findByText(/The lookup failed/)).toBeInTheDocument();
    vi.mocked(console.error).mockRestore();
  });

  it("ignores a slow lookup for an old ISBN when a newer one has answered", async () => {
    let resolveOld: (value: unknown) => void = () => undefined;
    lookupMock
      .mockImplementationOnce(() => new Promise((resolve) => (resolveOld = resolve)))
      .mockResolvedValueOnce({ title: "New book" });
    renderDrawer();

    typeIn("ISBN", DUNE_ISBN);
    fireEvent.click(screen.getByRole("button", { name: "Lookup" }));
    typeIn("ISBN", OTHER_ISBN);
    fireEvent.keyDown(field("ISBN"), { key: "Enter" });
    await waitFor(() => expect(field("Title").value).toBe("New book"));

    await act(async () => resolveOld({ title: "Old book" }));
    expect(field("Title").value).toBe("New book");
  });
});

describe("AddBookDrawer: duplicates", () => {
  it("warns about a book already in the library, and does not block the save", async () => {
    const { onAdd, onOpenExisting } = renderDrawer({ books: [dune] });

    typeIn("ISBN", "978-2-344-05948-7");
    typeIn("Title", "Dune again");

    expect(screen.getByRole("status")).toHaveTextContent("Already in your library: Dune");
    fireEvent.click(screen.getByRole("button", { name: "Open it" }));
    expect(onOpenExisting).toHaveBeenCalledWith("b1");

    save();
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("says Add anyway while a duplicate is shown", () => {
    renderDrawer({ books: [dune] });

    typeIn("ISBN", DUNE_ISBN);
    typeIn("Title", "Dune");

    expect(screen.getByRole("button", { name: "Add anyway" })).toBeInTheDocument();
  });
});

describe("AddBookDrawer: types", () => {
  it("BD: the writer and the artist make the author line", () => {
    const { onAdd } = renderDrawer();

    fireEvent.change(field("Type"), { target: { value: "BD" } });
    expect(screen.queryByLabelText("Author")).toBeNull();
    typeIn("Title", "Goetz");
    typeIn("Writer", "Fane");
    typeIn("Artist", "Cassegrain");
    save();

    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "BD",
        author: "Fane, Cassegrain",
        writer: "Fane",
        artist: "Cassegrain",
      })
    );
  });

  it("switching the type carries the author over to the writer, so nothing typed is lost", () => {
    renderDrawer();

    typeIn("Author", "Patrick Rothfuss");
    fireEvent.change(field("Type"), { target: { value: "Manga" } });

    expect(field("Writer").value).toBe("Patrick Rothfuss");
  });
});

describe("AddBookDrawer: closing", () => {
  it("asks before discarding typed content, and closes on Discard", () => {
    const { onClose } = renderDrawer();

    typeIn("Title", "Goetz");
    fireEvent.keyDown(field("Title"), { key: "Escape" });

    expect(screen.getByText("Discard this book?")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByText("Discard this book?")).toBeNull();
    expect(field("Title").value).toBe("Goetz");

    fireEvent.keyDown(field("Title"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes at once when nothing was typed", () => {
    const { onClose } = renderDrawer();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Discard this book?")).toBeNull();
  });

  it("keeps Tab inside the dialog", () => {
    renderDrawer();

    const saveButton = screen.getByRole("button", { name: "Save book" });
    saveButton.focus();
    fireEvent.keyDown(saveButton, { key: "Tab" });

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
  });

  it("gives the focus back to the opener when it closes", () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button
            type="button"
            onClick={() => setOpen(true)}
          >
            Open
          </button>
          {open && <AddBookDrawer books={[]} onAdd={vi.fn()} onClose={() => setOpen(false)} onOpenExisting={vi.fn()} />}
        </>
      );
    }
    render(<Host />);

    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(field("ISBN"));

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe("AddBookDrawer: scanner", () => {
  it("opens the scanner first, and closing it without an ISBN closes the drawer", async () => {
    const { onClose } = renderDrawer({ startWithScanner: true });

    const scanner = await screen.findByRole("dialog", { name: "Scan a book ISBN" });
    fireEvent.click(within(scanner).getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape while the scanner is open closes only the scanner", () => {
    const { onClose } = renderDrawer();

    fireEvent.click(screen.getByRole("button", { name: "Scan" }));
    expect(screen.getByRole("dialog", { name: "Scan a book ISBN" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "Scan a book ISBN" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Add a book" })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
