import { useState } from "react";
import { useI18n } from "../i18n/I18nContext";
import type { Book, Collection } from "../types";

interface BookCollectionsProps {
  book: Book;
  collections: Collection[];
  /** Given: the block always shows, with a select to add the book to another saved collection. */
  onAdd?: (bookId: string, collectionId: string) => Promise<void>;
  onRemove?: (bookId: string, collectionId: string) => Promise<void>;
}

/** The saved collections the book is in, and the ones it can still be added to. */
export function BookCollections({ book, collections, onAdd, onRemove }: BookCollectionsProps) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inside = collections.filter((collection) => book.collectionIds.includes(collection.id));
  const outside = collections.filter((collection) => !book.collectionIds.includes(collection.id));

  if (!onAdd && inside.length === 0) return null;

  // One change at a time: the controls are disabled while it is saved. A rejection is shown here, in place.
  const change = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(t("error.saveFailed", { message: failure instanceof Error ? failure.message : t("error.generic") }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">{t("bookDetail.collections")}</p>
      {inside.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {inside.map((collection) => (
            <span
              key={collection.id}
              className={`inline-flex h-9 items-center gap-1 rounded-full bg-indigo-50 pl-3 text-xs font-medium text-indigo-700 ${
                onRemove ? "pr-0.5" : "pr-3"
              }`}
            >
              {collection.name}
              {onRemove && (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={t("bookDetail.removeFrom", { name: collection.name })}
                  onClick={() => void change(() => onRemove(book.id, collection.id))}
                  className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-indigo-100 disabled:opacity-60"
                >
                  <span aria-hidden="true">✕</span>
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {onAdd && outside.length > 0 && (
        <select
          aria-label={t("bookDetail.addToCollection")}
          value=""
          disabled={busy}
          onChange={(event) => {
            const collectionId = event.target.value;
            if (collectionId) void change(() => onAdd(book.id, collectionId));
          }}
          className="mt-2 h-9 max-w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:opacity-60"
        >
          <option value="">{t("bookDetail.addToCollection")}</option>
          {outside.map((collection) => (
            <option key={collection.id} value={collection.id}>
              {collection.name}
            </option>
          ))}
        </select>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
