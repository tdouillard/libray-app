import { fireEvent, render, screen, within } from "@testing-library/react";
import { DataPanel } from "./DataPanel";
import { libraryApi } from "../services/libraryApi";
import type { Book, Collection } from "../types";

vi.mock("../services/libraryApi", () => ({
  libraryApi: { getBooks: vi.fn(), getCollections: vi.fn(), createBooks: vi.fn() },
}));

const api = vi.mocked(libraryApi);

const book = (overrides: Partial<Book> = {}): Book => ({
  id: "existing",
  kind: "Book",
  title: "Dune",
  author: "Frank Herbert",
  writer: "",
  artist: "",
  volume: "1",
  publisher: "",
  editorCollection: "",
  originalTitle: "",
  isbn: "9782070368228",
  year: 1965,
  status: "owned",
  description: "",
  tags: [],
  cover: "",
  rating: 0,
  collectionIds: [],
  ...overrides,
});

/* A CSV file the user would choose: the header, then one line per title. */
const csvFile = (lines: string[], name = "books.csv") =>
  new File([["title,author,isbn", ...lines].join("\n")], name, { type: "text/csv" });

const chooseFile = (file: File) => {
  const input = screen.getByLabelText("Choose a file") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
};

beforeAll(() => {
  // jsdom has no object URLs: the download only needs them to exist.
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: vi.fn() });
});

// The download link is clicked in the export: jsdom does not start downloads, so the click does nothing here.
let click: { mockRestore: () => void };

beforeEach(() => {
  vi.clearAllMocks();
  api.getBooks.mockResolvedValue([]);
  api.getCollections.mockResolvedValue([] as Collection[]);
  api.createBooks.mockResolvedValue(undefined);
  click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
});

afterEach(() => {
  click.mockRestore();
});

describe("export", () => {
  it("downloads the spreadsheet and says how many books were exported", async () => {
    api.getBooks.mockResolvedValue([book(), book({ id: "two", title: "Emma" })]);
    render(<DataPanel />);

    fireEvent.click(screen.getByRole("button", { name: "Spreadsheet (CSV)" }));

    expect(await screen.findByText("2 books exported")).not.toBeNull();
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
  });

  it("downloads the full backup, with the collections", async () => {
    api.getCollections.mockResolvedValue([{ id: "c1", name: "Favourites", description: "", accent: "indigo", type: "Default", bookIds: [] }]);
    render(<DataPanel />);

    fireEvent.click(screen.getByRole("button", { name: "Full backup (JSON)" }));

    expect(await screen.findByText("0 books exported")).not.toBeNull();
    expect(api.getCollections).toHaveBeenCalled();
  });

  it("shows the failure and lets the user try again", async () => {
    api.getBooks.mockRejectedValueOnce(new Error("Network down"));
    render(<DataPanel />);

    fireEvent.click(screen.getByRole("button", { name: "Spreadsheet (CSV)" }));

    expect((await screen.findByRole("alert")).textContent).toBe("The export failed: Network down");
    fireEvent.click(screen.getByRole("button", { name: "Spreadsheet (CSV)" }));
    expect(await screen.findByText("0 books exported")).not.toBeNull();
  });
});

describe("import", () => {
  it("offers only CSV and JSON files, by a labelled file button", () => {
    render(<DataPanel />);
    const input = screen.getByLabelText("Choose a file") as HTMLInputElement;
    expect(input.type).toBe("file");
    expect(input.accept).toBe(".csv,.json,text/csv,application/json");
  });

  it("previews the file, then adds the new books when the user confirms", async () => {
    api.getBooks.mockResolvedValue([book()]);
    render(<DataPanel />);

    chooseFile(csvFile(["Dune,Herbert,9782070368228", "Emma,Austen,", "Persuasion,Austen,"]));

    expect(await screen.findByText("2 new books")).not.toBeNull();
    expect(screen.getByText("1 already in the library")).not.toBeNull();
    expect(screen.getByText("Emma")).not.toBeNull();
    expect(screen.getByText("Imported books are added to the library without collections.")).not.toBeNull();
    // Nothing is written before the click.
    expect(api.createBooks).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Add 2 books" }));

    expect(await screen.findByText("2 books added")).not.toBeNull();
    expect(api.createBooks).toHaveBeenCalledTimes(1);
    const [written] = api.createBooks.mock.calls[0];
    expect(written.map((b) => b.title)).toEqual(["Emma", "Persuasion"]);
    expect(written.every((b) => b.collectionIds.length === 0)).toBe(true);
    expect(new Set(written.map((b) => b.id)).size).toBe(2);
    expect(written.map((b) => b.id)).not.toContain("existing");
  });

  it("writes nothing when the user cancels the preview", async () => {
    render(<DataPanel />);

    chooseFile(csvFile(["Emma,Austen,"]));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("button", { name: "Add 1 book" })).toBeNull();
    expect(api.createBooks).not.toHaveBeenCalled();
  });

  it("adds the books already in the library only when the box is ticked", async () => {
    api.getBooks.mockResolvedValue([book()]);
    render(<DataPanel />);

    chooseFile(csvFile(["Dune,Herbert,9782070368228", "Emma,Austen,"]));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Add the books already in the library too" }));
    fireEvent.click(screen.getByRole("button", { name: "Add 2 books" }));

    expect(await screen.findByText("2 books added")).not.toBeNull();
    // New books first, then the ones already there.
    expect(api.createBooks.mock.calls[0][0].map((b) => b.title)).toEqual(["Emma", "Dune"]);
  });

  it("says that there is nothing new when every book is already there", async () => {
    api.getBooks.mockResolvedValue([book()]);
    render(<DataPanel />);

    chooseFile(csvFile(["Dune,Herbert,9782070368228"]));

    expect(await screen.findByText("Nothing new to add.")).not.toBeNull();
    expect((screen.getByRole("button", { name: "Add 0 books" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("lists the first five problems and how many more there are", async () => {
    render(<DataPanel />);

    chooseFile(csvFile(Array.from({ length: 7 }, (_, i) => `Book ${i},Anon,123`)));

    const alert = await screen.findByText("Problems (7)");
    const list = within(alert.parentElement as HTMLElement);
    expect(list.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("and 2 more")).not.toBeNull();
    expect(screen.getByText("Line 2: Invalid ISBN, left empty: 123")).not.toBeNull();
  });

  it("refuses a file without a title column, with the reason", async () => {
    render(<DataPanel />);

    chooseFile(new File(["author,year\nHerbert,1965\n"], "authors.csv", { type: "text/csv" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("No title column found. The file needs a column named Title (or titre, titel).");
    expect(screen.queryByRole("button", { name: /^Add / })).toBeNull();
  });

  it("stops at a failed group, says how many were added, and adds the rest without adding any twice", async () => {
    const lines = Array.from({ length: 250 }, (_, i) => `Book ${i},Anon,`);
    api.createBooks
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Server busy"))
      .mockResolvedValue(undefined);
    render(<DataPanel />);

    chooseFile(csvFile(lines));
    fireEvent.click(await screen.findByRole("button", { name: "Add 250 books" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Stopped: 200 of 250 books were added.");
    expect(alert.textContent).toContain("Server busy");
    expect(api.createBooks).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: "Add the remaining 50 books" }));

    expect(await screen.findByText("250 books added")).not.toBeNull();
    const calls = api.createBooks.mock.calls.map(([group]) => group.map((b) => b.id));
    // 250 books: a group of 200, then a group of 50, which fails and is sent again.
    expect(calls.map((ids) => ids.length)).toEqual([200, 50, 50]);
    // The failed group goes again with the same ids, and the first group is not sent again.
    expect(calls[2]).toEqual(calls[1]);
    expect(new Set(calls[0].concat(calls[2])).size).toBe(250);
  });

  it("can stop after a failed group, and keeps what was added", async () => {
    const lines = Array.from({ length: 250 }, (_, i) => `Book ${i},Anon,`);
    api.createBooks.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Server busy"));
    render(<DataPanel />);

    chooseFile(csvFile(lines));
    fireEvent.click(await screen.findByRole("button", { name: "Add 250 books" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop here" }));

    expect(await screen.findByText(/Stopped: 200 of 250 books were added/)).not.toBeNull();
    expect(api.createBooks).toHaveBeenCalledTimes(2);
  });
});
