import { editSimilarity } from "./shelfAnalysis";
import type { Candidate, CatalogueRecord, DetectedSpine, ShelfMatch } from "./shelfMatchTypes";
import { ENGLISH_WORDS, PUBLISHERS, STOPWORDS, coverage, isSeriesWord, isVolumeNumber, keywords, partRead, readText, readWords, sameWord, spineLabel, tokensOf, volumesRead } from "./shelfText";

/** Which catalogue record is the book on the spine. Pure logic: no request is made here. */

export const MAX_CANDIDATES = 5;
export const MIN_SCORE = 0.55;
export const SURE_SCORE = 0.8;
/** Good candidates, but the user has to pick: other catalogues would only add noise to the choice. */
export const isGoodChoice = (match: ShelfMatch) => match.confidence === "likely" || (match.candidates[0]?.score ?? 0) >= SURE_SCORE;
/** Lead over the next different book: two books that score the same are a coin toss. */
export const SURE_MARGIN = 0.08;
/** "likely": the lead over the next different book that makes the first one a clear choice. */
export const LIKELY_MARGIN = 0.05;
/** "likely": the name of the first book must be read well, even loosely. */
export const LIKELY_FIT = 0.75;
/** "likely": the first book must fit the spine well as a whole. */
export const LIKELY_SCORE = 0.7;
/** "orow cuore" is not the book "Cuore": too much of the text is left over. */
export const MIN_EXPLAINED = 0.6;
/** Ranking only: two authors read and no word of the title. Below LIKELY_FIT, so never likely. */
export const AUTHORS_ONLY = 0.6;
/** Ranking only: an author read on the spine. Small: an author is a sign, not a proof. */
const AUTHOR_BONUS = 0.08;
/** Ranking only: each word of the subtitle read on the spine, up to SUBTITLE_MAX ("CE RÉVE D'OR" for "Natation française : ce rêve d'or"). */
const SUBTITLE_STEP = 0.1;
const SUBTITLE_MAX = 0.2;
/** Words of a subtitle that name no book: a kind of book, a volume. */
const GENERIC_SUBTITLE = new Set(["roman", "recit", "tome", "volume", "illustre", "illustree", "illustrations", "edition", "nouvelle", "nouvelles", "bande", "dessinee", "integrale", "avec", "contributions", "contribution"]);
/** The volumes of a series asked to the user: all of them, at most this many. */
export const VOLUME_CAP = 60;

/** The volume has a title of its own ("Strike"), not just the name of its series. */
export const hasOwnTitle = (record: CatalogueRecord) =>
  record.series !== undefined && keywords(record.series).join(" ") !== keywords(record.title).join(" ");

/**
 * The words that name the album: for a volume with its own title, the title without the words of its series, so
 * that "avant" alone is the own word of "Michel avant Vaillant" (the series name proves the series, not the album).
 */
export function ownWords(record: CatalogueRecord): string[] {
  if (!hasOwnTitle(record)) return keywords(record.title);
  const series = new Set(keywords(record.series));
  return keywords(record.title).filter((word) => !series.has(word));
}

export const everythingIn = (record: CatalogueRecord) => {
  const words = tokensOf([record.title, record.series, record.author, record.authors?.join(" "), record.publisher, record.extra].join(" "));
  // The words glued together too: the spine may read "hokahey" for "Hoka Hey".
  return [...words, ...words.slice(1).map((word, i) => words[i] + word)];
};
/** Share of the text of the spine that the record accounts for. */
export const explained = (spine: DetectedSpine, record: CatalogueRecord, loose = false) => coverage(readWords(spine), everythingIn(record), loose);

/** The words of each author's name, co-authors included. */
const authorWords = (record: CatalogueRecord): string[][] =>
  (record.authors ?? (record.author ? [record.author] : [])).map((name) => keywords(name)).filter((words) => words.length > 0);
/** The surname of each author: the last word of the name. */
const surnames = (record: CatalogueRecord): string[] => authorWords(record).map((words) => words[words.length - 1]);

/** Every author of the record is read by the surname (the last word of the name): "Vallee" and "Eacersall". */
export function authorsRead(record: CatalogueRecord, read: string[], loose: boolean): boolean {
  const names = authorWords(record);
  return names.length >= 2 && names.every((words) => coverage([words[words.length - 1]], read, loose) === 1);
}

/** One author of the record is read by the surname: "Servais" is read from "ERVAIS" when loose. */
export function authorRead(spine: DetectedSpine, record: CatalogueRecord, loose: boolean): boolean {
  // Without the stopwords: "les" would read as a cut "Bourlès".
  const read = readWords(spine);
  // "Les aventures de Ronald Tintin" by Ronald Tintin: a name that is in the title does not count twice.
  const named = new Set([...keywords(record.title), ...keywords(record.series)]);
  return surnames(record).some((surname) => !named.has(surname) && coverage([surname], read, loose) === 1);
}

/** The first and the last name of an author of the record are both read: the spine names the author in full. */
const fullNameRead = (record: CatalogueRecord, read: string[]): boolean => authorWords(record).some((words) => words.length >= 2 && coverage(words, read) === 1);

/**
 * A question, not a book: the author is read in full and no word of the title is. Its books are proposed only while
 * no title is read well (see rank), never likely by themselves.
 */
const isQuestion = (spine: DetectedSpine, record: CatalogueRecord): boolean =>
  coverage(ownWords(record), tokensOf(readText(spine)), true) === 0 && fullNameRead(record, readWords(spine));

/** No book that answers the spine: nothing at all, or only other books of its author. The search must go on. */
export const unanswered = (spine: DetectedSpine, match: ShelfMatch): boolean => match.candidates.every((candidate) => isQuestion(spine, candidate));

/**
 * How alike the words of the spine that are not the author's name are to the own words of the title ("suke ianondlable"
 * is "suite inoubliable" misread): from 0 to 1, the mean of the best match of each word.
 */
export function restLikeness(spine: DetectedSpine, record: CatalogueRecord): number {
  const name = new Set(authorWords(record).flat());
  const rest = readWords(spine).filter((word) => word.length >= 3 && !name.has(word));
  const own = ownWords(record);
  if (rest.length === 0 || own.length === 0) return 0;
  const best = (word: string) => Math.max(0, ...own.map((other) => editSimilarity(word, other)));
  return rest.reduce((sum, word) => sum + best(word), 0) / rest.length;
}

/** The books of an author read in full, with no word of the title read: this much of the score is the rest of the text. */
const REST_WEIGHT = 0.1;

/** How well the name of the record is read (its title, or its series when the volume has its own title), from 0 to 1. */
export function nameFit(spine: DetectedSpine, record: CatalogueRecord, loose: boolean): number {
  const read = tokensOf(readText(spine));
  const volumes = volumesRead(spine);
  const volumeMatches = record.volume !== undefined && volumes.includes(record.volume);
  /** The name of a series says little without the right number, and nothing with a wrong one. */
  const withoutVolume = volumes.length > 0 ? 0.4 : 0.8;

  // The own words of the title: the words of the series are already counted by the series, not by the title.
  const titleFit = coverage(ownWords(record), read, loose);
  let name = titleFit;
  if (hasOwnTitle(record)) {
    // The album title alone identifies the book, whatever number was (mis)read.
    const seriesFit = coverage(keywords(record.series), read, loose);
    name = Math.max(titleFit, seriesFit * (volumeMatches ? (titleFit > 0 ? 0.95 : 0.8) : withoutVolume), titleFit >= 0.5 ? (titleFit + seriesFit) / 2 : 0);
  } else if (record.volume !== undefined && !volumeMatches) {
    name *= withoutVolume;
  }
  // Two authors read and no word of the title: their books are proposed, as a question.
  if (titleFit === 0 && authorsRead(record, readWords(spine), loose)) name = Math.max(name, AUTHORS_ONLY);
  return name;
}

/** The publisher of the record is one of the words read on the spine, or the publisher named on it. */
export const publisherOnSpine = (spine: DetectedSpine, record: CatalogueRecord) => {
  const printed = [...tokensOf(readText(spine)), ...tokensOf(spine.publisher)];
  const read = keywords(record.publisher).filter((word) => word.length >= 4 && printed.some((other) => sameWord(word, other)));
  // A known name is enough; of another one most must be read: "dernier" is not the publisher "le Dernier terrain vague".
  return read.some((word) => PUBLISHERS.has(word)) || (read.length > 0 && coverage(keywords(record.publisher), printed) >= 0.5);
};

/**
 * Book clubs, large print and audio books: they come after the other editions, unless their publisher is on the spine.
 * Large print publishers ("Libra diffusio" for "Labyrinthes") are named as the tokens of their name.
 */
const BOOK_CLUB =
  /france loisirs|grand livre du mois|a vue d oeil|audiolib|lizzie|livre audio|noyelles|feryane|voir de pres|succes du livre|libra diffusio|gabelire|corps 16|de la loupe/;
export const isBookClub = (record: CatalogueRecord) => BOOK_CLUB.test(tokensOf(`${record.publisher ?? ""} ${record.extra ?? ""}`).join(" "));

/** A book in another language: not French, or a series with English words ("The adventures of Tintin"). */
export const isForeign = (record: CatalogueRecord) => !record.french || tokensOf(record.series).some((token) => ENGLISH_WORDS.has(token));

/** A French edition of an English title the spine reads in English, with an English word the record does not carry. */
const translatedFrom = (spine: DetectedSpine, record: CatalogueRecord, everything: string[]) =>
  Boolean(record.french) && tokensOf(readText(spine)).some((token) => ENGLISH_WORDS.has(token) && !everything.includes(token));

/** The spine itself is in English, or names this edition: the foreign edition is then the one meant. */
const spineWritesAbroad = (spine: DetectedSpine, everything: string[]) =>
  tokensOf(readText(spine)).some((token) => ENGLISH_WORDS.has(token)) || (spine.hint !== undefined && coverage(tokensOf(spine.hint), everything) === 1);

/**
 * Long words left over on a multi-word spine that look like a name, when the authors of the record are not read:
 * the spine names someone else ("ERVAIS" beside a book by Patrick Huchet).
 */
const contradictsAuthors = (spine: DetectedSpine, record: CatalogueRecord, everything: string[]) => {
  if (surnames(record).length === 0 || authorRead(spine, record, true)) return false;
  const words = readWords(spine);
  return words.length >= 2 && words.some((word) => isSeriesWord(word) && !everything.some((other) => sameWord(word, other)));
};

/** Many long words on the spine that the record does not explain, and one common word only: another book. */
const sharesOnlyOneWord = (spine: DetectedSpine, everything: string[]) => {
  const words = readWords(spine);
  const shared = words.filter((word) => everything.some((other) => sameWord(word, other)));
  const unexplained = words.filter((word) => word.length >= 5 && !everything.some((other) => sameWord(word, other, true)));
  return shared.length === 1 && unexplained.length >= 3;
};

/**
 * The words of the subtitle (and of the other statements: the BnF writes them in `extra`) that are read on the spine
 * and are not in the title. The subtitle tells two books with the same title apart: "Natation française : ce rêve d'or".
 */
export function subtitleBonus(spine: DetectedSpine, record: CatalogueRecord): number {
  // A title that is read well needs no subtitle: "Cuisine asiatique" is not told by the subtitle "grands classiques".
  if (nameFit(spine, record, true) >= SURE_SCORE) return 0;
  // `extra` also holds the series and the publisher, and the title: their words are not the subtitle. The names of the
  // contributors ("avec les contributions de Léon Marchand") are kept: they tell the edition with that subtitle.
  const taken = new Set([...keywords(record.title), ...keywords(record.series), ...keywords(record.publisher)]);
  const read = readWords(spine);
  const words = [...new Set(keywords(record.extra))].filter(
    (word) => word.length >= 3 && !GENERIC_SUBTITLE.has(word) && !taken.has(word) && !isVolumeNumber(word)
  );
  const count = words.filter((word) => read.some((other) => sameWord(word, other))).length;
  return Math.min(SUBTITLE_MAX, SUBTITLE_STEP * count);
}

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
  if (authorRead(spine, record, true)) score += AUTHOR_BONUS;
  score += subtitleBonus(spine, record);
  if (onSpine.length > 0 && !onSpine.some((token) => everything.includes(token))) score -= 0.1;
  // It goes behind the others, never out of the list: a misread word looks like a name too.
  if (contradictsAuthors(spine, record, everything)) score = Math.min(score, Math.max(MIN_SCORE, score - 0.15));
  // "2/2" is on the spine: the first part is another book.
  if (partRead(spine) !== undefined && record.volume !== undefined && !volumeMatches) score -= 0.3;
  if (record.french) score += 0.05;
  // Collected editions share series, author and album titles with the single volumes.
  const collected = /int[ée]grale|coffret|[œoe]+uvres compl[èe]tes/i;
  if (collected.test(`${record.title} ${record.extra ?? ""}`) && !collected.test(spine.title)) score -= 0.15;
  // "The Marches" is not its translation "Les marches", but "The Promised Neverland" is also a French title.
  if (translatedFrom(spine, record, everything)) score -= 0.3;
  // The French edition is preferred when both fit, unless the spine is written in the other language.
  if (isForeign(record) && !spineWritesAbroad(spine, everything)) score -= 0.1;
  if (spine.hint && coverage(tokensOf(spine.hint), everything) < 1) score *= 0.7;
  // A question (see isQuestion): the author's books the closest to the rest of the text come first, and a record that
  // already scores higher keeps its score.
  if (isQuestion(spine, record)) score = Math.max(score, AUTHORS_ONLY + REST_WEIGHT * restLikeness(spine, record));
  // A common word alone is not the book when the rest of a long spine is left unexplained.
  if (sharesOnlyOneWord(spine, everything)) score = Math.min(score, MIN_SCORE - 0.01);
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

/** The title as two editions are compared: accents, case, punctuation and stopwords aside, and a "roman" or "récit" after a colon left out. */
const titleKey = (record: CatalogueRecord) => keywords(record.title.replace(/\s*:\s*(roman|r[ée]cit)\s*$/i, "")).join(" ");
const seriesKey = (record: CatalogueRecord) => (record.series === undefined ? undefined : keywords(record.series).join(" "));
/** The series of a record: its series, or its title when it has none ("Vagabond 3" and "Vagabond 4" are volumes of one series). */
const seriesOf = (record: CatalogueRecord) => seriesKey(record) ?? titleKey(record);
const publisherWords = (record: CatalogueRecord) => keywords(record.publisher).filter((word) => word.length >= 4);
const samePublisher = (a: CatalogueRecord, b: CatalogueRecord) =>
  publisherWords(a).some((word) => publisherWords(b).some((other) => sameWord(word, other)));

/** Numbers this far apart are not the parts of one album: the publisher renumbered it ("Tintin et les Picaros", 4 and 23). */
const PARTS_APART = 2;

/** Compatible authors: one surname in common, or one of the two records has no author. */
const sharesAuthor = (a: CatalogueRecord, b: CatalogueRecord) => {
  const first = surnames(a);
  const second = surnames(b);
  return first.length === 0 || second.length === 0 || first.some((name) => second.some((other) => sameWord(name, other)));
};

/**
 * Whether two catalogue records are the same book in two editions. A volume and an album with the same title are
 * only the same when the album has its own title; two volumes of one series with the same title are never the same.
 */
export function isSameBook(a: CatalogueRecord, b: CatalogueRecord): boolean {
  // A box set or an integrale is never one volume of the series.
  if (Boolean(a.collected) !== Boolean(b.collected)) return false;
  if (titleKey(a) !== titleKey(b) || !sharesAuthor(a, b)) return false;
  if (seriesKey(a) !== undefined && seriesKey(b) !== undefined && seriesKey(a) !== seriesKey(b)) {
    // The same album in "Les aventures de Tintin" and in "Les archives Tintin": its own title and its author tell.
    return hasOwnTitle(a) && hasOwnTitle(b) && surnames(a).length > 0 && surnames(b).length > 0;
  }
  // The same title and number: one catalogue record may leave the series out.
  if (a.volume !== undefined && a.volume === b.volume) return true;
  // One record names a series or a number that the other does not: only an album with its own title speaks for both.
  if ((a.series === undefined) !== (b.series === undefined) || (a.volume === undefined) !== (b.volume === undefined)) {
    return hasOwnTitle(a) || hasOwnTitle(b);
  }
  // Two numbers for one album: a renumbered reissue, unless the same publisher prints the volumes of a multi-part album.
  if (a.volume !== undefined && b.volume !== undefined && a.volume !== b.volume) {
    const renumbered = hasOwnTitle(a) && hasOwnTitle(b) && seriesKey(a) !== undefined && seriesKey(a) === seriesKey(b);
    return renumbered && (!samePublisher(a, b) || Math.abs(a.volume - b.volume) > PARTS_APART);
  }
  return true;
}

/** The main author is read: the novel by Sorj Chalandon comes before the comic Pierre Alary made of it. */
const mainAuthorRead = (spine: DetectedSpine, record: CatalogueRecord) =>
  record.author !== undefined && authorRead(spine, { ...record, authors: [record.author] }, true);

/**
 * Which record of a book represents it: the publisher printed on the spine, its main author, a special edition and a book club last, a
 * volume number that was read, French, not to check, the usual series of the album, the newest. Stable: records that tie keep the order of the list.
 */
export function editionOrder(spine: DetectedSpine, group: CatalogueRecord[] = []): (a: CatalogueRecord, b: CatalogueRecord) => number {
  const volumes = volumesRead(spine);
  const inSeries = new Map<string | undefined, number>();
  for (const record of group) inSeries.set(seriesKey(record), (inSeries.get(seriesKey(record)) ?? 0) + 1);
  const keys = (record: CatalogueRecord): number[] => {
    const onSpine = publisherOnSpine(spine, record);
    return [onSpine, mainAuthorRead(spine, record), !record.special, !(isBookClub(record) && !onSpine), record.volume !== undefined && volumes.includes(record.volume), record.french, !record.needsCheck, inSeries.get(seriesKey(record)) ?? 0, record.year ?? 0].map(Number);
  };
  return (a, b) => {
    const x = keys(a);
    const y = keys(b);
    const differs = x.findIndex((value, i) => value !== y[i]);
    return differs === -1 ? 0 : y[differs] - x[differs];
  };
}

/**
 * Records of one book become one candidate: the best edition, with the other editions in `editions`, best first.
 * Records are compared with the first (best scored) record of each book only, and only within the same title.
 */
export function groupEditions(spine: DetectedSpine, records: Candidate[]): Candidate[] {
  const byTitle = new Map<string, Candidate[][]>();
  const books: Candidate[][] = [];
  for (const record of [...records].sort((a, b) => b.score - a.score)) {
    const key = titleKey(record);
    const sameTitle = byTitle.get(key) ?? [];
    const book = sameTitle.find((group) => isSameBook(group[0], record));
    if (book) {
      book.push(record);
    } else {
      const group = [record];
      sameTitle.push(group);
      byTitle.set(key, sameTitle);
      books.push(group);
    }
  }
  return books
    .map((group) => {
      // The score of a book is that of its best record: the first one, as the list is sorted by score.
      const [best, ...others] = [...group].sort(editionOrder(spine, group));
      const candidate: Candidate = { ...best, score: group[0].score };
      if (others.length > 0) candidate.editions = others;
      return candidate;
    })
    // Among equal scores, the book with the most editions is the widespread one, then the newest.
    .sort((a, b) => b.score - a.score || (b.editions?.length ?? 0) - (a.editions?.length ?? 0) || (b.year ?? 0) - (a.year ?? 0));
}

/** A volume number that was read matches the record. */
const volumeRead = (spine: DetectedSpine, record: CatalogueRecord) => record.volume !== undefined && volumesRead(spine).includes(record.volume);

/** A word of the own title of a volume is read on the spine (loose). A series named by its title has no own title. */
const ownWordRead = (spine: DetectedSpine, record: CatalogueRecord) => {
  const read = tokensOf(readText(spine));
  return hasOwnTitle(record) && ownWords(record).some((word) => read.some((other) => sameWord(word, other, true)));
};

/** Without its number, a volume with its own title is a book; a series volume needs its number read. */
const volumeKnown = (spine: DetectedSpine, record: CatalogueRecord) => record.volume === undefined || hasOwnTitle(record) || volumesRead(spine).includes(record.volume);

/** Something beyond one common word says the book is on the spine: an author, a series, a publisher, a number, or two distinctive words of the title. */
function evidence(spine: DetectedSpine, record: CatalogueRecord): boolean {
  const read = tokensOf(readText(spine));
  if (authorRead(spine, record, true) || publisherOnSpine(spine, record) || volumeRead(spine, record)) return true;
  if (seriesRead(spine, record)) return true;
  const words = ownWords(record).filter((word) => word.length >= 4);
  return words.length >= 2 && words.every((word) => read.some((other) => sameWord(word, other))) && explained(spine, record) >= MIN_EXPLAINED;
}

/** Read letter by letter, the first book fits clearly better than the second ("Les ignorants" and "Los ignorants"). */
const STRICT_LEAD = 0.1;
/** A title of one long word, all there is on the spine ("TINTINOLATRIE"): few books share it. */
const RARE_WORD = 9;

/**
 * A record that only has the name of the series ("Les aventures de Tintin") beside a volume of that series whose own
 * title is read ("Tintin et les Picaros"): the volume is the book.
 */
function isGeneric(spine: DetectedSpine, record: Candidate, volume: Candidate): boolean {
  if (!hasOwnTitle(volume) || coverage(ownWords(volume), tokensOf(readText(spine))) < LIKELY_FIT || ownWords(volume).length === 0) return false;
  const series = new Set(keywords(volume.series));
  return !volumeRead(spine, record) && keywords(record.title).every((word) => series.has(word));
}

/** The records that only name a series go behind its volume that is read. */
function genericLast(spine: DetectedSpine, groups: Candidate[]): Candidate[] {
  return groups
    .map((record) => {
      const volume = groups.find((other) => other !== record && isGeneric(spine, record, other));
      return volume ? { ...record, score: Math.min(record.score, volume.score - SURE_MARGIN) } : record;
    })
    .sort((a, b) => b.score - a.score);
}

/** The second book is no real rival: read letter by letter, its name fits clearly less than the first one's. */
function outmatched(spine: DetectedSpine, first: Candidate, second: Candidate): boolean {
  const fit = nameFit(spine, first, false);
  return fit >= SURE_SCORE && fit >= nameFit(spine, second, false) + STRICT_LEAD;
}

/** The only book found, although its title is not all read: its author and part of the title, both authors, or one rare word. */
function aloneEnough(spine: DetectedSpine, only: Candidate): boolean {
  const read = readWords(spine);
  if (contradictsAuthors(spine, only, everythingIn(only))) return false;
  if (authorsRead(only, read, true)) return true;
  // The main author: a translator called "Van Belle" says nothing about "La belle mort".
  if (mainAuthorRead(spine, only) && nameFit(spine, only, true) >= 0.5) return true;
  const words = keywords(only.title);
  return words.length === 1 && words[0].length >= RARE_WORD && read.some((other) => sameWord(words[0], other)) && explained(spine, only) >= 0.9;
}

/** Words of a box set or an integrale, read on the spine: the only way for a collected record to be likely. */
const COLLECTION_WORDS = ["integrale", "coffret", "tomes"];

/** With several editions, the spine must say which one: its publisher, or a number that tells them apart. */
const editionTold = (spine: DetectedSpine, first: Candidate) =>
  !first.editions?.length ||
  publisherOnSpine(spine, first) ||
  (volumeRead(spine, first) && first.editions.some((edition) => edition.volume !== first.volume));

/** "2/2" is read and the book is another part. */
const otherPart = (spine: DetectedSpine, record: CatalogueRecord) => partRead(spine) !== undefined && record.volume !== undefined && !volumeRead(spine, record);

/** The series of the record is read on the spine. */
const seriesRead = (spine: DetectedSpine, record: CatalogueRecord) =>
  record.series !== undefined && coverage(keywords(record.series), tokensOf(readText(spine)), true) >= 0.5;

/**
 * The title is only the name of an author ("Enki Bilal", a book about him): the spine then most likely shows the author
 * of a book whose title was not read. `records` are all the answers: they tell who is an author. Another author read
 * beside the name ("Frida Kahlo" by Rauda Jamis) says it really is the title.
 */
function titleIsAuthor(spine: DetectedSpine, record: CatalogueRecord, records: CatalogueRecord[]): boolean {
  const title = keywords(record.title);
  const within = (name: string[]) => title.every((word) => name.some((other) => sameWord(word, other)));
  if (authorWords(record).some(within)) return true;
  if (authorRead(spine, record, true)) return false;
  const read = readWords(spine);
  return records.some((other) => authorWords(other).some((name) => name.length >= 2 && within(name) && coverage(name, read) === 1));
}

/** The books titled by the name of an author go last, too low to be selected or to stop the search. */
const namesLast = (spine: DetectedSpine, groups: Candidate[], records: CatalogueRecord[]): Candidate[] =>
  groups
    .map((record) => (titleIsAuthor(spine, record, records) ? { ...record, score: Math.min(record.score, MIN_SCORE) } : record))
    .sort((a, b) => b.score - a.score);

/**
 * A title of one keyword ("Le Perche") beside another long word of the spine that neither the record nor its
 * publisher explains ("CAnt"): the spine may show another book with the same word, so it is never sure nor likely.
 */
const lonelyKeyword = (spine: DetectedSpine, record: CatalogueRecord, everything: string[]) => {
  // A volume, its series or its author read beside the title confirms the book: "NERRE LES AVENTURES DE TINTIN" is
  // still Tintin. A publisher does not ("Amis du Perche" shares the word "perche" with the title of the book).
  // Any author's surname read strictly: spines print surnames only ("CANO" for "Jean-Luc Cano").
  const confirmed = volumeRead(spine, record) || seriesRead(spine, record) || authorRead(spine, record, false);
  if (ownWords(record).length !== 1 || confirmed) return false;
  const publishers = new Set([...PUBLISHERS, ...tokensOf(spine.publisher)]);
  return readWords(spine).some((word) => /^[a-z]{4,}$/.test(word) && !publishers.has(word) && !everything.some((other) => sameWord(word, other, true)));
};

/** Other books that carry the title of the first one: from this many, the title is a common phrase. */
const COMMON_PHRASE = 2;

/**
 * The title of the first book is a phrase that several other books of the answer carry too ("Chemins de Compostelle"
 * beside the guides "Sur les chemins de Compostelle", "Merveilles des chemins de Compostelle"): the title alone does
 * not tell which one is on the shelf, so nothing but the title confirms it.
 */
const commonPhrase = (first: Candidate, records: CatalogueRecord[]): boolean => {
  const words = ownWords(first);
  if (words.length === 0) return false;
  const others = new Set(
    records
      .filter((record) => !isSameBook(first, record) && words.every((word) => keywords(record.title).some((other) => sameWord(word, other))))
      .map(titleKey)
  );
  return others.size >= COMMON_PHRASE;
};

/** Sure, likely or unsure for the first book, against the next different book. */
function confidenceOf(spine: DetectedSpine, first: Candidate, second: Candidate | undefined, records: CatalogueRecord[]): ShelfMatch["confidence"] {
  if (titleIsAuthor(spine, first, records)) return "unsure";
  if (lonelyKeyword(spine, first, everythingIn(first))) return "unsure";
  const enoughText = tokensOf(spineLabel(spine)).filter((t) => !STOPWORDS.has(t)).length >= 2;
  // The sure check reads the spine strictly: a cut, glued or rough word is only proposed, for the user to confirm.
  const strictName = nameFit(spine, first, false) >= SURE_SCORE;
  const lead = second ? first.score - second.score : Infinity;
  // A translation of the English title on the spine is never the book on the shelf: the user has to pick.
  const translation = translatedFrom(spine, first, everythingIn(first));
  const sure =
    enoughText && volumeKnown(spine, first) && strictName && isConfirmed(spine, first) && explained(spine, first) >= MIN_EXPLAINED && !first.needsCheck && !translation && !otherPart(spine, first) && first.score >= SURE_SCORE && lead >= SURE_MARGIN && editionTold(spine, first);
  if (sure) return "sure";

  // The other books must not be as good: the first one is clearly the one, or it alone has its author or publisher read.
  const onlyFirstKnown =
    (authorRead(spine, first, true) && !(second && authorRead(spine, second, true))) || (publisherOnSpine(spine, first) && !(second && publisherOnSpine(spine, second)));
  const clear = lead >= LIKELY_MARGIN || onlyFirstKnown || (second !== undefined && outmatched(spine, first, second));
  // Someone else is named on the spine, and nothing but the title speaks for this book.
  const doubtful = contradictsAuthors(spine, first, everythingIn(first)) && !publisherOnSpine(spine, first) && !seriesRead(spine, first);
  const collected = !first.collected || tokensOf(readText(spine)).some((token) => COLLECTION_WORDS.includes(token));
  const possible = volumeKnown(spine, first) && !first.needsCheck && !translation && collected && !doubtful && !otherPart(spine, first);
  if (possible && !second && aloneEnough(spine, first)) return "likely";
  const likely =
    possible &&
    (isConfirmed(spine, first) || !commonPhrase(first, records)) &&
    nameFit(spine, first, true) >= LIKELY_FIT &&
    first.score >= LIKELY_SCORE &&
    evidence(spine, first) &&
    clear;
  return likely ? "likely" : "unsure";
}

/**
 * The volumes of a series, when the user must say which one: the series name is read, but no number that matches
 * and no own title is. Other books are left out: the list is the series, sorted by volume, collected ones last.
 */
function volumesToAsk(spine: DetectedSpine, best: Candidate, scored: Candidate[]): Candidate[] | undefined {
  // The series itself, or a box set of it, is also a sign: "Le grand jeu" with its volumes in the answer.
  if (best.volume === undefined && hasOwnTitle(best)) return undefined;
  const series = seriesOf(best);
  const words = tokensOf(readText(spine));
  const volumes = scored.filter((record) => record.volume !== undefined && seriesOf(record) === series && sharesAuthor(best, record));
  if (new Set(volumes.map((record) => record.volume)).size < 2) return undefined;
  if (volumes.some((record) => volumeRead(spine, record) || ownWordRead(spine, record))) return undefined;
  if (coverage(keywords(best.series ?? best.title), words, true) < 0.5) return undefined;
  // Other words are left on the spine ("PANIQUE À MONACO"): a title the catalogue did not give, not a missing number.
  const everything = volumes.flatMap(everythingIn);
  const unexplained = readWords(spine).filter((word) => isSeriesWord(word) && !everything.some((other) => sameWord(word, other, true)));
  if (unexplained.length >= 2 && !authorRead(spine, best, true)) return undefined;
  return groupEditions(spine, volumes)
    .sort((a, b) => Number(Boolean(a.collected)) - Number(Boolean(b.collected)) || (a.volume ?? 0) - (b.volume ?? 0))
    .slice(0, VOLUME_CAP);
}

export function rank(spine: DetectedSpine, records: CatalogueRecord[]): ShelfMatch {
  const byIsbn = new Map<string, Candidate>();
  for (const record of records) {
    const candidate = { ...record, score: scoreRecord(spine, record) };
    const known = byIsbn.get(record.isbn);
    if (!known || candidate.score > known.score) byIsbn.set(record.isbn, candidate);
  }
  // The questions (the books of an author read in full) only while no title is read well: they never push one aside.
  const titled = Math.max(0, ...[...byIsbn.values()].filter((candidate) => !isQuestion(spine, candidate)).map((candidate) => candidate.score));
  const scored = [...byIsbn.values()].filter((candidate) => titled < LIKELY_SCORE || !isQuestion(spine, candidate));
  // The questions come after the titled books, and are no rival of the first one: they never change its confidence.
  const titledFirst = namesLast(spine, genericLast(spine, groupEditions(spine, scored.filter((candidate) => candidate.score >= MIN_SCORE))), records);
  const groups = [...titledFirst.filter((group) => !isQuestion(spine, group)), ...titledFirst.filter((group) => isQuestion(spine, group))];
  const first = groups[0];
  const second = groups.slice(1).find((group) => !isQuestion(spine, group));
  if (!first) return { confidence: "none", candidates: [] };
  const volumes = volumesToAsk(spine, first, scored);
  if (volumes) return { confidence: "unsure", askVolume: true, candidates: volumes };
  return { confidence: confidenceOf(spine, first, second, records), candidates: groups.slice(0, MAX_CANDIDATES) };
}

/** The record is by an author (the first one) whose name has every one of these words, surname and first name in any order. */
export const writtenBy = (words: string[], record: CatalogueRecord): boolean => {
  const names = tokensOf(record.author);
  return words.length > 0 && words.every((word) => names.some((other) => sameWord(word, other)));
};

/**
 * The books of the author named by `words`, the ones closest to the rest of the spine first, then the newest French
 * editions, one candidate per book. A question, never sure: the spine only names the author. Records by another
 * author with the same surname are left out.
 */
export function booksBy(spine: DetectedSpine, words: string[], records: CatalogueRecord[], limit = MAX_CANDIDATES): Candidate[] {
  const books = records
    .filter((record) => writtenBy(words, record))
    .sort((a, b) => Number(Boolean(b.french)) - Number(Boolean(a.french)) || (b.year ?? 0) - (a.year ?? 0))
    .map((record) => ({ ...record, score: AUTHORS_ONLY + REST_WEIGHT * restLikeness(spine, record) }));
  return groupEditions(spine, books).slice(0, limit);
}

/** What the pool alone can say: "sure" only when the pool holds every edition of the series. */
export function fromPool(spine: DetectedSpine, pool: CatalogueRecord[], complete: boolean): ShelfMatch {
  const match = rank(spine, pool);
  // An incomplete pool may lack an edition: a sure choice is only likely.
  return complete || match.confidence !== "sure" ? match : { ...match, confidence: "likely" };
}
