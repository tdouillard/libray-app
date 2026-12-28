import { describe, expect, it } from "vitest";
import { CatalogueError } from "../catalogueError";
import { parseBody, readAnswer, suggestMapping, valuesAt } from "./readAnswer";
import { SOURCE_TEMPLATES } from "./templates";
import type { SourceOperation } from "./types";

const operation = (fields: SourceOperation["fields"], extra: Partial<SourceOperation> = {}): SourceOperation => ({
  method: "GET",
  url: "https://example.org/?q={query}",
  items: "items",
  fields,
  ...extra,
});

describe("parseBody", () => {
  it("reads JSON as it is", () => {
    expect(parseBody('{"items":[{"title":"A"}]}', "json")).toEqual({ items: [{ title: "A" }] });
  });

  it("rejects a JSON answer that is not JSON, with a CatalogueError", () => {
    expect(() => parseBody("<html>", "json")).toThrow(CatalogueError);
  });

  it("reads XML by local names: attributes, repeated children as a list, text as #text", () => {
    const xml = '<a:root xmlns:a="urn:x"><a:book id="1"><t lang="fr">Titre</t><t>Title</t></a:book></a:root>';
    const doc = parseBody(xml, "xml") as { root: { book: { id: string; t: unknown[] } } };
    expect(doc.root.book.id).toBe("1");
    expect(doc.root.book.t).toEqual([{ lang: "fr", "#text": "Titre" }, "Title"]);
  });

  it("keeps a child named __proto__ as a plain key", () => {
    const doc = parseBody("<root><__proto__>x</__proto__></root>", "xml") as { root: Record<string, unknown> };
    expect(Object.getPrototypeOf(doc.root)).toBeNull();
    expect(doc.root.__proto__).toBe("x");
  });

  it("rejects XML that cannot be read, with a CatalogueError", () => {
    expect(() => parseBody("<root><open>", "xml")).toThrow(CatalogueError);
  });

  it("reads CSV rows as objects keyed by the header, with ';' as delimiter", () => {
    expect(parseBody("Titre;Auteur\nA;X\nB\n", "csv")).toEqual([
      { Titre: "A", Auteur: "X" },
      { Titre: "B", Auteur: "" },
    ]);
  });

  it("rejects an empty CSV", () => {
    expect(() => parseBody("", "csv")).toThrow(CatalogueError);
  });
});

describe("valuesAt", () => {
  const node = {
    book: [
      { title: "A", authors: ["X", "Y"], identifiers: [{ type: "ISBN_13", identifier: "9782070612758" }, { type: "OTHER", identifier: "1" }] },
      { title: "B", publisher: { name: "Ed" } },
    ],
  };

  it("walks names, flattening lists", () => {
    expect(valuesAt(node, "book.title")).toEqual(["A", "B"]);
    expect(valuesAt(node, "book.authors")).toEqual(["X", "Y"]);
    expect(valuesAt(node, "book.publisher.name")).toEqual(["Ed"]);
  });

  it("keeps the elements whose key is the value: a[k=v]", () => {
    expect(valuesAt(node, "book.identifiers[type=ISBN_13].identifier")).toEqual(["9782070612758"]);
    expect(valuesAt(node, "book[title=B].publisher.name")).toEqual(["Ed"]);
  });

  it("reads a value inside brackets that contains a dot or a pipe", () => {
    const doc = { items: [{ key: "a.b", value: "dotted" }, { key: "c|d", value: "piped" }] };
    expect(valuesAt(doc, "items[key=a.b].value")).toEqual(["dotted"]);
    expect(valuesAt(doc, "items[key=c|d].value")).toEqual(["piped"]);
  });

  it("takes the first alternative with a value: p|q", () => {
    expect(valuesAt(node, "book.nothing|book.title")).toEqual(["A", "B"]);
    expect(valuesAt(node, "book.title|book.authors")).toEqual(["A", "B"]);
  });

  it("gives the node itself for the empty path, a list flattened", () => {
    expect(valuesAt(["a", ["b"]], "")).toEqual(["a", "b"]);
    expect(valuesAt({ x: 1 }, "")).toEqual([{ x: 1 }]);
  });

  it("gives the text of an element that has #text", () => {
    expect(valuesAt({ a: { lang: "fr", "#text": "Bonjour" } }, "a")).toEqual(["Bonjour"]);
  });

  it("returns nothing for a path it cannot read", () => {
    expect(valuesAt(node, "book[title=A")).toEqual([]);
    expect(valuesAt(node, "book||title")).toEqual([]);
  });
});

describe("readAnswer", () => {
  it("reads the fields and turns them: ISBN, volume, year, authors, description, https links", () => {
    const body = JSON.stringify({
      items: [
        {
          isbn: "978-2-07-061275-8",
          title: "Titre",
          n: "12",
          year: "Publié en 1999",
          authors: "Thilliez, Franck (1973-....); Franck Thilliez|Anne Bon",
          html: "<p>Un <b>bon</b> livre</p>",
          cover: "http://img.example.org/a.jpg",
          link: "ftp://example.org/x",
        },
      ],
    });
    const [record] = readAnswer(
      body,
      "json",
      operation({ isbn: "isbn", title: "title", volume: "n", year: "year", authors: "authors", description: "html", cover: "cover", url: "link" }),
      "search",
      "x"
    );
    expect(record).toMatchObject({
      isbn: "9782070612758",
      title: "Titre",
      volume: 12,
      year: 1999,
      authors: ["Franck Thilliez", "Anne Bon"],
      description: "Un bon livre",
      cover: "https://img.example.org/a.jpg",
    });
    expect(record.url).toBeUndefined();
  });

  it("counts the distinct volumes of a list, the same number once", () => {
    const body = JSON.stringify({
      items: [
        { title: "Blacksad", volumes: ["1 - Quelque part", "2 - Arctic-Nation", "2 - Arctic-Nation [Tirage Limité]", "3 [Tirage de tête]"] },
        { title: "Un", volumes: "12" },
        { title: "Zéro", volumes: ["[x]"] },
      ],
    });
    const records = readAnswer(body, "json", operation({ title: "title", volumes: "volumes" }), "search", "x");
    expect(records.map((record) => record.volumes)).toEqual([3, 12, undefined]);
  });

  it("keeps the ISBN asked for, and drops a record whose ISBN is another book", () => {
    const body = JSON.stringify({
      items: [
        { ids: [{ t: "ISBN_10", v: "2070612750" }, { t: "ISBN_13", v: "9782070612758" }], title: "Multi" },
        { ids: [{ t: "ISBN_13", v: "9782290411667" }], title: "Autre" },
        { title: "Sans ISBN" },
      ],
    });
    const fields = { isbn: "ids.v", title: "title" };
    const records = readAnswer(body, "json", operation(fields), "isbn", "9782070612758");
    expect(records).toEqual([
      expect.objectContaining({ isbn: "9782070612758", title: "Multi" }),
    ]);
  });

  it("keeps every record of a search", () => {
    const body = JSON.stringify({ items: [{ isbn: "9782290411667", title: "A" }, { title: "B" }] });
    expect(readAnswer(body, "json", operation({ isbn: "isbn", title: "title" }), "search", "x")).toHaveLength(2);
  });

  it("keeps the series of the same name, a trailing article counting as leading", () => {
    const body = JSON.stringify({
      items: [
        { series: "L'Atelier des sorciers", title: "1" },
        { series: "Atelier des sorciers (l')", title: "2" },
        { series: "Les Gouttes de Dieu", title: "3" },
        { series: "Atelier des sorciers II", title: "4" },
      ],
    });
    const fields = { series: "series", title: "title" };
    const records = readAnswer(body, "json", operation(fields), "series", "Atelier des sorciers (l')");
    expect(records.map((record) => record.title)).toEqual(["1", "2"]);
    const gouttes = readAnswer(body, "json", operation(fields), "series", "Gouttes de Dieu (les)");
    expect(gouttes.map((record) => record.title)).toEqual(["3"]);
  });

  it("compares the title for a series when no series is mapped", () => {
    const body = JSON.stringify({ items: [{ title: "Blacksad" }, { title: "Blacksad : Amarillo" }] });
    expect(readAnswer(body, "json", operation({ title: "title" }), "series", "Blacksad")).toHaveLength(1);
  });

  it("applies where to the items", () => {
    const body = JSON.stringify({ items: [{ language: "fr", title: "A" }, { language: "en", title: "B" }] });
    const records = readAnswer(body, "json", operation({ title: "title" }, { where: { language: "fr" } }), "search", "x");
    expect(records.map((record) => record.title)).toEqual(["A"]);
  });

  it("reads CSV rows", () => {
    const body = "title;volumes;artists\nYoko;3;Nakae|Tanaka\n";
    const [record] = readAnswer(body, "csv", operation({ title: "title", volumes: "volumes", authors: "artists" }, { items: "" }), "search", "x");
    expect(record).toMatchObject({ title: "Yoko", volumes: 3, authors: ["Nakae", "Tanaka"] });
  });
});

describe("suggestMapping", () => {
  it("finds the shallowest list of books and the MARC paths with brackets", () => {
    const xml = `<?xml version="1.0"?>
<searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/"><numberOfRecords>1</numberOfRecords><records>
<record><recordData><record xmlns="http://www.loc.gov/MARC21/slim" type="Bibliographic">
<datafield tag="020" ind1=" " ind2=" "><subfield code="a">9783518189474</subfield></datafield>
<datafield tag="100" ind1="1" ind2=" "><subfield code="a">Kafka, Franz</subfield></datafield>
<datafield tag="245" ind1="1" ind2="0"><subfield code="a">Kafka. Der Verschollene</subfield><subfield code="c">Franz Kafka</subfield></datafield>
<datafield tag="264" ind1=" " ind2="1"><subfield code="b">Suhrkamp</subfield><subfield code="c">2028</subfield></datafield>
</record></recordData></record>
<record><recordData><record xmlns="http://www.loc.gov/MARC21/slim" type="Bibliographic">
<datafield tag="245" ind1="1" ind2="0"><subfield code="a">Autre</subfield></datafield>
</record></recordData></record>
</records></searchRetrieveResponse>`;
    const suggestion = suggestMapping(xml, "xml", "isbn");
    expect(suggestion.items).toBe("searchRetrieveResponse.records.record");
    expect(suggestion.paths).toContainEqual({ path: "recordData.record.datafield[tag=245].subfield[code=a]", sample: "Kafka. Der Verschollene" });
    expect(suggestion.fields).toMatchObject({
      isbn: "recordData.record.datafield[tag=020].subfield[code=a]",
      title: "recordData.record.datafield[tag=245].subfield[code=a]",
      authors: "recordData.record.datafield[tag=100].subfield[code=a]",
      publisher: "recordData.record.datafield[tag=264].subfield[code=b]",
      year: "recordData.record.datafield[tag=264].subfield[code=c]",
    });
  });

  it("reads a list under a key, and guesses the title and the volume count", () => {
    const body = JSON.stringify({
      data: [{ id: "1", attributes: { canonicalTitle: "Naruto", volumeCount: 72, synopsis: "<p>x</p>" } }],
    });
    const suggestion = suggestMapping(body, "json", "series");
    expect(suggestion.items).toBe("data");
    expect(suggestion.fields).toEqual({ series: "attributes.canonicalTitle", volumes: "attributes.volumeCount" });
    expect(suggestion.paths).toContainEqual({ path: "attributes.volumeCount", sample: "72" });
  });

  it("gives the bracket path of a list of typed identifiers", () => {
    const body = JSON.stringify({ items: [{ identifiers: [{ type: "ISBN_13", identifier: "9782070612758" }], title: "A" }] });
    const suggestion = suggestMapping(body, "json", "isbn");
    expect(suggestion.paths.map((entry) => entry.path)).toContain("identifiers[type=ISBN_13].identifier");
    expect(suggestion.fields.isbn).toBe("identifiers[type=ISBN_13].identifier");
  });

  it("takes the rows of a CSV as the items", () => {
    const suggestion = suggestMapping("title,volumes\nA,3\n", "csv", "series");
    expect(suggestion.items).toBe("");
    expect(suggestion.fields).toEqual({ series: "title", volumes: "volumes" });
  });

  it("gives at most 100 paths, each sample at most 80 characters", () => {
    const item = Object.fromEntries(Array.from({ length: 150 }, (_, index) => [`f${index}`, "x".repeat(200)]));
    const suggestion = suggestMapping(JSON.stringify({ items: [item] }), "json", "isbn");
    expect(suggestion.paths).toHaveLength(100);
    expect(suggestion.paths.every((entry) => entry.sample.length <= 80)).toBe(true);
  });
});

describe("library catalogues", () => {
  const record = (isbn: string, title: string) =>
    `<record><recordData><record type="Bibliographic"><datafield tag="020"><subfield code="a">${isbn}</subfield></datafield>` +
    `<datafield tag="100"><subfield code="a">Kafka, Franz</subfield></datafield>` +
    `<datafield tag="245"><subfield code="a">${title}</subfield></datafield></record></recordData></record>`;
  const answer = (...records: string[]) => `<answer><records>${records.join("")}</records></answer>`;
  const one = answer(record("9783833310195", "\u0098Die\u009C Verwandlung"));

  it("suggests from one record what also reads several", () => {
    const { items, fields } = suggestMapping(one, "xml", "isbn");
    const operation = { method: "GET" as const, url: "https://catalogue.example/{query}", items, fields };
    expect(readAnswer(one, "xml", operation, "isbn", "9783833310195")).toMatchObject([{ title: "Die Verwandlung", authors: ["Franz Kafka"] }]);
    const two = answer(record("9782070612758", "Autre"), record("9783833310195", "Die Verwandlung"));
    expect(readAnswer(two, "xml", operation, "isbn", "9783833310195")).toMatchObject([{ title: "Die Verwandlung" }]);
    expect(readAnswer(two, "xml", operation, "search", "x")).toHaveLength(2);
  });

  it("does not use a record without the ISBN asked for", () => {
    const operation = { method: "GET" as const, url: "https://catalogue.example/{query}", items: "", fields: { title: "title", isbn: "isbn" } };
    expect(readAnswer('[{"title":"Something"}]', "json", operation, "isbn", "9783833310195")).toEqual([]);
  });
});

it("matches a series named in another script", () => {
  const operation = { method: "GET" as const, url: "https://catalogue.example/{query}", items: "", fields: { series: "name", volumes: "n" } };
  expect(readAnswer('[{"name":"進撃の巨人","n":34},{"name":"葬送のフリーレン","n":12}]', "json", operation, "series", "進撃の巨人")).toMatchObject([{ volumes: 34 }]);
});

it("suggests the names written with underscores", () => {
  const body = '{"docs":[{"title":"Blacksad","author_name":["Juan Díaz Canales"],"first_publish_year":2000,"isbn":["9782205049657"]}]}';
  expect(suggestMapping(body, "json", "isbn")).toMatchObject({ items: "docs", fields: { title: "title", authors: "author_name", year: "first_publish_year", isbn: "isbn" } });
});

describe("what each answer needs (the search of Hardcover)", () => {
  const hits = (...documents: object[]) =>
    JSON.stringify({ data: { search: { results: { hits: documents.map((document) => ({ document, highlights: [{ snippet: "x" }] })) } } } });
  const books = hits({
    author_names: ["Juan Díaz Canales"],
    description: "A cat",
    featured_series: { series: { name: "Blacksad", primary_books_count: 7 } },
    featured_series_position: 1,
    image: { url: "https://covers.example/a.jpg" },
    isbns: ["9781595823939", "9782205049657"],
    release_date: "2000-11-01",
    release_year: 2000,
    title: "Blacksad",
  });
  const series = hits({ author: { name: "Juan" }, author_name: "Juan Díaz Canales", books_count: 12, name: "Blacksad", primary_books_count: 7 });

  it("suggests only the fields a search uses", () => {
    expect(suggestMapping(books, "json", "search")).toMatchObject({ items: "data.search.results.hits" });
    expect(suggestMapping(books, "json", "search").fields).toEqual({
      isbn: "document.isbns",
      title: "document.title",
      authors: "document.author_names",
      volume: "document.featured_series_position",
      year: "document.release_year",
    });
  });

  it("suggests the name and the count of a series, and nothing else", () => {
    expect(suggestMapping(series, "json", "series").fields).toEqual({ series: "document.name", volumes: "document.primary_books_count" });
  });

  it("reads both with the template, a French edition first", () => {
    const { search, series: total } = SOURCE_TEMPLATES.find(({ id }) => id === "hardcover")!.definition.operations;
    expect(readAnswer(books, "json", search!, "search", "Blacksad")).toMatchObject([{ isbn: "9782205049657", title: "Blacksad", year: 2000 }]);
    expect(readAnswer(series, "json", total!, "series", "blacksad")).toMatchObject([{ series: "Blacksad", volumes: 7 }]);
  });

  it("does not take the picture for the address of the book", () => {
    const { fields } = suggestMapping('[{"title":"A","isbn":"9782205049657","image":{"url":"https://covers.example/a.jpg"}}]', "json", "isbn");
    expect(fields.cover).toBe("image.url");
    expect(fields.url).toBeUndefined();
  });
});
