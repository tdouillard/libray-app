import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useScrollLock } from "../hooks/useScrollLock";
import type { RefreshOneResult } from "../hooks/useMetadataRefresh";
import { useI18n } from "../i18n/I18nContext";
import { ALL_REFRESH_FIELDS } from "../services/bookLookup";
import type { RefreshFields } from "../services/bookLookup";
import type { Book } from "../types";
import { BookCollections } from "./BookCollections";
import { resolveCoverUrl } from "./BookCover";
import { BookDetailCover } from "./BookDetailCover";
import { BookDetailFooter } from "./BookDetailFooter";
import { BookDetailInfo } from "./BookDetailInfo";
import { BookDetailText } from "./BookDetailText";
import type { BookDetailModalProps, Step } from "./BookDetailModal";
import { BookEditForm } from "./BookEditForm";
import { BookLentField } from "./BookLentField";
import { BookRatingRow } from "./BookRatingRow";
import { BookRefreshResult } from "./BookRefreshResult";
import { trapTab } from "./bookDetailKeys";
import { RefreshFieldsPicker } from "./RefreshFieldsPicker";
import { SeriesStrip } from "./SeriesStrip";

type BookDetailDialogProps = BookDetailModalProps & {
  book: Book;
  /** After a move: the step button that was used, so focus stays on it. */
  initialFocus: Step | null;
};

/** The dialog for one book. It is re-keyed on each book, so everything that must survive a move lives outside. */
export function BookDetailDialog({
  book,
  collections = [],
  library,
  initialFocus,
  onClose,
  onStatusChange,
  onRatingChange,
  onDelete,
  onNavigate: navigateBooks,
  onRefreshMetadata,
  onEdit,
  onSelectBook,
  onSearch,
  onAddToCollection,
  onRemoveFromCollection,
}: BookDetailDialogProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const focusEditButton = useRef(false);
  const [editing, setEditing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshResult, setRefreshResult] = useState<RefreshOneResult | null>(null);
  const [refreshFields, setRefreshFields] = useState<RefreshFields>(ALL_REFRESH_FIELDS);
  const [showRefreshOptions, setShowRefreshOptions] = useState(false);
  const coverUrl = resolveCoverUrl(book);
  // While editing, only Save, Cancel and Escape (which ask first) lead out: a swipe, an arrow key or a click beside the
  // window would lose what was typed.
  const onNavigate = editing ? undefined : navigateBooks;

  useScrollLock();

  // Focus goes into the window: on the step button that was used, else on Done.
  useEffect(() => {
    const step = initialFocus ? dialogRef.current?.querySelector<HTMLElement>(`[data-nav="${initialFocus}"]`) : null;
    (step ?? dialogRef.current?.querySelector<HTMLElement>("[data-autofocus]"))?.focus();
  }, []);

  // Leaving the edit form drops its focus: it goes to the "Edit details" button instead.
  useEffect(() => {
    if (!editing && focusEditButton.current) {
      focusEditButton.current = false;
      editButtonRef.current?.focus();
    }
  }, [editing]);

  const leaveEdit = () => {
    focusEditButton.current = true;
    setEditing(false);
  };

  const refreshMetadata = async () => {
    if (!onRefreshMetadata || refreshing) return;
    setRefreshing(true);
    setRefreshResult(null);
    try {
      setRefreshResult(await onRefreshMetadata(book, refreshFields));
    } finally {
      setRefreshing(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }

    if (event.key === "Tab") {
      trapTab(event, dialogRef.current);
      return;
    }

    const target = event.target as HTMLElement;
    const typing = target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
    if (!typing && onNavigate && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      onNavigate(event.key === "ArrowLeft" ? -1 : 1);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !editing) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="book-detail-title"
        onKeyDown={handleKeyDown}
        className="relative flex max-h-[92vh] supports-[height:1dvh]:max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
      >
        {/* Blurred cover as a soft header background */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-40 scale-125 overflow-hidden bg-slate-100 opacity-50 blur-2xl"
        >
          {coverUrl && <img src={coverUrl} alt="" className="h-full w-full object-cover" onError={(e) => e.currentTarget.remove()} />}
        </div>

        {!editing && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="absolute right-4 top-4 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-white/80 text-slate-600 shadow hover:bg-white"
          >
            ✕
          </button>
        )}

        <div className="relative grid gap-6 overflow-y-auto p-6 sm:grid-cols-[200px_1fr] sm:p-8">
          <BookDetailCover book={book} onNavigate={onNavigate} />

          <div className="min-w-0 space-y-5">
            {editing && onEdit ? (
              <BookEditForm book={book} onSave={(updates) => onEdit?.(book.id, updates)} onLeave={leaveEdit} />
            ) : (
              <BookDetailInfo
                book={book}
                onSearch={onSearch}
                onEdit={onEdit ? () => setEditing(true) : undefined}
                editButtonRef={editButtonRef}
              />
            )}

            <BookRatingRow book={book} onRatingChange={onRatingChange} onStatusChange={onStatusChange} />

            {onEdit && <BookLentField book={book} onChange={(id, lentTo) => onEdit(id, { lentTo })} />}

            {!editing && <BookDetailText book={book} onSearch={onSearch} />}

            {!editing && library && <SeriesStrip book={book} library={library} onSelectBook={onSelectBook} />}

            <BookCollections book={book} collections={collections} onAdd={onAddToCollection} onRemove={onRemoveFromCollection} />
          </div>
        </div>

        {showRefreshOptions && onRefreshMetadata && (
          <div className="relative border-t border-slate-200 bg-white px-4 py-3 sm:px-8">
            <RefreshFieldsPicker value={refreshFields} onChange={setRefreshFields} disabled={refreshing} />
          </div>
        )}

        {refreshResult && <BookRefreshResult result={refreshResult} />}

        {!editing && (
          <BookDetailFooter
            onRemove={() => onDelete?.(book.id)}
            refresh={
              onRefreshMetadata
                ? {
                    refreshing,
                    canRefresh: Object.values(refreshFields).some(Boolean),
                    showOptions: showRefreshOptions,
                    onToggleOptions: () => setShowRefreshOptions((open) => !open),
                    onRefresh: () => void refreshMetadata(),
                  }
                : undefined
            }
            onNavigate={onNavigate}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  );
}
