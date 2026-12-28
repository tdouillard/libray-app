import { describe, expect, it } from "vitest";
import { checkDefinition, usesKey } from "./definition";
import type { SourceDefinition } from "./types";

const operation = (extra: Record<string, unknown> = {}) => ({
  method: "GET",
  url: "https://catalogue.example.org/search?q={query}",
  items: "items",
  fields: { isbn: "isbn", title: "title", volumes: "volumes" },
  ...extra,
});

const definition = (operations: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  transport: "browser",
  format: "json",
  headers: {},
  operations,
  ...extra,
});

/** The problem codes of a value: none when it is sound. */
const problemsOf = (value: unknown) => {
  const result = checkDefinition(value);
  return "problems" in result ? result.problems : [];
};

describe("checkDefinition", () => {
  it("gives the definition back when it is sound", () => {
    const value = definition({ isbn: operation(), search: operation({ fields: { isbn: "isbn", title: "title" } }) });
    expect(checkDefinition(value)).toEqual({ definition: value });
  });

  it("accepts a path that is the answer itself for the items, and a POST body with {query} in a JSON string", () => {
    const value = definition({
      search: operation({ method: "POST", url: "https://api.example.org/graphql", body: '{"query":"{query}"}', items: "" }),
    });
    expect(checkDefinition(value)).toHaveProperty("definition");
  });

  it("refuses an address that is not https, has a placeholder in its host, or is private", () => {
    const withUrl = (url: string) => problemsOf(definition({ series: operation({ url, fields: { series: "name", volumes: "v" } }) }));
    expect(withUrl("http://catalogue.example.org/?q={query}")).toEqual(["address"]);
    expect(withUrl("https://{host}.example.org/?q={query}")).toEqual(["address"]);
    expect(withUrl("https://192.168.0.10/?q={query}")).toEqual(["address"]);
    expect(withUrl("https://localhost/?q={query}")).toEqual(["address"]);
    expect(withUrl("https://nas.local/?q={query}")).toEqual(["address"]);
  });

  it("asks for {query} in the url or the body, except for CSV", () => {
    expect(problemsOf(definition({ isbn: operation({ url: "https://catalogue.example.org/all" }) }))).toEqual(["query-missing"]);
    expect(problemsOf(definition({ series: operation({ url: "https://catalogue.example.org/all", fields: { series: "name", volumes: "v" } }) }, { format: "csv" }))).toEqual([]);
    expect(problemsOf(definition({ isbn: operation({ url: "https://catalogue.example.org/all" }) }, { format: "csv" }))).toEqual([]);
  });

  it("refuses {key} in a browser definition, in the url or a header", () => {
    expect(problemsOf(definition({ isbn: operation({ url: "https://catalogue.example.org/{query}?k={key}" }) }))).toEqual(["browser-key"]);
    expect(problemsOf(definition({ isbn: operation() }, { headers: { authorization: "Bearer {key}" } }))).toEqual(["browser-key"]);
  });

  it("refuses a POST body that is not JSON once the placeholders are replaced", () => {
    const body = (text: string) => problemsOf(definition({ isbn: operation({ method: "POST", body: text }) }, { transport: "server" }));
    expect(body('{"q":{query}}')).toEqual(["body"]);
    expect(body('{"q":"{query}"}')).toEqual([]);
  });

  it("refuses a path that cannot be read, and an empty path for a field", () => {
    expect(problemsOf(definition({ isbn: operation({ fields: { isbn: "isbn[type=ISBN", title: "title" } }) }))).toEqual(["path"]);
    expect(problemsOf(definition({ isbn: operation({ fields: { isbn: "", title: "title" } }) }))).toEqual(["path"]);
  });

  it("asks for a title to isbn and search, an ISBN to search, and the volumes to series", () => {
    expect(problemsOf(definition({ isbn: operation({ fields: { isbn: "isbn" } }) }))).toEqual(["title-missing"]);
    expect(problemsOf(definition({ search: operation({ fields: { title: "title" } }) }))).toEqual(["isbn-missing"]);
    expect(problemsOf(definition({ series: operation({ fields: { series: "name" } }) }))).toEqual(["volumes-missing"]);
  });

  it("refuses a definition without operations", () => {
    expect(problemsOf(definition({}))).toEqual(["operations"]);
  });

  it("refuses anything else malformed with 'shape'", () => {
    expect(problemsOf(null)).toEqual(["shape"]);
    expect(problemsOf(definition({ isbn: operation({ method: "PUT" }) }))).toEqual(["shape"]);
    expect(problemsOf(definition({ isbn: operation({ fields: { author: "x" } }) }))).toEqual(["shape"]);
    expect(problemsOf(definition({ lookup: operation() }))).toEqual(["shape"]);
    expect(problemsOf({ ...definition({ isbn: operation() }), transport: "ftp" })).toEqual(["shape"]);
  });

  it("lists each problem once", () => {
    const value = definition({
      isbn: operation({ url: "http://a.example.org/{key}" }),
      search: operation({ url: "http://a.example.org/{key}" }),
    });
    expect(problemsOf(value).sort()).toEqual(["address", "browser-key", "query-missing"]);
  });
});

describe("usesKey", () => {
  it("tells whether a {key} is sent", () => {
    const withKey = { transport: "server", format: "json", headers: {}, operations: { isbn: operation({ url: "https://a.example.org/{query}?k={key}" }) } } as unknown as SourceDefinition;
    const withHeader = { ...withKey, headers: { authorization: "Bearer {key}" }, operations: { isbn: operation() } } as unknown as SourceDefinition;
    const without = { ...withKey, operations: { isbn: operation() } } as unknown as SourceDefinition;
    expect(usesKey(withKey)).toBe(true);
    expect(usesKey(withHeader)).toBe(true);
    expect(usesKey(without)).toBe(false);
  });
});
