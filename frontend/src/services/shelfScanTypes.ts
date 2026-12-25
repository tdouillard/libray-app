import type { DetectedSpine } from "./shelfSearch";

/** A spine cut out of the photo, before it is read. */
export interface SpinePreview {
  id: string;
  /** Small JPEG data URL. */
  image?: string;
}

/** What the reader does before the spines are known: first use downloads its models, then it looks for the books. */
export type ShelfReadStage = { step: "download"; percent: number } | { step: "search" };

/** What a reader reports while it works. Nothing is reported after `signal` is aborted. */
export interface ShelfReadEvents {
  signal?: AbortSignal;
  /** Where the reader is before the spines are found. Not reported when nothing has to be downloaded. */
  onStage?: (stage: ShelfReadStage) => void;
  /** The spines found on the photo. A second call replaces the first list (the reader tried another way). */
  onSpines: (spines: SpinePreview[]) => void;
  /** A worker starts reading this spine. */
  onReading?: (id: string) => void;
  /** The spine is read but holds no clear title: whether it is a book is decided once the others are read. */
  onUnclear?: (id: string) => void;
  /**
   * The books read on one spine (usually one; two thin volumes can look like one spine). Empty: not a book.
   * Can be called again for the same spine at the end, with a text corrected thanks to its neighbours.
   */
  onRead: (id: string, books: DetectedSpine[]) => void;
  /** The device reader starts one of its readers: the networks, or Tesseract (the fallback). */
  onEngine?: (engine: "models" | "tesseract") => void;
}

/**
 * Reads a shelf photo: on the device (shelfReader.ts) or with Claude (shelfAi.ts). Resolves when every spine is
 * read; rejects with an AbortError when stopped.
 */
export type ShelfReader = (photo: Blob, events: ShelfReadEvents) => Promise<void>;
