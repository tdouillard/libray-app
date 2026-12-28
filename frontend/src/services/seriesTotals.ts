import type { SeriesQuery, SeriesTotal } from "../collections/types";
import { anilistSlot } from "./bookLookup";
import { askSource, toSeriesTotal } from "./sources/custom";
import { builtinName, customSources, isEnabled, sourcesReady } from "./sources/registry";

/**
 * Published volume count of a series, looked up online:
 *  - Manga : AniList `volumes` / `status` (through the shared AniList queue), then Wikidata
 *  - BD / Book : Wikidata P2635 "number of parts of this work" (French labels first for BD)
 *  - then the sources the administrators added, by the name and then the original title of the series
 * Anything unanswered is "unknown". The user can always type a total (manual wins).
 */

const CACHE_KEY = "libray.seriesTotals";
const DAY_MS = 24 * 60 * 60 * 1000;
const FRESH_MS = 30 * DAY_MS;
const SHORT_FRESH_MS = 7 * DAY_MS;
/** After a refusal or a failure. */
const RETRY_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 10000;
const RETRY_AFTER_DEFAULT_MS = 60000;

const ANILIST_URL = "https://graphql.anilist.co";
const WIKIDATA_API = "https://www.wikidata.org/w/api.php";

/* ------------------------------------------------------------------ HTTP */

interface HttpResult {
  ok: boolean;
  status: number;
  retryAfterMs: number;
  body: unknown;
}

/** One request with its own timeout. The body is read inside the timeout window. */
async function request(url: string, init: RequestInit = {}): Promise<HttpResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const retryAfter = Number(response.headers.get("Retry-After"));
    const body = response.ok ? ((await response.json()) as unknown) : undefined;
    return {
      ok: response.ok,
      status: response.status,
      retryAfterMs: retryAfter > 0 ? retryAfter * 1000 : RETRY_AFTER_DEFAULT_MS,
      body,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

/** Runs one source. A failing source is logged, reported and treated as "no answer", never thrown. */
async function safely<T>(name: string, run: () => Promise<T | null>, onFailure: () => void): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    console.info(`${name} series lookup failed`, error);
    onFailure();
    return null;
  }
}

/* ------------------------------------------------------------------ AniList (manga) */

interface SourceAnswer {
  /** Null when AniList has the series but no volume count yet. */
  total: number | null;
  ongoing: boolean;
}

async function anilistSeries(search: string): Promise<SourceAnswer | null> {
  const payload = {
    query: "query($search:String){Media(search:$search,type:MANGA){volumes status}}",
    variables: { search },
  };
  const send = async () => {
    await anilistSlot();
    return request(ANILIST_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
  };

  let response = await send();
  if (response.status === 429) {
    // Rate limited: wait what AniList asked for, then one retry only.
    await new Promise((resolve) => window.setTimeout(resolve, response.retryAfterMs));
    response = await send();
  }
  if (response.status === 404) return null; // AniList answers 404 when nothing matches
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const media = (response.body as { data?: { Media?: { volumes?: number | null; status?: string | null } | null } })
    ?.data?.Media;
  if (!media) return null;

  const volumes = media.volumes;
  const ongoing = media.status !== "FINISHED";
  if (typeof volumes === "number" && volumes > 0) {
    return { total: volumes, ongoing };
  }
  return { total: null, ongoing };
}

/* ------------------------------------------------------------------ Wikidata (BD, books, fallback) */

const P_NUMBER_OF_PARTS = "P2635";
const P_END_TIME = "P582";

interface WikidataEntity {
  claims?: Record<string, Array<{ rank?: string; mainsnak?: { datavalue?: { value?: { amount?: string } } } }>>;
}

async function wikidataSearch(name: string, language: string): Promise<string[]> {
  const url =
    `${WIKIDATA_API}?action=wbsearchentities&search=${encodeURIComponent(name)}` +
    `&language=${language}&uselang=${language}&type=item&limit=5&format=json&origin=*`;
  const response = await request(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const hits = (response.body as { search?: Array<{ id?: string }> })?.search ?? [];
  return hits.map((hit) => hit.id ?? "").filter((id) => /^Q\d+$/.test(id));
}

/** First candidate, in search order, that states a number of parts. */
async function wikidataParts(ids: string[]): Promise<SourceAnswer | null> {
  const url =
    `${WIKIDATA_API}?action=wbgetentities&ids=${ids.join("|")}&props=claims|labels&format=json&origin=*`;
  const response = await request(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const entities = (response.body as { entities?: Record<string, WikidataEntity> })?.entities ?? {};

  for (const id of ids) {
    const claims = entities[id]?.claims;
    const statements = (claims?.[P_NUMBER_OF_PARTS] ?? []).filter((statement) => statement.rank !== "deprecated");
    const amount = statements[0]?.mainsnak?.datavalue?.value?.amount;
    const total = amount === undefined ? NaN : Number(amount.replace(/^\+/, ""));
    if (Number.isFinite(total) && total > 0) {
      // No end time means the work may still be running: the total is then a lower bound.
      return { total, ongoing: !claims?.[P_END_TIME]?.length };
    }
  }
  return null;
}

async function wikidataSeries(name: string, kind: SeriesQuery["kind"]): Promise<SourceAnswer | null> {
  const languages = kind === "BD" ? ["fr", "en"] : ["en", "fr"];
  for (const language of languages) {
    const ids = await wikidataSearch(name, language);
    if (ids.length === 0) continue;
    const answer = await wikidataParts(ids);
    if (answer) return answer;
  }
  return null;
}

/* ------------------------------------------------------------------ public API */

/** Looks the published volume count up from the online catalogues. Never throws: unknown -> total null. */
export async function fetchSeriesTotal(query: SeriesQuery): Promise<SeriesTotal> {
  await sourcesReady();
  let ongoing = false;
  let failed = false;
  const onFailure = () => {
    failed = true;
  };

  if (query.kind === "Manga" && isEnabled("anilist")) {
    const search = (query.originalTitle || query.name).trim();
    const anilist = search ? await safely(builtinName("anilist"), () => anilistSeries(search), onFailure) : null;
    if (anilist?.total != null) {
      return { total: anilist.total, ongoing: anilist.ongoing, source: "anilist", fetchedAt: Date.now() };
    }
    // Known to AniList but without a volume count yet: keep looking, but remember it is running.
    ongoing = anilist?.ongoing ?? false;
  }

  const name = query.name.trim();
  const wikidata = name && isEnabled("wikidata") ? await safely(builtinName("wikidata"), () => wikidataSeries(name, query.kind), onFailure) : null;
  if (wikidata?.total != null) {
    return {
      total: wikidata.total,
      ongoing: wikidata.ongoing || ongoing,
      source: "wikidata",
      fetchedAt: Date.now(),
    };
  }

  // The sources the administrators added, one after the other: the name of the series, then its original title.
  const queries = [...new Set([name, query.originalTitle?.trim() ?? ""].filter(Boolean))];
  for (const source of customSources("series")) {
    for (const text of queries) {
      const total = await safely(source.name, async () => toSeriesTotal(await askSource(source, "series", text)), onFailure);
      if (total != null) return { total, ongoing, source: source.id, fetchedAt: Date.now() };
    }
  }

  return { total: null, ongoing, source: "unknown", ...(failed ? { failed } : {}), fetchedAt: Date.now() };
}

type CacheMap = Record<string, SeriesTotal>;

function readAll(): CacheMap {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as CacheMap) : {};
  } catch {
    return {};
  }
}

function writeAll(map: CacheMap): void {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(map));
  } catch {
    // Storage full or disabled: the totals are simply looked up again next time.
  }
}

/** Cached total for a series id, if any (manual overrides included). */
export function readCachedTotal(id: string): SeriesTotal | undefined {
  return readAll()[id];
}

/** Stores a looked-up total for a series id (used by the hook). */
export function writeCachedTotal(id: string, total: SeriesTotal): void {
  const map = readAll();
  map[id] = total;
  writeAll(map);
}

/** Whether a cached total should be looked up again. */
export function isStale(total: SeriesTotal, now: number): boolean {
  if (total.source === "manual") return false;
  const age = now - total.fetchedAt;
  if (total.failed) return age > RETRY_MS;
  if (total.ongoing || total.total === null) return age > SHORT_FRESH_MS;
  return age > FRESH_MS;
}

/** Stores a total typed by the user (null removes the override). */
export function setManualTotal(id: string, total: number | null): void {
  const map = readAll();
  if (total === null) {
    delete map[id];
  } else if (Number.isInteger(total) && total > 0) {
    map[id] = { total, ongoing: false, source: "manual", fetchedAt: Date.now() };
  } else {
    return;
  }
  writeAll(map);
}
