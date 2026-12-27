import { normalizeIsbn } from "../isbn";
import type { CatalogueRecord } from "../shelfMatchTypes";
import { CatalogueError, get, isFrenchIsbn } from "../shelfCatalogue";
import { coverage, keywords, tokensOf } from "../shelfText";
import { withParams } from "./shared";
import type { TextSource } from "./types";

/**
 * Inventaire (CC0, no key): works found by text, then their editions with an ISBN. Each search makes at most 5 requests:
 * the search (twice at most), one reverse-claims per work, and two by-uris calls (the works and editions, then the names).
 */

const API = "https://inventaire.io/api";
/** Inventaire scores each work by how well it matches: real works score 50 000 and more, the noise under 2 000 (checked on real answers). */
export const MIN_SCORE = 2000;
/** Share of the words of the text that the label and description of a work must hold ("Atomka" holds one of two words, "Thilliez" is not in it). */
export const MIN_COVERAGE = 0.5;
/** Works whose editions are read, best first. Each costs one reverse-claims request. */
const MAX_WORKS = 2;
/** Works read after a retry with fewer words: the request budget is then used up. */
const MAX_WORKS_RETRY = 1;
/** Editions read per work, to keep the by-uris request short. */
const MAX_EDITIONS = 40;
const RESULTS = 5;
const FRENCH_LANGUAGE = "wd:Q150";

interface SearchHit {
  uri: string;
  label: string;
  description?: string;
  _score?: number;
}

interface Entity {
  uri?: string;
  type?: string;
  labels?: Record<string, string>;
  claims?: Record<string, unknown[]>;
}

/** Entities by uri, redirections followed. */
type Known = Map<string, Entity>;

const claim = (entity: Entity | undefined, property: string): string[] => (entity?.claims?.[property] ?? []).map(String);
const firstClaim = (entity: Entity | undefined, property: string): string | undefined => claim(entity, property)[0];

/** The name of an entity: French, else English, else any label. */
const nameOf = (known: Known, uri: string | undefined): string | undefined => {
  if (!uri) return undefined;
  const labels = known.get(uri)?.labels;
  return labels?.fr ?? labels?.en ?? Object.values(labels ?? {})[0] ?? undefined;
};

const yearOf = (date: string | undefined) => Number(date?.match(/\b(1[5-9]\d\d|20\d\d)\b/)?.[0]) || undefined;
const numberOf = (value: string | undefined) => (value !== undefined && /^\d{1,3}$/.test(value.trim()) ? Number(value) : undefined);

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await get(url, signal);
  try {
    return (await response.json()) as T;
  } catch {
    throw new CatalogueError("Inventaire answered something else than JSON", response.status);
  }
}

/** The works of a text: the ones with a good score and most of the words in their label or description. */
async function searchWorks(query: string, words: string[], signal?: AbortSignal): Promise<SearchHit[]> {
  const url = withParams(`${API}/search`, { types: "work", search: query, lang: "fr", limit: String(RESULTS) });
  const { results = [] } = await getJson<{ results?: SearchHit[] }>(url, signal);
  return results.filter(
    (hit) => (hit._score ?? 0) >= MIN_SCORE && coverage(words, tokensOf(`${hit.label} ${hit.description ?? ""}`)) >= MIN_COVERAGE
  );
}

/** Entities of one by-uris answer, added to `known`; the redirected uris point to their target. */
async function fetchEntities(known: Known, uris: string[], signal?: AbortSignal): Promise<void> {
  if (uris.length === 0) return;
  const url = withParams(`${API}/entities/by-uris`, { uris: uris.join("|") });
  const answer = await getJson<{ entities?: Record<string, Entity>; redirects?: Record<string, string> }>(url, signal);
  for (const [uri, entity] of Object.entries(answer.entities ?? {})) known.set(uri, entity);
  for (const [from, to] of Object.entries(answer.redirects ?? {})) {
    const target = known.get(to);
    if (target) known.set(from, target);
  }
}

/** A work and one of its editions, with the ISBN that is kept for it. */
interface Pending {
  hit: SearchHit;
  work: Entity;
  edition: Entity;
  isbn: string;
}

/** Builds the record of an edition: the title, series and volume come from the work, the rest from the edition. */
function recordOf(known: Known, { hit, work, edition, isbn }: Pending): CatalogueRecord {
  const authors = claim(work, "wdt:P50")
    .map((uri) => nameOf(known, uri))
    .filter((name): name is string => Boolean(name));
  const editionTitle = firstClaim(edition, "wdt:P1476");
  const collected = claim(edition, "wdt:P629").length > 1;
  const series = nameOf(known, firstClaim(work, "wdt:P179"));
  const publisher = nameOf(known, firstClaim(edition, "wdt:P123"));
  const year = yearOf(firstClaim(edition, "wdt:P577") ?? firstClaim(work, "wdt:P577"));
  const french = claim(edition, "wdt:P407").includes(FRENCH_LANGUAGE) || isFrenchIsbn(isbn);

  // An intégrale or a box set names several works: never one volume of the series.
  if (collected) {
    return {
      isbn,
      title: editionTitle ?? hit.label,
      collected: true,
      author: authors.join(", ") || undefined,
      authors: authors.length > 0 ? authors : undefined,
      publisher,
      year,
      french,
      needsCheck: true,
    };
  }
  // A volume of a series: its own title is the title of the work ("Âme Rouge" for Blacksad 3), not the edition's.
  const volume = series ? numberOf(firstClaim(work, "wdt:P1545")) : undefined;
  const title = series ? hit.label : editionTitle ?? hit.label;
  return {
    isbn,
    title,
    series,
    volume,
    author: authors.join(", ") || undefined,
    authors: authors.length > 0 ? authors : undefined,
    publisher,
    year,
    french,
    extra: editionTitle && editionTitle !== title ? editionTitle : undefined,
    needsCheck: authors.length === 0 ? true : undefined,
  };
}

async function search(text: string, signal?: AbortSignal): Promise<CatalogueRecord[]> {
  const words = keywords(text);
  if (words.length === 0) return [];
  const query = words.join(" ");

  let hits = await searchWorks(query, words, signal);
  let maxWorks = MAX_WORKS;
  // Nothing good: one retry with the first half of the words (the author is usually last on a spine).
  if (hits.length === 0 && words.length >= 3) {
    const shorter = words.slice(0, Math.ceil(words.length / 2));
    hits = await searchWorks(shorter.join(" "), shorter, signal);
    maxWorks = MAX_WORKS_RETRY;
  }
  hits = hits.slice(0, maxWorks);
  if (hits.length === 0) return [];

  const editionLists = await Promise.all(
    hits.map((hit) =>
      getJson<{ uris?: string[] }>(withParams(`${API}/entities/reverse-claims`, { property: "wdt:P629", value: hit.uri }), signal).then(
        (answer) => (answer.uris ?? []).slice(0, MAX_EDITIONS)
      )
    )
  );

  const known: Known = new Map();
  await fetchEntities(known, [...new Set([...hits.map((hit) => hit.uri), ...editionLists.flat()])], signal);

  const pending: Pending[] = [];
  hits.forEach((hit, index) => {
    const work = known.get(hit.uri);
    if (!work) return;
    for (const uri of editionLists[index]) {
      const edition = known.get(uri);
      const isbns = claim(edition, "wdt:P212")
        .map((value) => normalizeIsbn(value.split(/[(:;]/)[0]))
        .filter((value): value is string => Boolean(value));
      const isbn = isbns.find(isFrenchIsbn) ?? isbns[0];
      if (edition && isbn) pending.push({ hit, work, edition, isbn });
    }
  });
  if (pending.length === 0) return [];

  // Names of the authors, series and publishers: one last request, only for what the records need.
  const names = new Set<string>();
  for (const { work, edition } of pending) {
    claim(work, "wdt:P50").forEach((uri) => names.add(uri));
    claim(edition, "wdt:P123").forEach((uri) => names.add(uri));
    claim(work, "wdt:P179").forEach((uri) => names.add(uri));
  }
  await fetchEntities(known, [...names].filter((uri) => !known.has(uri)), signal);

  const records = new Map<string, CatalogueRecord>();
  for (const item of pending) {
    if (!records.has(item.isbn)) records.set(item.isbn, recordOf(known, item));
  }
  return [...records.values()];
}

export const inventaire: TextSource = {
  name: "Inventaire",
  search,
};
