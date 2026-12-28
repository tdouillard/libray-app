import { afterEach, describe, expect, it } from "vitest";
import { textSources } from "./index";
import { setSourceRows } from "./registry";
import type { SourceRow } from "./types";

const addedSearch = (patch: Partial<SourceRow> = {}): SourceRow => ({
  id: "mine",
  name: "Mine",
  enabled: true,
  definition: {
    transport: "browser",
    format: "json",
    headers: {},
    operations: { search: { method: "GET", url: "https://mine.test/s?q={query}", items: "", fields: { title: "title" } } },
  },
  daily_limit: null,
  cache_days: 7,
  has_key: false,
  ...patch,
});

afterEach(() => setSourceRows([]));

describe("textSources", () => {
  it("lists the built-in text sources in the order they are asked, each with its name", async () => {
    const sources = await textSources();
    expect(sources.map((source) => source.name)).toEqual(["Inventaire", "swisscovery"]);
    expect(sources.every((source) => typeof source.search === "function")).toBe(true);
  });

  it("leaves out a built-in source that is switched off", async () => {
    setSourceRows([{ id: "inventaire", name: "Inventaire", enabled: false, definition: null, daily_limit: null, cache_days: 7, has_key: false }]);
    expect((await textSources()).map((source) => source.name)).toEqual(["swisscovery"]);
  });

  it("adds the sources of the administrators after the built-in ones, read when the search starts", async () => {
    expect((await textSources()).map((source) => source.name)).toEqual(["Inventaire", "swisscovery"]);

    setSourceRows([addedSearch(), addedSearch({ id: "off", name: "Off", enabled: false })]);
    const sources = await textSources();
    expect(sources.map((source) => source.name)).toEqual(["Inventaire", "swisscovery", "Mine"]);
    // No daily limit: asked with the free catalogues, not only as a last resort.
    expect(sources[2].lastResort).toBe(false);
  });
});
