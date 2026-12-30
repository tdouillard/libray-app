import { memo, useId } from "react";
import { LENT_META, STATUS_META, isLent, statusKey } from "../bookStatus";
import { displayTitle } from "../bookTitle";
import { getLocale } from "../i18n";
import { useI18n } from "../i18n/I18nContext";
import type { Book } from "../types";
import { DesignedCover } from "./collections/DesignedCover";

/* One decimal, with the separator of the current language: 4.0 or 4,0. */
const RATING_FORMAT = { minimumFractionDigits: 1, maximumFractionDigits: 1 };

interface BookCardProps {
  book: Book;
  onSelectBook?: (book: Book) => void;
  /** When true, the card shows a checkbox and `onSelectBook` is used to toggle it. */
  selectionMode?: boolean;
  selected?: boolean;
}

/* Memoised: a big library re-renders only the cards whose book or selection changed. */
export const BookCard = memo(function BookCard({
  book,
  onSelectBook,
  selectionMode = false,
  selected = false,
}: BookCardProps) {
  const { t } = useI18n();
  const statusId = useId();
  const status = STATUS_META[book.status];
  const statusLabel = t(statusKey(book.status));
  const title = displayTitle(book);
  const rated = book.rating > 0;
  const lentLabel = isLent(book) ? t("bookList.lentTo", { name: book.lentTo?.trim() ?? "" }) : "";
  const hasChip = book.status !== "owned" || Boolean(lentLabel);
  const chipCount = (book.status !== "owned" ? 1 : 0) + (lentLabel ? 1 : 0);

  return (
    <button
      type="button"
      onClick={() => onSelectBook?.(book)}
      aria-label={t("bookList.byline", { title, author: book.author })}
      aria-describedby={statusId}
      aria-pressed={selectionMode ? selected : undefined}
      className="group flex h-full w-full flex-col items-stretch justify-start text-left focus:outline-none"
    >
      <div
        className={`relative aspect-[2/3] origin-bottom overflow-hidden rounded-l-sm rounded-r-xl shadow-md transition duration-200 group-hover:-translate-y-1 group-hover:-rotate-[0.4deg] group-hover:shadow-xl group-focus-visible:ring-4 group-focus-visible:ring-indigo-300 ${
          selected ? "ring-4 ring-indigo-500" : "ring-1 ring-black/5"
        }`}
      >
        {/* A generated cover stands in when the book has no picture: the card never looks empty.
            A chip sits at the bottom left, so a non-owned volume's number is lifted above it (the text layer is the cover's
            second child: the highlight comes first). */}
        <DesignedCover
          book={book}
          size="lg"
          className={chipCount === 2 ? "[&>div:nth-child(2)]:pb-[4.75rem]" : chipCount === 1 ? "[&>div:nth-child(2)]:pb-12" : ""}
        />
        {/* Hardcover spine: a bright hinge line, then a soft shadow falling onto the cover. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/30 via-black/5 to-transparent"
        />
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-[3px] w-px bg-white/30" />
        {/* Owned is the default, so only the other statuses get a chip: colour alone must not carry them.
            Bottom left: the generated cover puts its kind and title at the top. The white base keeps the
            tint readable on any cover (dark mode remaps it to a solid surface). */}
        {hasChip && (
          <span className="absolute bottom-2 left-4 flex max-w-[calc(100%-1.5rem)] flex-col items-start gap-1">
            {book.status !== "owned" && (
              <span className="max-w-full rounded-full bg-white p-0.5 shadow-md ring-1 ring-black/5">
                <span className={`block truncate rounded-full px-2 py-0.5 text-[11px] font-semibold ${status.chip}`}>
                  {statusLabel}
                </span>
              </span>
            )}
            {/* A lent book gets its own chip, whatever its status: who has it is what the user looks for. */}
            {lentLabel && (
              <span className="max-w-full rounded-full bg-white p-0.5 shadow-md ring-1 ring-black/5">
                <span className={`block truncate rounded-full px-2 py-0.5 text-[11px] font-semibold ${LENT_META.chip}`}>
                  {lentLabel}
                </span>
              </span>
            )}
          </span>
        )}
        {selectionMode && (
          <span
            aria-hidden="true"
            className={`absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full text-sm font-bold ring-2 ring-white ${
              selected ? "bg-indigo-600 text-white" : "bg-white/80 text-transparent"
            }`}
          >
            ✓
          </span>
        )}
        {/* Top right, where the generated cover is empty: its volume number sits at the bottom. Selection mode uses this corner for the check. */}
        {rated && !selectionMode && (
          <span
            aria-hidden="true"
            className="absolute right-2 top-2 rounded-full bg-slate-950/70 px-2 py-0.5 text-[11px] font-medium text-white opacity-0 transition [@media(hover:none)]:opacity-100 group-hover:opacity-100 group-focus-visible:opacity-100"
          >
            {t("bookList.rating", { value: book.rating.toLocaleString(getLocale(), RATING_FORMAT) })}
          </span>
        )}
      </div>
      {/* Fixed two-line title block so every author line starts at the same height. */}
      <p className="mt-2 line-clamp-2 break-words text-sm font-semibold leading-snug text-slate-900">{title}</p>
      <p className="truncate text-xs text-slate-500">{book.author}</p>
      {/* Status bar: a short tick that grows to full width on hover. */}
      <span
        aria-hidden="true"
        title={statusLabel}
        className={`mt-2 block h-[3px] w-7 rounded-full transition-all duration-200 group-hover:w-full group-focus-visible:w-full ${status.dot}`}
      />
      <span id={statusId} className="sr-only">
        {lentLabel ? `${statusLabel}, ${lentLabel}` : statusLabel}
      </span>
    </button>
  );
});
