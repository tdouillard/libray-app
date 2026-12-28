/** What the shelf photo search works with: the text of a spine, the catalogue records, and the answer. Types only. */

/** One book spine read from a shelf photo. */
export interface DetectedSpine {
  title: string;
  author?: string;
  volume?: number;
  /** Series named on the spine ("Jeremiah" for "Strike"): read like the words of the title. */
  series?: string;
  /** Publisher named on the spine: only used to pick the edition, never to search. */
  publisher?: string;
  /** Other spellings of the title that OCR produced: tried when the main one finds nothing. */
  alternatives?: string[];
  /** Edition name printed on the spine (e.g. "VIZBIG"): picks the right edition of a series. */
  hint?: string;
  /**
   * True when the reader is confident the text is really a title. Unmatched reliable spines are always listed
   * (to verify); other unmatched text is only listed when it looks like words.
   */
  reliable?: boolean;
  /** The spine cut out of the photo (small JPEG data URL), so the user can check or type the title. */
  image?: string;
}

/** A catalogue record, before it is compared with a spine. */
export interface CatalogueRecord {
  isbn: string;
  title: string;
  /** Series of a volume that has its own title ("Jeremiah" for "Strike"). */
  series?: string;
  volume?: number;
  author?: string;
  /** Every author, co-authors included ("Roger Seiter", "Vincent Regnault"). */
  authors?: string[];
  publisher?: string;
  year?: number;
  french: boolean;
  /** Subtitle, collection, statement of responsibility: may be on the spine, never required. */
  extra?: string;
  /** Several volumes in one book ("Tomes 1 à 3", a box set, an "intégrale"): never one volume of the series. */
  collected?: boolean;
  /** A limited, luxury, black and white or large print edition: the ordinary one comes first. */
  special?: boolean;
  /** Never picked without the user: other editions exist, or only the title speaks for it. */
  needsCheck?: boolean;
}

export interface Candidate extends CatalogueRecord {
  score: number;
  /** The other editions of the same book (same title, series and volume), best first. The candidate itself is not in it. */
  editions?: Candidate[];
}

export interface ShelfMatch {
  /**
   * "sure": the first candidate can be used as is. "likely": the app selects the first candidate and says so, the
   * user can change it. "unsure": the user has to pick.
   */
  confidence: "sure" | "likely" | "unsure" | "none";
  /** One per book, best first; the editions of a book are inside its candidate. */
  candidates: Candidate[];
  /** The series is known but not the number: the candidates are its volumes, by number, and the user is asked which one. */
  askVolume?: boolean;
  /** The number was not read: it was guessed from the neighbouring spines. */
  guessedVolume?: boolean;
}
