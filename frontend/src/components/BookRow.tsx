import { memo } from "react";
import { STATUS_META, isLent, statusKey } from "../bookStatus";
import { displayTitle } from "../bookTitle";
import { getLocale } from "../i18n";
import { useI18n } from "../i18n/I18nContext";
import type { Book } from "../types";
import { DesignedCover } from "./collections/DesignedCover";

/* One decimal, with the separator of the current language: 4.0 or 4,0. */
const RATING_FORMAT = { minimumFractionDigits: 1, maximumFractionDigits: 1 };

interface BookRowProps {
  book: Book;
  onSelectBook?: (book: Book) => void;
  /** When true, the row shows a checkbox and `onSelectBook` is used to toggle it. */
  selectionMode?: boolean;
  selected?: boolean;
}

/*
 * Phone (under 640 px): cover and title on the first line, the status chip and the rating on a second line under the author.
 * From 640 px: one line, with the kind, year, status and rating in columns. The grid template changes with the breakpoints
 * because hidden columns are not in the track list.
 */
export const BookRow = memo(function BookRow({ book, onSelectBook, selectionMode = false, selected = false }: BookRowProps) {
  const { t } = useI18n();
  const status = STATUS_META[book.status];
  const statusLabel = t(statusKey(book.status));
  const kindLabel = t(`collections.kind.${book.kind}` as const);
  const title = displayTitle(book);
  const rated = book.rating > 0;

  return (
    <button
      type="button"
      onClick={() => onSelectBook?.(book)}
      aria-pressed={selectionMode ? selected : undefined}
      className={`relative grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 border-b border-slate-100 px-3 py-3 text-left last:border-0 hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none sm:grid-cols-[auto_minmax(0,1fr)_4rem_auto_3rem] sm:gap-x-4 sm:px-4 md:grid-cols-[auto_minmax(0,1fr)_4rem_3rem_auto_3rem] ${
        selected ? "bg-indigo-50" : ""
      }`}
    >
      <span className="relative row-span-2 h-16 w-11 shrink-0 sm:row-span-1">
        <span aria-hidden="true" className="block h-full w-full overflow-hidden rounded-md shadow ring-1 ring-black/5">
          <DesignedCover book={book} size="sm" />
        </span>
        {selectionMode && (
          <span
            aria-hidden="true"
            className={`absolute -left-1.5 -top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold ring-2 ${
              selected ? "bg-indigo-600 text-white ring-white" : "bg-white text-transparent ring-slate-300"
            }`}
          >
            ✓
          </span>
        )}
      </span>

      <span className="min-w-0">
        <span className="block truncate font-semibold text-slate-900">{title}</span>
        <span className="block truncate text-sm text-slate-500">{book.author}</span>
        {isLent(book) && (
          <span className="block truncate text-xs font-medium text-rose-600">
            {t("bookList.lentTo", { name: book.lentTo?.trim() ?? "" })}
          </span>
        )}
      </span>

      <span className="col-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 sm:contents">
        <span className="hidden truncate text-xs font-semibold uppercase tracking-wider text-slate-400 sm:block">
          {kindLabel}
        </span>
        <span className="hidden text-sm text-slate-500 md:block">{book.year > 0 ? book.year : "–"}</span>
        <span className={`justify-self-start rounded-full px-2.5 py-1 text-[11px] font-semibold ${status.chip}`}>
          {statusLabel}
        </span>
        {rated ? (
          <span className="text-sm tabular-nums text-slate-600 sm:w-12 sm:justify-self-end sm:text-right">
            {t("bookList.rating", { value: book.rating.toLocaleString(getLocale(), RATING_FORMAT) })}
          </span>
        ) : (
          <span className="text-sm text-slate-400 sm:w-12 sm:justify-self-end sm:text-right">
            <span aria-hidden="true">–</span>
            <span className="sr-only">{t("bookList.notRated")}</span>
          </span>
        )}
      </span>
    </button>
  );
});
