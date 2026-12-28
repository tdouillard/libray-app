import { afterEach, describe, expect, it, vi } from "vitest";
import { setSourceRows } from "./registry";
import { findSpellings } from "./wikipedia";

afterEach(() => vi.unstubAllGlobals());

function stub(titles: string[] | Error, suggestion?: string) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("opensearch")) {
      if (titles instanceof Error) throw titles;
      return { ok: true, status: 200, json: async () => ["", titles, [], []] };
    }
    return { ok: true, status: 200, json: async () => ({ query: { searchinfo: suggestion ? { suggestion } : {}, search: [] } }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("findSpellings: the title as it is written, for a text with a mistake", () => {
  it("gives the close article once, without the kind of article it is", async () => {
    stub(["Chanson douce", "Chanson douce (film)", "Chanson d'une jeunesse sans repos"], "chanson douce");
    expect(await findSpellings("chanson douse")).toEqual(["Chanson douce"]);
  });

  it("leaves out what is not alike, and the text itself", async () => {
    stub(["Le Chat du rabbin", "Joann Sfar"], "le chat du rabbin");
    expect(await findSpellings("le chat du rabbin")).toEqual([]);
  });

  it("one answer is enough when the other fails", async () => {
    stub(new Error("offline"), "la horde du contrevent");
    expect(await findSpellings("la hordre du contrevant")).toEqual(["la horde du contrevent"]);
  });

  it("asks nothing for a very short text", async () => {
    const fetchMock = stub([]);
    expect(await findSpellings("one")).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("findSpellings: the switch of Wikipedia", () => {
  afterEach(() => setSourceRows([]));

  it("asks nothing and gives no spelling when Wikipedia is switched off", async () => {
    setSourceRows([{ id: "wikipedia", name: "Wikipedia", enabled: false, definition: null, daily_limit: null, cache_days: 7, has_key: false }]);
    const fetchMock = stub(["La Horde du Contrevent"]);

    expect(await findSpellings("la hordre du contrevant")).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
