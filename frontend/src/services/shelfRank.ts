import type { Candidate, CatalogueRecord, DetectedSpine, ShelfMatch } from "./shelfMatchTypes";
import { ENGLISH_WORDS, PUBLISHERS, STOPWORDS, coverage, keywords, readText, readWords, sameWord, spineLabel, tokensOf, volumesRead } from "./shelfText";

/** Which catalogue record is the book on the spine. Pure logic: no request is made here. */

export const MAX_CANDIDATES = 5;
export const MIN_SCORE = 0.55;
export const SURE_SCORE = 0.8;
/** Good candidates, but the user has to pick: other catalogues would only add noise to the choice. */
export const isGoodChoice = (match: ShelfMatch) => (match.candidates[0]?.score ?? 0) >= SURE_SCORE;
/** Lead over the second candidate: two editions of the same book are otherwise a coin toss. */
export const SURE_MARGIN = 0.08;
/** "orow cuore" is not the book "Cuore": too much of the text is left over. */
export const MIN_EXPLAINED = 0.6;
/** Ranking only: two authors read and no word of the title. Below SURE_SCORE, so never sure. */
export const AUTHORS_ONLY = 0.6;

/** The volume has a title of its own ("Strike"), not just the name of its series. */
export const hasOwnTitle = (record: CatalogueRecord) =>
  record.series !== undefined && keywords(record.series).join(" ") !== keywords(record.title).join(" ");

export const everythingIn = (record: CatalogueRecord) => {
  const words = tokensOf([record.title, record.series, record.author, record.authors?.join(" "), record.publisher, record.extra].join(" "));
  // The words glued together too: the spine may read "hokahey" for "Hoka Hey".
  return [...words, ...words.slice(1).map((word, i) => words[i] + word)];
};
/** Share of the text of the spine that the record accounts for. */
export const explained = (spine: DetectedSpine, record: CatalogueRecord, loose = false) => coverage(readWords(spine), everythingIn(record), loose);

/** Every author of the record is read by the surname (the last word of the name): "Vallee" and "Eacersall". */
export function authorsRead(record: CatalogueRecord, read: string[], loose: boolean): boolean {
  const names = (record.authors ?? (record.author ? [record.author] : [])).map((name) => keywords(name)).filter((words) => words.length > 0);
  return names.length >= 2 && names.every((words) => coverage([words[words.length - 1]], read, loose) === 1);
}

/** How well the name of the record is read (its title, or its series when the volume has its own title), from 0 to 1. */
export function nameFit(spine: DetectedSpine, record: CatalogueRecord, loose: boolean): number {
  const read = tokensOf(readText(spine));
  const volumes = volumesRead(spine);
  const volumeMatches = record.volume !== undefined && volumes.includes(record.volume);
  /** The name of a series says little without the right number, and nothing with a wrong one. */
  const withoutVolume = volumes.length > 0 ? 0.4 : 0.8;

  const titleFit = coverage(keywords(record.title), read, loose);
  let name = titleFit;
  if (hasOwnTitle(record)) {
    // The album title alone identifies the book, whatever number was (mis)read.
    const seriesFit = coverage(keywords(record.series), read, loose);
    name = Math.max(titleFit, seriesFit * (volumeMatches ? 0.95 : withoutVolume), titleFit >= 0.5 ? (titleFit + seriesFit) / 2 : 0);
  } else if (record.volume !== undefined && !volumeMatches) {
    name *= withoutVolume;
  }
  // Two authors read and no word of the title: their books are proposed, as a question.
  if (titleFit === 0 && authorsRead(record, read, loose)) name = Math.max(name, AUTHORS_ONLY);
  return name;
}

/** The publisher of the record is one of the words read on the spine, or the publisher named on it. */
export const publisherOnSpine = (spine: DetectedSpine, record: CatalogueRecord) => {
  const printed = [...tokensOf(readText(spine)), ...tokensOf(spine.publisher)];
  return keywords(record.publisher).some((word) => word.length >= 4 && printed.some((other) => sameWord(word, other)));
};

/** How well a record fits the spine, from 0 to about 1.2 (loose matching: a question is better than a miss). */
export function scoreRecord(spine: DetectedSpine, record: CatalogueRecord): number {
  const read = tokensOf(readText(spine));
  const volumeMatches = record.volume !== undefined && volumesRead(spine).includes(record.volume);
  const everything = everythingIn(record);
  // The publisher named on the spine only picks the edition.
  const onSpine = [...read, ...tokensOf(spine.publisher)].filter((token) => PUBLISHERS.has(token));

  let score = nameFit(spine, record, true) * (0.6 + 0.4 * explained(spine, record, true));
  if (volumeMatches) score += 0.1;
  if (publisherOnSpine(spine, record)) score += 0.1;
  if (onSpine.length > 0 && !onSpine.some((token) => everything.includes(token))) score -= 0.1;
  if (record.french) score += 0.05;
  // Collected editions share series, author and album titles with the single volumes.
  const collected = /int[ée]grale|coffret|[œoe]+uvres compl[èe]tes/i;
  if (collected.test(`${record.title} ${record.extra ?? ""}`) && !collected.test(spine.title)) score -= 0.15;
  // "The Marches" is not its translation "Les marches", but "The Promised Neverland" is also a French title.
  if (record.french && read.some((token) => ENGLISH_WORDS.has(token) && !everything.includes(token))) score -= 0.3;
  if (spine.hint && coverage(tokensOf(spine.hint), everything) < 1) score *= 0.7;
  return score;
}

/** Something besides the title is on the spine too: many books are called "Natural History". */
export function isConfirmed(spine: DetectedSpine, record: CatalogueRecord): boolean {
  const read = readWords(spine);
  return (
    (record.volume !== undefined && volumesRead(spine).includes(record.volume)) ||
    (hasOwnTitle(record) && coverage(keywords(record.series), read) >= 0.5) ||
    coverage(keywords(record.author), read) >= 0.4 ||
    publisherOnSpine(spine, record)
  );
}

export function rank(spine: DetectedSpine, records: CatalogueRecord[]): ShelfMatch {
  const byIsbn = new Map<string, Candidate>();
  for (const record of records) {
    const candidate = { ...record, score: scoreRecord(spine, record) };
    const known = byIsbn.get(record.isbn);
    if (candidate.score >= MIN_SCORE && (!known || candidate.score > known.score)) byIsbn.set(record.isbn, candidate);
  }
  const candidates = [...byIsbn.values()].sort((a, b) => b.score - a.score).slice(0, MAX_CANDIDATES);
  const [first, second] = candidates;
  if (!first) return { confidence: "none", candidates };
  // A single word ("Alex", "Hermann") fits too many books to decide alone.
  const enoughText = tokensOf(spineLabel(spine)).filter((t) => !STOPWORDS.has(t)).length >= 2;
  // Without its number, any volume of a series could be the one on the shelf.
  const volumeKnown = first.volume === undefined || hasOwnTitle(first) || volumesRead(spine).includes(first.volume);
  // The sure check reads the spine strictly: a cut, glued or rough word is only proposed, for the user to confirm.
  const strictName = nameFit(spine, first, false) >= SURE_SCORE;
  const sure =
    enoughText && volumeKnown && strictName && isConfirmed(spine, first) && explained(spine, first) >= MIN_EXPLAINED && !first.needsCheck && first.score >= SURE_SCORE && (!second || first.score - second.score >= SURE_MARGIN);
  return { confidence: sure ? "sure" : "unsure", candidates };
}

/** What the pool alone can say: "sure" only when the pool holds every edition of the series. */
export function fromPool(spine: DetectedSpine, pool: CatalogueRecord[], complete: boolean): ShelfMatch {
  const match = rank(spine, pool);
  return complete || match.confidence !== "sure" ? match : { ...match, confidence: "unsure" };
}
