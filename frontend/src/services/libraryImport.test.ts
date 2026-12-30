import { backupToJson, booksToCsv } from "./libraryExport";
import {
  IMPORT_GROUP_SIZE,
  MAX_IMPORT_BOOKS,
  MAX_IMPORT_BYTES,
  prepareBooks,
  readFileText,
  readImport,
  splitDuplicates,
  writeImportedBooks,
  type ImportedBook,
} from "./libraryImport";
import { libraryApi } from "./libraryApi";
import type { Book, Collection } from "../types";

vi.mock("./libraryApi", () => ({
  libraryApi: { getBooks: vi.fn(), getCollections: vi.fn(), createBooks: vi.fn() },
}));

const DUNE_ISBN = "9782070368228";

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
  isbn: DUNE_ISBN,
  year: 1965,
  status: "owned",
  description: "Arrakis.",
  tags: ["Science fiction", "Classique"],
  cover: "https://covers.example/dune.jpg",
  rating: 4.5,
  collectionIds: ["c1"],
  createdAt: "2026-01-02T10:00:00.000Z",
  ...overrides,
});

/* What an import gives back for a book of the library: the same fields, without the id, collections and date. */
const imported = (b: Book): ImportedBook => ({
  kind: b.kind,
  title: b.title,
  author: b.author,
  writer: b.writer,
  artist: b.artist,
  volume: b.volume,
  publisher: b.publisher,
  editorCollection: b.editorCollection,
  originalTitle: b.originalTitle,
  isbn: b.isbn,
  year: b.year,
  status: b.status,
  description: b.description,
  tags: b.tags,
  cover: b.cover,
  rating: b.rating,
  lentTo: b.lentTo ?? "",
});

const collections: Collection[] = [{ id: "c1", name: "Favourites", description: "", accent: "indigo", type: "Default", bookIds: [] }];

describe("round trips", () => {
  const library = [
    book(),
    book({
      id: "b2",
      kind: "BD",
      title: 'Astérix, "le Gaulois"',
      author: "Goscinny",
      writer: "René Goscinny",
      artist: "Albert Uderzo",
      volume: "2.5",
      isbn: "",
      year: 0,
      status: "borrowed",
      description: "Line one\nline two, with a comma.\n\n-- and a dash",
      tags: [],
      cover: "",
      rating: 0,
      collectionIds: [],
    }),
    book({ id: "b3", lentTo: "Alice", title: "=2+2 ; formula", isbn: "0261102214", volume: "", status: "wishlist", tags: ["one"] }),
  ];
  const expected = [imported(library[0]), imported(library[1]), { ...imported(library[2]), isbn: "9780261102217" }];

  it("reads back our spreadsheet exactly", () => {
    const result = readImport(booksToCsv(library, collections), "libray-2026-01-05.csv");
    expect(result.source).toBe("libray-csv");
    expect(result.problems).toEqual([]);
    expect(result.books).toEqual(expected);
  });

  it("reads back our JSON backup exactly, and ignores its collections", () => {
    const result = readImport(backupToJson(library, collections, new Date()), "libray-2026-01-05.json");
    expect(result.source).toBe("json");
    expect(result.problems).toEqual([]);
    expect(result.books).toEqual(expected);
  });
});

describe("Goodreads export", () => {
  const sample = [
    "Book Id,Title,Author,Author l-F,Additional Authors,ISBN,ISBN13,My Rating,Average Rating,Publisher,Binding,Number of Pages,Year Published,Original Publication Year,Date Read,Date Added,Bookshelves,Bookshelves with positions,Exclusive Shelf,My Review,Spoiler,Private Notes,Read Count,Owned Copies",
    '1,"The Hobbit","J.R.R. Tolkien","Tolkien, J.R.R.","","=""0261102214""","=""9780261102217""",5,4.28,"HarperCollins",Paperback,310,1993,1937,2020/01/05,2019/12/30,"favorites, classics","favorites (#1), classics (#4)",read,,,,1,0',
    '2,"Dune","Frank Herbert","Herbert, Frank","Brian Herbert","=""""","=""""",0,4.25,"Ace",Paperback,412,,1965,,2024/01/01,"to-read","to-read (#1)",to-read,,,,0,0',
    '3,"Blade Runner","Philip K. Dick","Dick, Philip K.","","=""""","=""9780261103344""",0,4.10,"Penguin",Paperback,300,,1982,,2024/02/02,"currently-reading","currently-reading (#1)",currently-reading,,,,0,0',
  ].join("\r\n");

  it("maps the shelves to statuses, the ISBN-13 and the years, and keeps the other tags", () => {
    const result = readImport(sample, "goodreads_library_export.csv");
    expect(result.source).toBe("goodreads");
    expect(result.problems).toEqual([]);
    expect(result.books).toEqual([
      expect.objectContaining({
        title: "The Hobbit",
        author: "J.R.R. Tolkien",
        isbn: "9780261102217",
        year: 1993,
        rating: 5,
        status: "owned",
        tags: ["favorites", "classics"],
      }),
      expect.objectContaining({
        title: "Dune",
        author: "Frank Herbert, Brian Herbert",
        isbn: "",
        year: 1965,
        rating: 0,
        status: "wishlist",
        tags: [],
      }),
      expect.objectContaining({
        title: "Blade Runner",
        isbn: "9780261103344",
        year: 1982,
        status: "reading",
        tags: [],
      }),
    ]);
  });
});

describe("French and German spreadsheets", () => {
  it("reads a French file with semicolons, a comma as decimal separator and French status labels", () => {
    const text = [
      "Titre;Auteur;Type;Tome;Éditeur;Année;Note;Statut;Genre;ISBN;Résumé;Couverture",
      "Le Petit Prince;Antoine de Saint-Exupéry;Livre;;Gallimard;1946;4,5;Possédé;Conte;978-2-07-036822-8;Un aviateur;https://covers.example/petit.jpg",
      "Astérix;Goscinny;BD;1;Hachette;1961;;En cours;BD;;;",
      "Watchmen;Alan Moore;BD;;Urban;1987;;À lire;;;;",
      "Notes;Anon;Livre;;;;;Emprunté;;;;",
    ].join("\n");
    const result = readImport(text, "livres.csv");
    expect(result.source).toBe("csv");
    expect(result.problems).toEqual([]);
    expect(result.books[0]).toEqual({
      kind: "Book",
      title: "Le Petit Prince",
      author: "Antoine de Saint-Exupéry",
      writer: "",
      artist: "",
      volume: "",
      publisher: "Gallimard",
      editorCollection: "",
      originalTitle: "",
      isbn: "9782070368228",
      year: 1946,
      status: "owned",
      description: "Un aviateur",
      tags: ["Conte"],
      cover: "https://covers.example/petit.jpg",
      rating: 4.5,
      lentTo: "",
    });
    expect(result.books.map((b) => [b.title, b.kind, b.volume, b.status])).toEqual([
      ["Le Petit Prince", "Book", "", "owned"],
      ["Astérix", "BD", "1", "reading"],
      ["Watchmen", "BD", "", "wishlist"],
      ["Notes", "Book", "", "borrowed"],
    ]);
  });

  it("reads a German file with its own column names and labels", () => {
    const text = [
      "Titel;Autor;Band;Verlag;Jahr;Bewertung;Schlagworte;Status",
      "Momo;Michael Ende;;Thienemann;1973;3;Kinderbuch, Klassiker;Gelesen",
      "Maus;Art Spiegelman;1;Fischer;1986;;Comic;Wunschliste",
    ].join("\n");
    const result = readImport(text, "buecher.csv");
    expect(result.books).toEqual([
      expect.objectContaining({ title: "Momo", author: "Michael Ende", year: 1973, rating: 3, tags: ["Kinderbuch", "Klassiker"], status: "owned" }),
      expect.objectContaining({ title: "Maus", volume: "1", status: "wishlist", tags: ["Comic"] }),
    ]);
  });

  it("reads the BOM of a file saved by Excel and the accents of a Windows-1252 file", async () => {
    const result = readImport("\uFEFFTitle,Author\nÉtranger,Camus\n", "x.csv");
    expect(result.books[0].title).toBe("Étranger");

    const latin = new File([new Uint8Array([0x54, 0xe9, 0x6c])], "latin.csv");
    expect(await readFileText(latin)).toBe("Tél");
    expect(await readFileText(new File(["Été"], "utf8.csv"))).toBe("Été");
  });
});

describe("bad values", () => {
  const text = [
    "title,author,kind,status,year,rating,isbn,cover,tags,description",
    "Good,Me,Film,lost,3000,7,123,javascript:alert(1),\"a,b\",",
    ",No title here,Book,owned,1990,3,,,,",
    "Old,Anon,BD,owned,abc,-1,9780261103344,ftp://example.org/y.png,,",
    `Long,Anon,,,,,,,,${"x".repeat(5001)}`,
  ].join("\n");

  it("keeps the good value, sets the bad ones to their default and tells what was left out", () => {
    const result = readImport(text, "bad.csv");
    expect(result.books.map((b) => b.title)).toEqual(["Good", "Old", "Long"]);
    expect(result.books[0]).toMatchObject({ kind: "Book", status: "owned", year: 0, rating: 0, isbn: "", cover: "", tags: ["a", "b"] });
    expect(result.books[1]).toMatchObject({ kind: "BD", year: 0, rating: 0, isbn: "9780261103344", cover: "" });
    expect(result.books[2].description).toHaveLength(5000);
    expect(result.problems).toEqual([
      { line: 2, reason: "Invalid ISBN, left empty: 123" },
      { line: 3, reason: "No title: the book is skipped." },
      { line: 5, reason: "Text too long: cut to 5000 characters." },
    ]);
  });

  it("keeps 30 tags at most", () => {
    const tags = Array.from({ length: 35 }, (_, i) => `tag${i}`).join(";");
    const result = readImport(`title,tags\nDune,"${tags}"\n`, "tags.csv");
    expect(result.books[0].tags).toHaveLength(30);
    expect(result.problems).toEqual([{ line: 2, reason: "Too many tags: only 30 kept." }]);
  });

  it("reads ISBNs written with dashes, as ISBN-10 or as ISBN-13", () => {
    const result = readImport("title,isbn\nA,978-2-07-036822-8\nB,207036822X\n", "isbn.csv");
    expect(result.books.map((b) => b.isbn)).toEqual([DUNE_ISBN, DUNE_ISBN]);
    expect(result.problems).toEqual([]);
  });
});

describe("refused files", () => {
  it("refuses a file without a title column, with the reason", () => {
    expect(() => readImport("author,year\nHerbert,1965\n", "authors.csv")).toThrow("No title column found.");
  });

  it("refuses an empty file, a text that is too big and more books than the limit", () => {
    expect(() => readImport("  \n", "empty.csv")).toThrow("The file is empty.");
    expect(() => readImport("x".repeat(MAX_IMPORT_BYTES + 1), "big.csv")).toThrow("larger than 10 MB");
    const rows = Array.from({ length: MAX_IMPORT_BOOKS + 1 }, (_, i) => `Book ${i}`).join("\n");
    expect(() => readImport(`title\n${rows}\n`, "many.csv")).toThrow("more than 5000 books");
  });
});

describe("hostile JSON", () => {
  it("reads only the known fields, with their types checked, and never takes over keys of the file", () => {
    const text = `{
      "format": "libray", "version": 1, "exportedAt": "2026-01-01T00:00:00.000Z", "collections": [{"name": "x"}],
      "books": [
        {"title": "Safe", "year": "1999", "rating": "4", "tags": "a;b", "kind": 42, "status": {"x": 1},
         "cover": "https://covers.example/c.png", "id": "attacker", "collectionIds": ["c1"], "isAdmin": true,
         "__proto__": {"polluted": true}, "constructor": "x", "hasOwnProperty": 1},
        7,
        null,
        {"title": ["an", "array"]},
        {"title": "Wrong types", "volume": 6, "publisher": false, "description": {"html": "<b>x</b>"}, "isbn": 9780261103344}
      ]
    }`;
    const result = readImport(text, "hostile.json");
    expect(result.books).toHaveLength(2);
    expect(Object.keys(result.books[0]).sort()).toEqual(
      ["artist", "author", "cover", "description", "editorCollection", "isbn", "kind", "originalTitle", "publisher", "rating", "status", "tags", "title", "volume", "writer", "year", "lentTo"].sort()
    );
    expect(result.books[0]).toMatchObject({ title: "Safe", year: 1999, rating: 4, tags: ["a", "b"], kind: "Book", status: "owned" });
    expect(result.books[1]).toMatchObject({ title: "Wrong types", volume: "6", publisher: "", description: "", isbn: "9780261103344" });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(result.problems.map((p) => p.line)).toEqual([2, 3, 4]);
  });

  it("refuses what is not a Libray backup, and a backup of another version", () => {
    expect(() => readImport("{ not json", "broken.json")).toThrow("not a Libray backup");
    expect(() => readImport('{"books": []}', "other.json")).toThrow("not a Libray backup");
    expect(() => readImport('{"format": "libray", "version": 2, "books": []}', "new.json")).toThrow("newer version");
  });
});

describe("duplicates", () => {
  const existing = [
    book({ id: "e1", title: "Dune", volume: "1", isbn: DUNE_ISBN }),
    book({ id: "e2", title: "Fondation", volume: "", isbn: "" }),
    book({ id: "e3", title: "Astérix", volume: "2", isbn: "" }),
  ];
  const incoming = (overrides: Partial<ImportedBook>): ImportedBook => ({ ...imported(book({ isbn: "" })), ...overrides });

  it("finds a book of the library by its ISBN, even written as ISBN-10", () => {
    const split = splitDuplicates([incoming({ title: "Something else", isbn: DUNE_ISBN }), incoming({ title: "Other", isbn: "207036822X" })], existing);
    expect(split.known.map((b) => b.title)).toEqual(["Something else", "Other"]);
  });

  it("finds a book by its title and volume, whatever the case and accents, but not another volume", () => {
    const split = splitDuplicates(
      [incoming({ title: "DUNE", volume: "1" }), incoming({ title: "asterix", volume: "2" }), incoming({ title: "Fondation", volume: "2" })],
      existing
    );
    expect(split.known.map((b) => b.title)).toEqual(["DUNE", "asterix"]);
    expect(split.fresh.map((b) => b.title)).toEqual(["Fondation"]);
  });

  it("keeps the first copy of a book repeated in the file, and only that one", () => {
    const split = splitDuplicates([incoming({ title: "Neuromancien", volume: "" }), incoming({ title: "Neuromancien", volume: "" }), incoming({ title: "Neuromancien", volume: "2" })], []);
    expect(split.fresh.map((b) => b.volume)).toEqual(["", "2"]);
    expect(split.repeated).toHaveLength(1);
  });

  it("does not match books without a title or an ISBN", () => {
    const split = splitDuplicates([incoming({ title: "...", volume: "" }), incoming({ title: "...", volume: "" })], [book({ title: "...", isbn: "" })]);
    expect(split.known).toEqual([]);
    expect(split.fresh).toHaveLength(2);
  });
});

describe("writing", () => {
  beforeEach(() => {
    vi.mocked(libraryApi.createBooks).mockReset();
  });

  it("gives each new book a new id and no collection", () => {
    const books = prepareBooks([imported(book())]);
    expect(books[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(books[0].collectionIds).toEqual([]);
    expect(books[0].title).toBe("Dune");
  });

  it("writes in groups and, when a group fails, stops with the books before it; continuing adds nothing twice", async () => {
    const books = prepareBooks(Array.from({ length: 450 }, (_, i) => imported(book({ title: `Book ${i}` }))));
    const written: string[][] = [];
    vi.mocked(libraryApi.createBooks)
      .mockImplementationOnce(async (group) => {
        written.push(group.map((b) => b.id));
      })
      .mockImplementationOnce(async () => {
        throw new Error("Network down");
      })
      .mockImplementation(async (group) => {
        written.push(group.map((b) => b.id));
      });

    const progress: number[] = [];
    const first = await writeImportedBooks(books, 0, (done) => progress.push(done));
    expect(IMPORT_GROUP_SIZE).toBe(200);
    expect(first.written).toBe(200);
    expect(first.failure?.error).toEqual(new Error("Network down"));
    expect(progress).toEqual([200]);

    const second = await writeImportedBooks(books, first.written, (done) => progress.push(done));
    expect(second).toEqual({ written: 450, failure: null });

    const groupSizes = vi.mocked(libraryApi.createBooks).mock.calls.map(([group]) => group.length);
    expect(groupSizes).toEqual([200, 200, 200, 50]);
    const ids = written.flat();
    expect(new Set(ids).size).toBe(450);
    expect(ids).toEqual(books.map((b) => b.id));
  });
});
