import { useLayoutEffect, useRef } from "react";
import type { RefreshOneResult } from "../hooks/useMetadataRefresh";
import type { RefreshFields } from "../services/bookLookup";
import type { Book, BookStatus, Collection } from "../types";
import { BookDetailDialog } from "./BookDetailDialog";

export interface BookDetailModalProps {
  book: Book | null;
  collections?: Collection[];
  onClose: () => void;
  onStatusChange?: (bookId: string, status: BookStatus) => void;
  onRatingChange?: (bookId: string, rating: number) => void;
  onDelete?: (bookId: string) => void;
  /** Step through the currently visible books without closing the dialog. */
  onNavigate?: (direction: -1 | 1) => void;
  /** Re-fetches title, cover, etc. from the online catalogues. */
  onRefreshMetadata?: (book: Book, fields: RefreshFields) => Promise<RefreshOneResult>;
  /** Saves manual edits (title, authors, volume, editor, category, cover, ISBN, year, tags, description). */
  onEdit?: (bookId: string, updates: Partial<Book>) => Promise<void> | void;
  /** The whole library: the other volumes of the same series are shown. */
  library?: Book[];
  /** Opens another book of the library in the dialog. */
  onSelectBook?: (bookId: string) => void;
  /** Closes the dialog and searches the books page for this text (an author, a publisher, a tag). */
  onSearch?: (text: string) => void;
  /** Puts the book in a saved collection, or takes it out. A rejection means it was not saved. */
  onAddToCollection?: (bookId: string, collectionId: string) => Promise<void>;
  onRemoveFromCollection?: (bookId: string, collectionId: string) => Promise<void>;
}

/** The step button that was used last: focus goes back to it after a move. */
export type Step = "next" | "previous";

/**
 * The window for the open book. A move to another book re-keys the dialog, so this wrapper (which stays mounted)
 * keeps what has to survive a move: the element that opened the window, and which step button was used.
 */
export function BookDetailModal(props: BookDetailModalProps) {
  const isOpen = props.book !== null;
  const opener = useRef<HTMLElement | null>(null);
  const lastStep = useRef<Step | null>(null);

  useLayoutEffect(() => {
    if (isOpen) {
      opener.current = document.activeElement as HTMLElement | null;
      return;
    }
    // Closing: focus goes back to whatever opened the window (nothing happens if that element is gone).
    opener.current?.focus?.();
    opener.current = null;
    lastStep.current = null;
  }, [isOpen]);

  if (!props.book) return null;

  const navigate = props.onNavigate
    ? (direction: -1 | 1) => {
        lastStep.current = direction < 0 ? "previous" : "next";
        props.onNavigate?.(direction);
      }
    : undefined;

  return (
    <BookDetailDialog
      key={props.book.id}
      {...props}
      book={props.book}
      onNavigate={navigate}
      initialFocus={lastStep.current}
    />
  );
}
