import { editSimilarity } from "../shelfAnalysis";
import { CatalogueError, get } from "../shelfCatalogue";
import { tokensOf } from "../shelfText";
import { isEnabled } from "./registry";
import { personName, withParams } from "./shared";

/**
 * IdRef, the authority file of French and Swiss authors (Solr): finds the real name of an author from a name that is
 * misspelt or misread on a spine ("frank thilliez", "THILIEZ" -> "Franck Thilliez").
 */

const SOLR = "https://www.idref.fr/Sru/Solr";
/**
 * A misspelt surname matches thousands of names (persname_t:thiliez~ finds 6 191) and the right one can be far down the
 * list (44th for "Thilliez, Franck"): 100 rows, then the names are ranked here.
 */
const ROWS = 100;
/** Names closer than this (see nameSimilarity) are not proposed: "anna stuart" is not "Stuart, V. G.". */
export const MIN_NAME_SIMILARITY = 0.75;
const MAX_NAMES = 5;
/** Words shorter than this are matched exactly: a fuzzy match on "de" or "van" finds anything. */
const FUZZY_FROM = 4;

/**
 * The Solr query on the words of a name, each word fuzzy when it is long enough: "persname_t:(frank~ AND thilliez~)".
 * The fuzzy form with a distance ("thiliez~1") gets an empty answer from IdRef, the bare "~" is the one that works.
 */
export function idrefQuery(name: string): string {
  const words = tokensOf(name).filter((word) => word.length >= 2);
  if (words.length === 0) return "";
  return `persname_t:(${words.map((word) => (word.length >= FUZZY_FROM ? `${word}~` : word)).join(" AND ")})`;
}

/**
 * How close a typed name is to a known one, from 0 to 1. Each word typed is matched to the closest word of the known
 * name (so "frank" finds "franck" and a surname alone finds the full name), weighted by its length. A word with no
 * close match gives 0: "cuong" is not "trong", so "Valérie Pham-Trong" is not the name typed.
 */
export function nameSimilarity(typed: string, known: string): number {
  const typedWords = tokensOf(typed).filter((word) => word.length >= 2);
  const knownWords = tokensOf(known);
  const total = typedWords.reduce((sum, word) => sum + word.length, 0);
  if (total === 0) return 0;
  const closest = typedWords.map((word) => Math.max(0, ...knownWords.map((other) => editSimilarity(word, other))));
  if (closest.some((similarity) => similarity < MIN_NAME_SIMILARITY)) return 0;
  return typedWords.reduce((sum, word, index) => sum + word.length * closest[index], 0) / total;
}

/** The names of the authors close to `name`, best first, at most 5. Empty when none is close. */
export async function findAuthors(name: string, signal?: AbortSignal, timeoutMs?: number): Promise<string[]> {
  // Switched off in the settings: nothing is asked.
  if (!isEnabled("idref")) return [];
  const q = idrefQuery(name);
  if (q === "") return [];
  const url = withParams(SOLR, { q, wt: "json", rows: String(ROWS), fl: "affcourt_z,ppn_z" });
  const response = await get(url, signal, timeoutMs);
  let answer: { response?: { docs?: Array<{ affcourt_z?: string | string[] }> } };
  try {
    answer = await response.json();
  } catch {
    throw new CatalogueError("IdRef answered something else than JSON", response.status);
  }

  const scored = (answer.response?.docs ?? []).flatMap((doc) => {
    const label = Array.isArray(doc.affcourt_z) ? doc.affcourt_z[0] : doc.affcourt_z;
    // "Thilliez, Franck (1973-....)" is the short form of the name, dates left out.
    const candidate = label ? personName(label) : "";
    return candidate ? [{ name: candidate, score: nameSimilarity(name, candidate) }] : [];
  });
  const close = scored
    .filter((item) => item.score >= MIN_NAME_SIMILARITY)
    .sort((a, b) => b.score - a.score);
  return [...new Set(close.map((item) => item.name))].slice(0, MAX_NAMES);
}
