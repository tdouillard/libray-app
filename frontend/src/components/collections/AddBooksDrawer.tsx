import { useScrollLock } from "../../hooks/useScrollLock";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { MessageKey } from "../../i18n";
import { useI18n } from "../../i18n/I18nContext";
import type { Book } from "../../types";
import { DesignedCover } from "./DesignedCover";

const key = (name: string) => name as MessageKey;

/** Lower-case, accent-free, punctuation-free text for matching. */
export function foldText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[.'’\-_]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface AddBooksDrawerProps {
  open: boolean;
  onClose: () => void;
  /** The whole library. */
  books: Book[];
  /** Books already in the collection: shown greyed out and checked. */
  memberIds: string[];
  /** Pre-fills the search (e.g. the series name when adding a missing volume). */
  initialQuery?: string;
  collectionName: string;
  /** Adds the picked ids. Throwing keeps the drawer open and shows an error. */
  onAdd: (ids: string[]) => Promise<void>;
}

/** Right-hand slide-over to pick books from the whole library and add them to a collection. */
export function AddBooksDrawer({
  open,
  onClose,
  books,
  memberIds,
  initialQuery = "",
  collectionName,
  onAdd,
}: AddBooksDrawerProps) {
  const { t } = useI18n();
  const titleId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialQuery);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const members = useMemo(() => new Set(memberIds), [memberIds]);

  // Each opening starts fresh, pre-filtered by initialQuery.
  useScrollLock();
  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setPicked(new Set());
    setError(null);
    const timer = window.setTimeout(() => searchRef.current?.focus(), 50);
    return () => window.clearTimeout(timer);
  }, [open, initialQuery]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const visible = useMemo(() => {
    const needle = foldText(query);
    return books
      .filter((book) => !needle || foldText(`${book.title} ${book.author} ${book.volume} ${book.originalTitle}`).includes(needle))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [books, query]);

  if (!open) return null;

  const toggle = (id: string) => {
    setPicked((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const count = picked.size;

  const submit = async () => {
    if (count === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd([...picked]);
      onClose();
    } catch {
      setError(t(key("error.generic")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        className="absolute right-0 top-0 flex h-full w-full flex-col bg-white shadow-2xl sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-5">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
              {t(key("collections.detail.drawer.kicker"))}
            </p>
            <h2 id={titleId} className="mt-1 truncate text-xl font-bold">
              {t(key("collections.detail.drawer.title"), { name: collectionName })}
            </h2>
            <p className="text-sm text-slate-500">
              {t(key("collections.detail.drawer.sub"), { count: books.length })}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(key("collections.detail.close"))}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            ✕
          </button>
        </div>

        <div className="border-b border-slate-200 p-4">
          <div className="relative">
            <svg
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              ref={searchRef}
              type="search"
              aria-label={t(key("collections.detail.drawer.searchLabel"))}
              placeholder={t(key("collections.detail.drawer.search"))}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="w-full rounded-full border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {visible.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500">
              {t(key("collections.detail.drawer.none"), { query })}
            </p>
          ) : (
            <ul className="space-y-1">
              {visible.map((book) => {
                const isMember = members.has(book.id);
                const volume = book.volume
                  ? t(key("collections.volumeShort"), { n: book.volume })
                  : t(key(`collections.kind.${book.kind}`));
                return (
                  <li key={book.id}>
                    <label
                      className={`flex items-center gap-3 rounded-2xl p-2.5 transition ${
                        isMember ? "opacity-60" : "cursor-pointer hover:bg-slate-50"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="h-5 w-5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-400"
                        checked={isMember || picked.has(book.id)}
                        disabled={isMember}
                        onChange={() => toggle(book.id)}
                      />
                      <div className="h-14 w-10 shrink-0 overflow-hidden rounded-md shadow ring-1 ring-black/5">
                        <DesignedCover book={book} size="sm" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{book.title}</p>
                        <p className="truncate text-xs text-slate-500">
                          {book.author} · {volume}
                        </p>
                      </div>
                      {isMember ? (
                        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                          {t(key("collections.detail.drawer.inCollection"))}
                        </span>
                      ) : (
                        <span className="shrink-0 text-xs text-slate-400">{book.year || ""}</span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {error && (
          <p role="alert" className="mx-4 mb-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-slate-200 p-4">
          <span className="text-xs text-slate-500">{t(key("collections.detail.drawer.hint"))}</span>
          <button
            type="button"
            onClick={submit}
            disabled={count === 0 || busy}
            className="shrink-0 rounded-full bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow hover:bg-indigo-500 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {count === 1
              ? t(key("collections.detail.drawer.addOne"))
              : t(key("collections.detail.drawer.addMany"), { n: count })}
          </button>
        </div>
      </aside>
    </div>
  );
}
