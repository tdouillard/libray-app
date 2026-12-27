import { getLocale } from "../i18n";
import { useI18n } from "../i18n/I18nContext";
import { STATUS_ORDER, statusKey } from "../bookStatus";
import type { Book, BookStatus } from "../types";

interface BookRatingRowProps {
  book: Book;
  onRatingChange?: (bookId: string, rating: number) => void;
  onStatusChange?: (bookId: string, status: BookStatus) => void;
}

/** Stars and the reading status. A book with no rating shows "Not rated" rather than 0. */
export function BookRatingRow({ book, onRatingChange, onStatusChange }: BookRatingRowProps) {
  const { t } = useI18n();
  // Stars up to the rating are filled, and the last of them is the pressed one (4.5 fills four stars).
  const filled = Math.min(5, Math.floor(book.rating + 0.25));
  const ratingText =
    book.rating > 0
      ? book.rating.toLocaleString(getLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
      : t("bookDetail.notRated");

  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <div className="flex items-center text-xl" role="group" aria-label={t("bookDetail.rating")}>
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => onRatingChange?.(book.id, value)}
              aria-label={t(value === 1 ? "bookDetail.starOne" : "bookDetail.starMany", { n: value })}
              aria-pressed={value === filled}
              className={`flex h-9 w-9 items-center justify-center transition hover:scale-110 ${
                value <= filled ? "text-amber-400" : "text-slate-300"
              }`}
            >
              ★
            </button>
          ))}
        </div>
        <span className="text-sm text-slate-500">{ratingText}</span>
        {book.rating > 0 && (
          <button
            type="button"
            onClick={() => onRatingChange?.(book.id, 0)}
            className="h-9 rounded-full px-3 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            {t("bookDetail.clearRating")}
          </button>
        )}
      </div>

      <div className="flex rounded-full bg-slate-100 p-0.5 text-xs font-semibold" role="group" aria-label={t("bookDetail.status")}>
        {STATUS_ORDER.map((status) => (
          <button
            key={status}
            type="button"
            aria-pressed={book.status === status}
            onClick={() => onStatusChange?.(book.id, status)}
            className={`rounded-full px-3 py-2 transition ${
              book.status === status ? "bg-white text-slate-900 shadow" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            {t(statusKey(status))}
          </button>
        ))}
      </div>
    </div>
  );
}
