import { afterEach, describe, expect, it, vi } from "vitest";
import { CatalogueError } from "../shelfCatalogue";
import { MIN_NAME_SIMILARITY, findAuthors, idrefQuery, nameSimilarity } from "./idref";
import frankThilliez from "./__fixtures__/idref-frank-thilliez.json";
import annaStuart from "./__fixtures__/idref-anna-stuart.json";
import thiliez from "./__fixtures__/idref-thiliez.json";
import tongCuong from "./__fixtures__/idref-tong-cuong.json";
import { setSourceRows } from "./registry";

afterEach(() => {
  vi.unstubAllGlobals();
});

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
/** IdRef answers with the fixture, whatever the query: the ranking of the names is what is tested. */
const serve = (fixture: unknown) => vi.fn(async () => ok(fixture));
const queryOf = (mock: ReturnType<typeof serve>) => new URL(String((mock.mock.calls[0] as unknown as [string])[0])).searchParams.get("q");

describe("idrefQuery: the search of the names", () => {
  it("asks each word of the name, fuzzy when it is long enough", () => {
    expect(idrefQuery("frank thilliez")).toBe("persname_t:(frank~ AND thilliez~)");
    expect(idrefQuery("valerie tong cuong")).toBe("persname_t:(valerie~ AND tong~ AND cuong~)");
  });

  it("matches a short word exactly, and sends the words only (no operator, quote or wildcard typed by the user)", () => {
    expect(idrefQuery("Kees van Dongen")).toBe("persname_t:(kees~ AND van AND dongen~)");
    const query = idrefQuery('"Thilliez" (*) ~1 : \\ d');
    expect(query).toBe("persname_t:(thilliez~)");
    expect(idrefQuery("Jean-Marc (Dupont) +OR*")).toMatch(/^persname_t:\([a-z0-9~ AND]+\)$/);
  });

  it("is empty for a text with no word", () => {
    expect(idrefQuery(" -- ")).toBe("");
  });
});

describe("nameSimilarity: how close a typed name is to a known one", () => {
  it("is 1 for the same name, whatever the case and the accents", () => {
    expect(nameSimilarity("FRANCK THILLIEZ", "Franck Thilliez")).toBe(1);
    expect(nameSimilarity("valerie tong cuong", "Valérie Tong Cuong")).toBe(1);
  });

  it("finds a misspelt given name or a surname alone", () => {
    expect(nameSimilarity("frank thilliez", "Franck Thilliez")).toBeGreaterThan(0.9);
    expect(nameSimilarity("THILIEZ", "Franck Thilliez")).toBeGreaterThanOrEqual(MIN_NAME_SIMILARITY);
  });

  it("is low for a name that is not the one typed", () => {
    expect(nameSimilarity("anna stuart", "Stuart, V. G.")).toBeLessThan(MIN_NAME_SIMILARITY);
    expect(nameSimilarity("jean dupont", "Franck Thilliez")).toBeLessThan(MIN_NAME_SIMILARITY);
  });
});

describe("findAuthors: the names of the authors close to the one typed", () => {
  it("gives 'Franck Thilliez' first for a misspelt name (frank thilliez, from the IdRef answer)", async () => {
    const fetch = serve(frankThilliez);
    vi.stubGlobal("fetch", fetch);
    const names = await findAuthors("frank thilliez");

    expect(names[0]).toBe("Franck Thilliez");
    expect(names.length).toBeLessThanOrEqual(5);
    expect(names.every((name) => nameSimilarity("frank thilliez", name) >= MIN_NAME_SIMILARITY)).toBe(true);
    expect(queryOf(fetch)).toBe("persname_t:(frank~ AND thilliez~)");
  });

  it("gives the name in its usual form for an upper-case typed name", async () => {
    vi.stubGlobal("fetch", serve(frankThilliez));
    expect(await findAuthors("FRANCK THILLIEZ")).toContain("Franck Thilliez");
  });

  it("finds the author of a name with a misspelt surname (fuzzy answer), without dates in the name", async () => {
    vi.stubGlobal("fetch", serve(thiliez));
    const names = await findAuthors("THILIEZ");

    // Every person with this surname is as close: the names of the 5 first, in IdRef order, dates left out.
    expect(names).toHaveLength(5);
    expect(names.every((name) => /^[^()]+$/.test(name))).toBe(true);
    expect(names).toContain("Ernest Thilliez");
  });

  it("gives 'Anna Stuart' first, and only the names that are close to the one typed", async () => {
    vi.stubGlobal("fetch", serve(annaStuart));
    const names = await findAuthors("anna stuart");

    expect(names[0]).toBe("Anna Stuart");
    expect(names.every((name) => nameSimilarity("anna stuart", name) >= MIN_NAME_SIMILARITY)).toBe(true);
  });

  it("gives the author of the typed name, with its accents", async () => {
    vi.stubGlobal("fetch", serve(tongCuong));
    expect(await findAuthors("valerie tong cuong")).toEqual(["Valérie Tong Cuong"]);
  });

  it("gives an empty list when no name is close", async () => {
    vi.stubGlobal("fetch", serve({ response: { numFound: 0, docs: [] } }));
    expect(await findAuthors("jean dupont xyzabc")).toEqual([]);
  });

  it("gives an empty list for a text with no word, without any request", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await findAuthors(" ")).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects an HTTP error, as overloaded when IdRef is", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
    const error = await findAuthors("thilliez").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CatalogueError);
    expect(error).toMatchObject({ status: 500, overloaded: true });
  });

  it("stops with the abort of the user, as an AbortError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))
      )
    );
    const controller = new AbortController();
    const pending = findAuthors("frank thilliez", controller.signal).catch((caught: unknown) => caught);
    controller.abort();
    expect(await pending).toHaveProperty("name", "AbortError");
  });
});

describe("findAuthors: the switch of IdRef", () => {
  afterEach(() => setSourceRows([]));

  it("asks nothing and gives no name when IdRef is switched off", async () => {
    setSourceRows([{ id: "idref", name: "IdRef", enabled: false, definition: null, daily_limit: null, cache_days: 7, has_key: false }]);
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    expect(await findAuthors("frank thilliez")).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
