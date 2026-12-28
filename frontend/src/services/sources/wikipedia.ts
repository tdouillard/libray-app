import { editSimilarity } from "../shelfAnalysis";
import { get } from "../shelfCatalogue";
import { tokensOf } from "../shelfText";
import { isEnabled } from "./registry";
import { withParams } from "./shared";

/**
 * French Wikipedia, only for the spelling of a title typed with a mistake ("la hordre du contrevant"): its search has a
 * "did you mean", and its list of articles tolerates wrong letters. No book is read from it, only words to search again.
 */

const API = "https://fr.wikipedia.org/w/api.php";
/** The spelling is a help: the search does not wait longer for it. */
const TIMEOUT_MS = 5000;
/** A text less alike than this (0 to 1) is something else, not the same title spelt well. */
const MIN_ALIKE = 0.75;
const MAX_SPELLINGS = 2;

const plain = (text: string) => tokensOf(text).join(" ");

/** The spellings close to the text, best first, at most 2. Empty when the text is already spelt so, or nothing is close. */
export async function findSpellings(text: string, signal?: AbortSignal): Promise<string[]> {
  // Switched off in the settings: nothing is asked.
  if (!isEnabled("wikipedia")) return [];
  const typed = plain(text);
  if (typed.length < 5) return [];
  const ask = async (params: Record<string, string>): Promise<unknown> => {
    // `origin=*` is the anonymous access from another site.
    const response = await get(withParams(API, { ...params, format: "json", origin: "*" }), signal, TIMEOUT_MS);
    return response.json();
  };
  const suggestion = ask({ action: "query", list: "search", srsearch: text, srinfo: "suggestion", srprop: "", srlimit: "1" }).then((body) => {
    const found = (body as { query?: { searchinfo?: { suggestion?: string } } }).query?.searchinfo?.suggestion;
    return found ? [found] : [];
  });
  const articles = ask({ action: "opensearch", search: text, profile: "fuzzy", limit: "4" }).then((body) => {
    const titles = Array.isArray(body) && Array.isArray(body[1]) ? (body[1] as string[]) : [];
    // "Chanson douce (film)" is the title with what kind of article it is.
    return titles.map((title) => title.replace(/\s*\([^)]*\)\s*$/, ""));
  });

  // One of the two may fail: the other one is enough.
  const answers = await Promise.allSettled([articles, suggestion]);
  const scored = answers
    .flatMap((answer) => (answer.status === "fulfilled" ? answer.value : []))
    .map((title) => ({ title, alike: editSimilarity(typed, plain(title)) }))
    .filter(({ title, alike }) => alike >= MIN_ALIKE && plain(title) !== typed)
    .sort((a, b) => b.alike - a.alike);
  const seen = new Set<string>();
  return scored
    .filter(({ title }) => !seen.has(plain(title)) && seen.add(plain(title)))
    .map(({ title }) => title)
    .slice(0, MAX_SPELLINGS);
}
