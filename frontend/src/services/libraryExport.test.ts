import { parseCsv } from "./csv";
import {
  EXPORT_COLUMNS,
  backupToJson,
  booksToCsv,
  booksToRows,
  downloadText,
  exportFileName,
} from "./libraryExport";
import type { Book, Collection } from "../types";

const book = (overrides: Partial<Book> = {}): Book => ({
  id: "b1",
  kind: "Book",
  title: "Dune",
  author: "Frank Herbert",
  writer: "",
  artist: "",
  volume: "1",
  publisher: "Pocket",
  editorCollection: "Science-fiction",
  originalTitle: "Dune",
  isbn: "9782070368228",
  year: 1965,
  status: "owned",
  description: "Arrakis.",
  tags: ["sf", "classic"],
  cover: "https://covers.example/dune.jpg",
  rating: 4.5,
  collectionIds: ["c1", "gone"],
  createdAt: "2026-01-02T10:00:00.000Z",
  ...overrides,
});

const collections: Collection[] = [
  { id: "c1", name: "Favourites", description: "", accent: "indigo", type: "Default", bookIds: ["b1"] },
];

describe("spreadsheet export", () => {
  it("has the English column names, one line per book after the header", () => {
    const rows = booksToRows([book(), book({ id: "b2", title: "Emma" })], collections);
    expect(rows[0]).toEqual([...EXPORT_COLUMNS]);
    expect(EXPORT_COLUMNS).toEqual([
      "title",
      "author",
      "writer",
      "artist",
      "volume",
      "kind",
      "status",
      "isbn",
      "year",
      "publisher",
      "editorCollection",
      "originalTitle",
      "rating",
      "tags",
      "collections",
      "description",
      "cover",
      "lentTo",
      "createdAt",
    ]);
    expect(rows).toHaveLength(3);
  });

  it("writes tags and collection names joined with '; ', and leaves out unknown collection ids", () => {
    const [, row] = booksToRows([book()], collections);
    expect(row[EXPORT_COLUMNS.indexOf("tags")]).toBe("sf; classic");
    expect(row[EXPORT_COLUMNS.indexOf("collections")]).toBe("Favourites");
    expect(row[EXPORT_COLUMNS.indexOf("createdAt")]).toBe("2026-01-02T10:00:00.000Z");
    expect(row[EXPORT_COLUMNS.indexOf("rating")]).toBe("4.5");
    expect(row[EXPORT_COLUMNS.indexOf("year")]).toBe("1965");
  });

  it("writes a valid ISBN-10 as ISBN-13 digits, so that a spreadsheet keeps the leading zero", () => {
    const [, row] = booksToRows([book({ isbn: "0261102214" })], collections);
    expect(row[EXPORT_COLUMNS.indexOf("isbn")]).toBe("9780261102217");
  });

  it("keeps an ISBN that is not valid as it was typed", () => {
    const [, row] = booksToRows([book({ isbn: "12-34" })], collections);
    expect(row[EXPORT_COLUMNS.indexOf("isbn")]).toBe("12-34");
  });

  it("is a UTF-8 CSV with a byte order mark, and guards a title that starts with a formula", () => {
    const text = booksToCsv([book({ title: "=HYPERLINK(\"x\")" })], collections);
    expect(text.startsWith("\uFEFF")).toBe(true);
    const parsed = parseCsv(text);
    expect(parsed[1][0]).toBe('=HYPERLINK("x")');
    expect(text).toContain("'=HYPERLINK");
  });
});

describe("JSON backup", () => {
  it("holds the format, the version, the date, every book and every collection", () => {
    const date = new Date("2026-03-04T05:06:07.000Z");
    const data = JSON.parse(backupToJson([book()], collections, date));
    expect(data).toEqual({
      format: "libray",
      version: 1,
      exportedAt: "2026-03-04T05:06:07.000Z",
      books: [book()],
      collections,
    });
  });
});

describe("file names", () => {
  it("use the local date of the device", () => {
    expect(exportFileName("csv", new Date(2026, 0, 5, 23, 30))).toBe("libray-2026-01-05.csv");
    expect(exportFileName("json", new Date(2026, 11, 27))).toBe("libray-2026-12-27.json");
  });
});

describe("downloadText", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("clicks a temporary link to a Blob, then releases the URL", () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => "blob:libray-test");
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const clicks: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push({ href: this.href, download: this.download });
    });

    downloadText("libray-2026-01-05.json", "{}", "application/json");

    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(clicks).toEqual([{ href: "blob:libray-test", download: "libray-2026-01-05.json" }]);
    expect(document.querySelector("a[download]")).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:libray-test");
  });
});
