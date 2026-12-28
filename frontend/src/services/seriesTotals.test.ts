import { act, renderHook, waitFor } from "@testing-library/react";
import type { SeriesQuery, SeriesTotal } from "../collections/types";
import { useSeriesTotals } from "../hooks/useSeriesTotals";
import { anilistSlot } from "./bookLookup";
import { setSourceRows } from "./sources/registry";
import type { SourceRow } from "./sources/types";
import { fetchSeriesTotal, isStale, readCachedTotal, setManualTotal } from "./seriesTotals";

vi.mock("./bookLookup", () => ({ anilistSlot: vi.fn(() => Promise.resolve()) }));

const DAY = 24 * 60 * 60 * 1000;
const CACHE_KEY = "libray.seriesTotals";

const manga: SeriesQuery = { id: "series:berserk", name: "Berserk", kind: "Manga", originalTitle: "ベルセルク" };
const bd: SeriesQuery = { id: "series:blake", name: "Blake et Mortimer", kind: "BD" };
const book: SeriesQuery = { id: "series:dune", name: "Dune", kind: "Book" };

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

const notFound = () => new Response("", { status: 404 });

interface Routes {
  /** AniList answer for the search term. Default: 404 (not found). */
  anilist?: (search: string) => Response;
  /** Wikidata search hits for a language. Default: none. */
  search?: (language: string) => string[];
  /** Wikidata entities by id. Default: none. */
  entities?: Record<string, Record<string, unknown>>;
  /** Any other address (an added source): its answer, or undefined to fall through. */
  added?: (url: string) => Response | undefined;
}

/** Routes every catalogue call to the fake answers. Unknown URLs fail like a network error. */
function routedFetch(routes: Routes = {}) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const elsewhere = routes.added?.(url);
    if (elsewhere) return elsewhere;
    if (url.startsWith("https://graphql.anilist.co")) {
      const body = JSON.parse(String(init?.body)) as { variables: { search: string } };
      return routes.anilist ? routes.anilist(body.variables.search) : notFound();
    }
    if (url.includes("action=wbsearchentities")) {
      const language = new URL(url).searchParams.get("language") ?? "";
      return json({ search: (routes.search?.(language) ?? []).map((id) => ({ id })) });
    }
    if (url.includes("action=wbgetentities")) {
      const ids = (new URL(url).searchParams.get("ids") ?? "").split("|");
      return json({ entities: Object.fromEntries(ids.map((id) => [id, routes.entities?.[id] ?? {}])) });
    }
    throw new TypeError(`unexpected url ${url}`);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** A Wikidata entity stating a number of parts (and optionally an end time). */
function parts(amount: string, ended = false) {
  return {
    claims: {
      P2635: [{ rank: "normal", mainsnak: { datavalue: { value: { amount } } } }],
      ...(ended ? { P582: [{ rank: "normal", mainsnak: {} }] } : {}),
    },
  };
}

function urlsOf(fn: ReturnType<typeof routedFetch>): string[] {
  return fn.mock.calls.map(([input]) => String(input));
}

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(anilistSlot).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("fetchSeriesTotal", () => {
  it("reads a finished manga from AniList, searching by the original title", async () => {
    const fetchMock = routedFetch({
      anilist: () => json({ data: { Media: { volumes: 42, status: "FINISHED" } } }),
    });

    const total = await fetchSeriesTotal(manga);

    expect(total).toMatchObject({ total: 42, ongoing: false, source: "anilist" });
    expect(anilistSlot).toHaveBeenCalled();
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { variables: { search: string } };
    expect(body.variables.search).toBe("ベルセルク");
    expect(urlsOf(fetchMock).some((url) => url.includes("wikidata"))).toBe(false);
  });

  it("flags a manga still releasing as ongoing", async () => {
    routedFetch({ anilist: () => json({ data: { Media: { volumes: 20, status: "RELEASING" } } }) });

    expect(await fetchSeriesTotal(manga)).toMatchObject({ total: 20, ongoing: true, source: "anilist" });
  });

  it("keeps ongoing when AniList has no volume count yet and Wikidata answers", async () => {
    routedFetch({
      anilist: () => json({ data: { Media: { volumes: null, status: "RELEASING" } } }),
      search: (language) => (language === "en" ? ["Q1"] : []),
      entities: { Q1: parts("+30", true) },
    });

    expect(await fetchSeriesTotal(manga)).toMatchObject({ total: 30, ongoing: true, source: "wikidata" });
  });

  it("falls back to Wikidata when AniList does not know the manga, skipping candidates without P2635", async () => {
    routedFetch({
      search: (language) => (language === "en" ? ["Q1", "Q2"] : []),
      entities: { Q1: {}, Q2: parts("+8") },
    });

    const total = await fetchSeriesTotal(manga);

    expect(total).toMatchObject({ total: 8, ongoing: true, source: "wikidata" });
  });

  it("retries AniList once after a 429, honouring Retry-After", async () => {
    let calls = 0;
    const fetchMock = routedFetch({
      anilist: () => {
        calls += 1;
        return calls === 1
          ? new Response("", { status: 429, headers: { "Retry-After": "1" } })
          : json({ data: { Media: { volumes: 5, status: "FINISHED" } } });
      },
    });

    expect(await fetchSeriesTotal(manga)).toMatchObject({ total: 5, source: "anilist" });
    expect(urlsOf(fetchMock).filter((url) => url.startsWith("https://graphql.anilist.co"))).toHaveLength(2);
    expect(vi.mocked(anilistSlot).mock.calls.length).toBe(2);
  });

  it("sends BD straight to Wikidata, French labels first", async () => {
    const fetchMock = routedFetch({
      search: (language) => (language === "fr" ? ["Q9"] : []),
      entities: { Q9: parts("+12", true) },
    });

    const total = await fetchSeriesTotal(bd);

    expect(total).toMatchObject({ total: 12, ongoing: false, source: "wikidata" });
    const urls = urlsOf(fetchMock);
    expect(urls.some((url) => url.startsWith("https://graphql.anilist.co"))).toBe(false);
    const firstSearch = urls.find((url) => url.includes("wbsearchentities"));
    expect(firstSearch).toContain("language=fr");
    expect(firstSearch).toContain(`search=${encodeURIComponent("Blake et Mortimer")}`);
  });

  it("uses Wikidata for a book", async () => {
    routedFetch({
      search: (language) => (language === "en" ? ["Q3"] : []),
      entities: { Q3: parts("+2", true) },
    });

    expect(await fetchSeriesTotal(book)).toMatchObject({ total: 2, source: "wikidata" });
  });

  it("answers unknown when no source knows the series", async () => {
    routedFetch({});

    expect(await fetchSeriesTotal(manga)).toMatchObject({ total: null, ongoing: false, source: "unknown" });
    expect(await fetchSeriesTotal(bd)).toMatchObject({ total: null, source: "unknown" });
  });

  it("treats network errors as not found and never throws", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));

    const total = await fetchSeriesTotal(manga);

    expect(total).toMatchObject({ total: null, source: "unknown" });
    expect(typeof total.fetchedAt).toBe("number");
    expect(info).toHaveBeenCalled();
  });
});

describe("cache", () => {
  it("stores and removes a manual total, ignoring values that are not positive integers", () => {
    expect(readCachedTotal("series:x")).toBeUndefined();

    setManualTotal("series:x", 14);
    expect(readCachedTotal("series:x")).toMatchObject({ total: 14, ongoing: false, source: "manual" });

    setManualTotal("series:x", 0);
    setManualTotal("series:x", 2.5);
    expect(readCachedTotal("series:x")?.total).toBe(14);

    setManualTotal("series:x", null);
    expect(readCachedTotal("series:x")).toBeUndefined();
  });

  it("survives a corrupted cache", () => {
    window.localStorage.setItem(CACHE_KEY, "{not json");
    expect(readCachedTotal("series:x")).toBeUndefined();
    expect(() => setManualTotal("series:x", 3)).not.toThrow();
    expect(readCachedTotal("series:x")?.total).toBe(3);
  });

  it("applies the staleness rules", () => {
    const now = Date.now();
    const at = (ageDays: number, values: Partial<SeriesTotal>): SeriesTotal => ({
      total: 10,
      ongoing: false,
      source: "anilist",
      fetchedAt: now - ageDays * DAY,
      ...values,
    });

    expect(isStale(at(29, {}), now)).toBe(false); // finished: 30 days
    expect(isStale(at(31, {}), now)).toBe(true);
    expect(isStale(at(8, { ongoing: true }), now)).toBe(true); // ongoing: 7 days
    expect(isStale(at(6, { ongoing: true }), now)).toBe(false);
    expect(isStale(at(8, { total: null, source: "unknown" }), now)).toBe(true);
    expect(isStale(at(400, { source: "manual" }), now)).toBe(false); // manual never stale
  });
});

describe("useSeriesTotals", () => {
  it("shows a manual total at once and never looks it up", async () => {
    const fetchMock = routedFetch({ anilist: () => json({ data: { Media: { volumes: 99, status: "FINISHED" } } }) });
    setManualTotal(manga.id, 12);
    const later = Date.now() + 400 * DAY;
    vi.spyOn(Date, "now").mockReturnValue(later);

    const { result } = renderHook(() => useSeriesTotals([manga]));

    expect(result.current.totals[manga.id]).toMatchObject({ total: 12, source: "manual" });
    await new Promise((resolve) => window.setTimeout(resolve, 10));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.totals[manga.id]?.total).toBe(12);
  });

  it("uses a fresh cached total without fetching", async () => {
    const fetchMock = routedFetch({});
    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ [manga.id]: { total: 7, ongoing: false, source: "anilist", fetchedAt: Date.now() } })
    );

    const { result } = renderHook(() => useSeriesTotals([manga]));

    expect(result.current.totals[manga.id]?.total).toBe(7);
    await new Promise((resolve) => window.setTimeout(resolve, 10));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refreshes a stale total, updates state and the cache", async () => {
    routedFetch({ anilist: () => json({ data: { Media: { volumes: 5, status: "FINISHED" } } }) });
    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ [manga.id]: { total: 3, ongoing: false, source: "anilist", fetchedAt: Date.now() - 40 * DAY } })
    );

    const { result } = renderHook(() => useSeriesTotals([manga]));

    await waitFor(() => expect(result.current.totals[manga.id]?.total).toBe(5));
    expect(readCachedTotal(manga.id)).toMatchObject({ total: 5, source: "anilist" });
  });

  it("does not fetch again when the caller passes a new array with the same series", async () => {
    const fetchMock = routedFetch({ anilist: () => json({ data: { Media: { volumes: 5, status: "FINISHED" } } }) });

    const { result, rerender } = renderHook(({ list }) => useSeriesTotals(list), {
      initialProps: { list: [manga] },
    });
    await waitFor(() => expect(result.current.totals[manga.id]?.total).toBe(5));

    rerender({ list: [{ ...manga }] });
    rerender({ list: [{ ...manga }] });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("setManualTotal updates the state immediately and wins over the lookup", async () => {
    routedFetch({});
    const { result } = renderHook(() => useSeriesTotals([book]));

    act(() => result.current.setManualTotal(book.id, 9));

    expect(result.current.totals[book.id]).toMatchObject({ total: 9, source: "manual" });
    expect(readCachedTotal(book.id)).toMatchObject({ total: 9, source: "manual" });
  });
});

describe("the sources switched off or added in the settings", () => {
  afterEach(() => setSourceRows([]));

  const off = (id: string): SourceRow => ({ id, name: id, enabled: false, definition: null, daily_limit: null, cache_days: 7, has_key: false });
  /** An added source that counts the volumes of a series: its address is `base`, the name of the series is the query. */
  const added = (id: string, base: string): SourceRow => ({
    id,
    name: id === "mine" ? "Mine" : "Broken",
    enabled: true,
    definition: {
      transport: "browser",
      format: "json",
      headers: {},
      // A series answer is kept when its title is the series asked for: the title is read too.
      operations: { series: { method: "GET", url: `${base}?q={query}`, items: "", fields: { title: "title", volumes: "count" } } },
    },
    daily_limit: null,
    cache_days: 7,
    has_key: false,
  });
  /** Answers the counts of the queries it knows, on the address of the source `base`. */
  const countsAt = (base: string, counts: Record<string, number>) => (url: string) => {
    if (!url.startsWith(base)) return undefined;
    const query = new URL(url).searchParams.get("q") ?? "";
    return json({ title: query, count: counts[query] ?? null });
  };

  it("does not ask AniList nor Wikidata when they are switched off", async () => {
    setSourceRows([off("anilist"), off("wikidata")]);
    const fn = routedFetch({ anilist: () => json({ data: { Media: { volumes: 12, status: "FINISHED" } } }) });

    const total = await fetchSeriesTotal(manga);

    expect(fn).not.toHaveBeenCalled();
    expect(vi.mocked(anilistSlot)).not.toHaveBeenCalled();
    expect(total).toMatchObject({ total: null, ongoing: false, source: "unknown" });
  });

  it("an added source gives the total when the built-in ones have none", async () => {
    setSourceRows([added("mine", "https://series.test/count")]);
    routedFetch({ added: countsAt("https://series.test/", { "Blake et Mortimer": 12 }) });

    const total = await fetchSeriesTotal(bd);

    expect(total).toMatchObject({ total: 12, ongoing: false, source: "mine" });
  });

  it("asks the original title when the name gives nothing, and keeps the ongoing flag of AniList", async () => {
    setSourceRows([added("mine", "https://series.test/count")]);
    const fn = routedFetch({
      anilist: () => json({ data: { Media: { volumes: null, status: "RELEASING" } } }),
      added: countsAt("https://series.test/", { "Berserk Deluxe Edition": 40 }),
    });
    const withOriginal: SeriesQuery = { ...manga, originalTitle: "Berserk Deluxe Edition" };

    const total = await fetchSeriesTotal(withOriginal);

    expect(total).toMatchObject({ total: 40, ongoing: true, source: "mine" });
    const asked = urlsOf(fn)
      .filter((url) => url.startsWith("https://series.test/"))
      .map((url) => new URL(url).searchParams.get("q"));
    expect(asked).toEqual(["Berserk", "Berserk Deluxe Edition"]);
  });

  it("a failing added source is logged and skipped, and the next one answers", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    setSourceRows([added("broken", "https://broken.test/count"), added("mine", "https://series.test/count")]);
    routedFetch({
      added: (url) => (url.startsWith("https://broken.test/") ? new Response("", { status: 500 }) : countsAt("https://series.test/", { "Blake et Mortimer": 9 })(url)),
    });

    const total = await fetchSeriesTotal(bd);

    expect(total).toMatchObject({ total: 9, source: "mine" });
    expect(console.info).toHaveBeenCalledWith("Broken series lookup failed", expect.anything());
  });
});
