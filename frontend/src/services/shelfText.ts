import { editSimilarity } from "./shelfAnalysis";
import type { DetectedSpine } from "./shelfMatchTypes";

/** Words of the spines and of the catalogue records: how they are cut, compared and counted. */

export const STOPWORDS = new Set(["the", "a", "an", "of", "and", "le", "la", "les", "l", "un", "une", "de", "du", "des", "d", "et", "vol", "volume", "tome", "t"]);
export const ENGLISH_WORDS = new Set(["the", "of", "and"]);
/** Left out of the queries (few records index them) but used to pick the edition. */
export const PUBLISHERS = new Set([
  "dupuis", "dargaud", "glenat", "casterman", "delcourt", "lombard", "gallimard", "folio", "futuropolis", "flammarion", "hachette",
  "pocket", "grasset", "seuil", "points", "actes", "babel", "kana", "pika", "kurokawa", "tonkam", "panini", "bamboo", "vintage", "penguin",
  "reperages", "vizbig",
]);

export const tokensOf = (value: string | undefined): string[] =>
  (value ?? "")
    // "FillesNues" is two words: a run of 3+ lowercase letters before a capital starts the next one.
    .replace(/([a-zà-ÿ]{3,})(?=[A-ZÀ-Ý])/g, "$1 ")
    .replace(/œ/gi, "oe")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

export const isVolumeNumber = (token: string) => /^\d{1,3}$/.test(token);

/** A word that can name a series or an author: long enough, and neither a publisher nor a stopword. */
export const isSeriesWord = (word: string) => /^[a-z]{5,}$/.test(word) && !PUBLISHERS.has(word) && !STOPWORDS.has(word);

/** The words that identify a book; the stopwords only when there is nothing else. */
export function keywords(value: string | undefined): string[] {
  const all = tokensOf(value);
  const useful = all.filter((token) => !STOPWORDS.has(token));
  return useful.length > 0 ? useful : all;
}

/**
 * Strict: the same word, or one misspelt letter in 4+ letters. Loose (ranking only, never the sure check): also a
 * word cut short ("JER" for "Jeremiah"), a word inside a glued one ("bablet" in "mathieubablet"), a rougher misspelling.
 */
export const sameWord = (a: string, b: string, loose = false): boolean => {
  if (a === b) return true;
  if (/\d/.test(a + b)) return false;
  const shorter = Math.min(a.length, b.length);
  if (!loose) return shorter >= 4 && editSimilarity(a, b) >= 0.75;
  if (shorter >= 3 && Math.abs(a.length - b.length) <= 5 && (a.startsWith(b) || b.startsWith(a) || a.endsWith(b) || b.endsWith(a))) return true;
  if (shorter >= 4 && (a.includes(b) || b.includes(a))) return true;
  return shorter >= 3 && editSimilarity(a, b) >= (shorter >= 4 ? 0.65 : 0.7);
};

/** Share of `words` found in `pool`, long words counting more. */
export function coverage(words: string[], pool: string[], loose = false): number {
  const total = words.reduce((sum, word) => sum + word.length, 0);
  if (total === 0) return 0;
  // Glued in the text: "Hoka Hey" is read "hokahey", so the words together can match one word of the pool.
  if (loose && words.length > 1 && pool.some((other) => sameWord(words.join(""), other))) return 1;
  return words.reduce((sum, word) => (pool.some((other) => sameWord(word, other, loose)) ? sum + word.length : sum), 0) / total;
}

/** Label shown for a detected spine: "Title 12", or "Series 12 · Title" when the series differs from the title. */
export const spineLabel = (spine: DetectedSpine) => {
  // A volume 0 is a volume: only a missing number is left out.
  const number = spine.volume !== undefined ? ` ${spine.volume}` : "";
  const named = Boolean(spine.series) && tokensOf(spine.series).join(" ") !== tokensOf(spine.title).join(" ");
  return named ? `${spine.series}${number} · ${spine.title}` : `${spine.title}${number}`;
};

/** At least two real words: worth showing to the user even when no catalogue knows the book. */
export const looksLikeTitle = (text: string) => tokensOf(text).filter((t) => /^[a-z]{4,}$/.test(t) && /[aeiouy]/.test(t)).length >= 2;

/** The numbers of 1 to 3 digits on the spine: any of them can be the volume. */
export const volumesRead = (spine: DetectedSpine): number[] => {
  const part = partRead(spine);
  if (part !== undefined) return [part];
  return spine.volume !== undefined ? [spine.volume] : tokensOf(spine.title).filter(isVolumeNumber).map(Number);
};

/** "2/2" on a spine: the second part of two. The only number that is never misread for something else. */
export const partRead = (spine: DetectedSpine): number | undefined => {
  const match = /(?:^|\D)([1-9])\s?\/\s?([2-9])(?!\d)/.exec(spine.title);
  return match && Number(match[1]) <= Number(match[2]) ? Number(match[1]) : undefined;
};

/** No series on a shelf goes this far: the number is part of the title ("Vol 714 pour Sydney") or of a collection. */
const MAX_VOLUME = 200;
/** The spine with a number too big to be a volume put back in its text. */
export const withPlausibleVolume = (spine: DetectedSpine): DetectedSpine =>
  spine.volume === undefined || spine.volume < MAX_VOLUME
    ? spine
    : { ...spine, title: tokensOf(spine.title).includes(String(spine.volume)) ? spine.title : `${spine.title} ${spine.volume}`, volume: undefined };

/** The words read on the spine, series included. */
export const readText = (spine: DetectedSpine) => [spine.title, spine.series, spine.author, spine.hint].filter(Boolean).join(" ");
export const readWords = (spine: DetectedSpine) => tokensOf(readText(spine)).filter((t) => !STOPWORDS.has(t) && !isVolumeNumber(t));
