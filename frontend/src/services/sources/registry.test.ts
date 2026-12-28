import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_SOURCES, builtinName, customSources, isBuiltin, isEnabled, setSourceRows, sourcesReady, type BuiltinId } from "./registry";
import type { SourceDefinition, SourceRow } from "./types";

const mocks = vi.hoisted(() => ({
  rest: vi.fn(),
  hub: { user: null as null | { id: string } },
}));
vi.mock("../hub", () => ({ hub: mocks.hub, rest: mocks.rest }));

const definition = (...capabilities: Array<"isbn" | "search" | "series">): SourceDefinition => ({
  transport: "browser",
  format: "json",
  headers: {},
  operations: Object.fromEntries(
    capabilities.map((capability) => [capability, { method: "GET", url: "https://added.test/{query}", items: "", fields: { title: "title" } }])
  ),
});

const row = (id: string, patch: Partial<SourceRow> = {}): SourceRow => ({
  id,
  name: id,
  enabled: true,
  definition: null,
  daily_limit: null,
  cache_days: 7,
  has_key: false,
  ...patch,
});

beforeEach(() => {
  setSourceRows([]);
  mocks.hub.user = null;
  mocks.rest.mockReset();
});

afterEach(() => {
  setSourceRows([]);
  mocks.hub.user = null;
  vi.useRealTimers();
});

describe("the built-in sources", () => {
  it("are all on when the table has no row", () => {
    expect(BUILTIN_SOURCES.length).toBeGreaterThan(0);
    for (const source of BUILTIN_SOURCES) expect(isEnabled(source.id as BuiltinId)).toBe(true);
    expect(customSources("search")).toEqual([]);
  });

  it("are switched off by a row that says so, and only that one", () => {
    setSourceRows([row("bnf", { enabled: false }), row("sudoc", { enabled: true })]);
    expect(isEnabled("bnf")).toBe(false);
    expect(isEnabled("sudoc")).toBe(true);
    expect(isEnabled("openlibrary")).toBe(true);
  });

  it("keep the names the app shows", () => {
    expect(builtinName("bnf")).toBe("BnF");
    expect(builtinName("openlibrary")).toBe("Open Library");
    expect(builtinName("leslibraires")).toBe("Leslibraires.fr");
    expect(builtinName("epagine")).toBe("Epagine");
  });

  it("are recognised by id, not by any property of the object", () => {
    expect(isBuiltin("bnf")).toBe(true);
    expect(isBuiltin("constructor")).toBe(false);
    expect(isBuiltin("toString")).toBe(false);
  });
});

describe("customSources", () => {
  it("lists the added sources that are on and can answer the capability", () => {
    setSourceRows([
      row("search-and-isbn", { name: "Both", definition: definition("search", "isbn") }),
      row("search-off", { enabled: false, definition: definition("search") }),
      row("isbn-only", { name: "Isbn", definition: definition("isbn") }),
      row("no-definition"),
    ]);
    expect(customSources("search").map((source) => source.id)).toEqual(["search-and-isbn"]);
    expect(customSources("isbn").map((source) => source.id)).toEqual(["search-and-isbn", "isbn-only"]);
    expect(customSources("series")).toEqual([]);
  });
});

describe("sourcesReady", () => {
  it("resolves at once when nobody is signed in: the rows are not read", async () => {
    await expect(sourcesReady()).resolves.toBeUndefined();
    expect(mocks.rest).not.toHaveBeenCalled();
  });

  it("reads the rows of the signed-in user, once", async () => {
    mocks.hub.user = { id: "u" };
    mocks.rest.mockResolvedValueOnce([row("bnf", { enabled: false })]);
    await sourcesReady();
    await sourcesReady();
    expect(mocks.rest).toHaveBeenCalledTimes(1);
    expect(mocks.rest).toHaveBeenCalledWith("/sources?select=*&order=created_at,id");
    expect(isEnabled("bnf")).toBe(false);
  });

  it("never rejects, and does not ask again at every search after a failure", async () => {
    mocks.hub.user = { id: "u" };
    mocks.rest.mockRejectedValue(new Error("the database is down"));
    await expect(sourcesReady()).resolves.toBeUndefined();
    await expect(sourcesReady()).resolves.toBeUndefined();
    await expect(sourcesReady()).resolves.toBeUndefined();
    expect(mocks.rest).toHaveBeenCalledTimes(1);
    // The built-in sources stay on: the table could not say otherwise.
    expect(isEnabled("bnf")).toBe(true);
  });

  it("reads the rows again after five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    mocks.hub.user = { id: "u" };
    mocks.rest.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce([]);
    await sourcesReady();
    vi.setSystemTime(new Date("2026-01-01T10:04:59Z"));
    await sourcesReady();
    expect(mocks.rest).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2026-01-01T10:05:01Z"));
    await sourcesReady();
    expect(mocks.rest).toHaveBeenCalledTimes(2);
  });
});
