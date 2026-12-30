import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { LENT_META } from "../bookStatus";
import { useI18n } from "../i18n/I18nContext";
import type { Book } from "../types";

interface BookLentFieldProps {
  book: Book;
  /** Saves the new name; an empty string means the book is back. */
  onChange: (bookId: string, lentTo: string) => Promise<void> | void;
}

/** Who the book is lent to: free text, saved when the field loses focus or on Enter. Escape puts the saved name back. */
export function BookLentField({ book, onChange }: BookLentFieldProps) {
  const { t } = useI18n();
  const inputId = useId();
  const saved = book.lentTo?.trim() ?? "";
  const [draft, setDraft] = useState(saved);

  // The saved name can change elsewhere (another tab, an undo): the field follows it.
  useEffect(() => setDraft(saved), [saved]);

  const commit = (value: string) => {
    const next = value.trim();
    setDraft(next);
    // A failed save puts the saved name back (the page shows the error).
    if (next !== saved) void Promise.resolve(onChange(book.id, next)).catch(() => setDraft(saved));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commit(draft);
    } else if (event.key === "Escape" && draft !== saved) {
      // Escape cancels the typing; it does not close the book window.
      event.preventDefault();
      event.stopPropagation();
      setDraft(saved);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={inputId} className="flex items-center gap-1.5 text-sm font-medium text-slate-600">
        <span aria-hidden="true" className={`h-2 w-2 rounded-full ${saved ? LENT_META.dot : "bg-slate-300"}`} />
        {t("bookDetail.lentTo")}
      </label>
      <input
        id={inputId}
        type="text"
        value={draft}
        maxLength={120}
        autoComplete="off"
        placeholder={t("bookDetail.lentToPlaceholder")}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => commit(draft)}
        onKeyDown={onKeyDown}
        className={`min-w-0 flex-1 rounded-full border px-3 py-1.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 ${
          saved ? "border-rose-200 bg-rose-50/60" : "border-slate-200 bg-white"
        }`}
      />
      {saved && (
        <button
          type="button"
          onClick={() => commit("")}
          className="h-9 rounded-full px-3 text-xs font-medium text-slate-600 hover:bg-slate-50"
        >
          {t("bookDetail.lentReturned")}
        </button>
      )}
    </div>
  );
}
