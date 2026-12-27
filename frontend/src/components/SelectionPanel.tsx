import { useMemo } from "react";
import type { RefreshProgress } from "../hooks/useMetadataRefresh";
import { useI18n } from "../i18n/I18nContext";
import type { RefreshFields } from "../services/bookLookup";
import type { Book, BookStatus, Collection } from "../types";
import { SelectionActions } from "./SelectionActions";
import { SelectionProgress } from "./SelectionProgress";

export interface SelectionPanelProps {
  /** The whole library. */
  books: Book[];
  /** The books the page shows now (search and filters applied). */
  shown: Book[];
  checkedIds: ReadonlySet<string>;
  onCheck: (ids: Set<string>) => void;
  /** Leaves the selection mode. */
  onClose: () => void;
  collections: Collection[];
  /** A bulk change is being saved: the buttons are off. */
  busy: boolean;
  onSetStatus: (books: Book[], status: BookStatus) => void;
  onAddToCollection: (books: Book[], collectionId: string) => void;
  /** Called after the user has confirmed. */
  onDelete: (books: Book[]) => void;
  /** Metadata refresh: null when none is running or waiting to be dismissed. */
  progress: RefreshProgress | null;
  onRefresh: (books: Book[], fields: RefreshFields) => void;
  onCancelRefresh: () => void;
  onDismissRefresh: () => void;
}

const quietButton =
  "min-h-9 rounded-full border border-indigo-300 px-3 py-1 font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50";
const textButton = "min-h-9 rounded-full px-3 py-1 font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50";

/*
 * The bulk bar above the book list. Row 1 picks the books, row 2 acts on them. While a metadata refresh runs (or waits to
 * be dismissed) its progress replaces the rows. On a phone it scrolls rather than covering half the screen.
 */
export function SelectionPanel({
  books,
  shown,
  checkedIds,
  onCheck,
  onClose,
  collections,
  busy,
  onSetStatus,
  onAddToCollection,
  onDelete,
  progress,
  onRefresh,
  onCancelRefresh,
  onDismissRefresh,
}: SelectionPanelProps) {
  const { t } = useI18n();
  const checked = useMemo(() => books.filter((book) => checkedIds.has(book.id)), [books, checkedIds]);
  const allSelected = books.length > 0 && checked.length === books.length;
  const shownIsPartial = shown.length < books.length;

  return (
    <section
      aria-label={t(progress ? "bookList.progress.region" : "bookList.selection.region")}
      className="max-h-[50vh] overflow-y-auto rounded-2xl border border-indigo-200 bg-indigo-50 p-3 text-sm sm:max-h-none sm:overflow-visible"
    >
      {progress ? (
        <SelectionProgress progress={progress} onCancel={onCancelRefresh} onDismiss={onDismissRefresh} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-auto font-semibold text-indigo-900">
              {t(checked.length === 1 ? "bookList.selection.countOne" : "bookList.selection.countMany", {
                n: checked.length,
              })}
            </p>
            <button
              type="button"
              onClick={() => onCheck(new Set(books.map((book) => book.id)))}
              disabled={allSelected}
              className={quietButton}
            >
              {t("bookList.selection.selectAll", { n: books.length })}
            </button>
            {shownIsPartial && (
              <button
                type="button"
                onClick={() => onCheck(new Set(shown.map((book) => book.id)))}
                className={quietButton}
              >
                {t("bookList.selection.selectShown", { n: shown.length })}
              </button>
            )}
            {checked.length > 0 && (
              <button type="button" onClick={() => onCheck(new Set())} className={textButton}>
                {t("bookList.selection.clear")}
              </button>
            )}
            <button type="button" onClick={onClose} className={textButton}>
              {t("common.close")}
            </button>
          </div>

          <SelectionActions
            library={books}
            checked={checked}
            collections={collections}
            busy={busy}
            onSetStatus={onSetStatus}
            onAddToCollection={onAddToCollection}
            // Refreshing ends the selection: the progress takes its place in the panel.
            onRefresh={(targets, fields) => {
              onRefresh(targets, fields);
              onClose();
            }}
            onRemove={(targets) => {
              onDelete(targets);
              onCheck(new Set());
            }}
          />
        </>
      )}
    </section>
  );
}
