import { useScrollLock } from "../../hooks/useScrollLock";
import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { displayTitle } from "../../bookTitle";
import { useI18n } from "../../i18n/I18nContext";
import type { Book } from "../../types";
import type { AutoCollection, SeriesTotal } from "../../collections/types";
import { accentForKey } from "./accent";
import { DesignedCover } from "./DesignedCover";
import {
  GROUPING_LABEL,
  KIND_KEY,
  RULE_KEY,
  STATUS_KEY,
  completionOf,
  ownedVolumeCount,
  progressText,
  useEscapeKey,
} from "./indexHelpers";

export interface CollectionPreviewDrawerProps {
  collection: AutoCollection;
  booksById: Map<string, Book>;
  total: SeriesTotal | undefined;
  onClose: () => void;
}

/** Right-hand panel with the member books of an automatic collection. Esc or a backdrop click closes it. */
export function CollectionPreviewDrawer({ collection, booksById, total, onClose }: CollectionPreviewDrawerProps) {
  const { t } = useI18n();
  const closeRef = useRef<HTMLButtonElement>(null);
  useScrollLock();
  useEscapeKey(onClose);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  const accent = accentForKey(collection.id);
  const isSeries = collection.grouping === "series";
  const members = collection.bookIds.map((id) => booksById.get(id)).filter((b): b is Book => Boolean(b));
  const completion = completionOf(ownedVolumeCount(collection.bookIds, booksById), total);
  const progress = progressText(t, collection.grouping, collection.bookIds.length, completion);
  const href = `/collections/${encodeURIComponent(collection.id)}`;

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onMouseDown={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="collections-drawer-title"
        className="relative flex h-full w-full max-w-md flex-col bg-white shadow-2xl"
      >
        <header className="border-b border-slate-200 p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                {t("collections.index.badgeAuto", { grouping: t(GROUPING_LABEL[collection.grouping]) })}
              </span>
              <h2 id="collections-drawer-title" className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
                {collection.name}
              </h2>
              <p className="mt-2 text-sm text-slate-500">
                {t(RULE_KEY[collection.grouping], {
                  count: collection.bookIds.length,
                  kind: t(KIND_KEY[collection.kind]),
                  name: collection.name,
                })}
              </p>
            </div>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label={t("collections.index.close")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xl leading-none text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-violet-200"
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <p className="mt-4 text-sm font-medium text-slate-600">{progress}</p>
        </header>

        <div className="flex-1 overflow-y-auto p-6">
          <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            {t("collections.index.drawerMembers")}
          </h3>
          {members.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">{t("collections.index.drawerEmpty")}</p>
          ) : (
            <ul className="mt-4 space-y-3">
              {members.map((book) => (
                <li key={book.id} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3">
                  <div className="h-16 w-11 shrink-0 overflow-hidden rounded-lg">
                    <DesignedCover book={book} accent={isSeries ? accent : undefined} size="sm" className="h-full w-full" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-900">{displayTitle(book)}</p>
                    <p className="truncate text-xs text-slate-500">
                      {book.volume?.trim() ? `${t("collections.volumeShort", { n: book.volume.trim() })} · ` : ""}
                      {book.author}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                    {t(STATUS_KEY[book.status])}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <footer className="border-t border-slate-200 p-5">
          <Link
            to={href}
            onClick={onClose}
            className="block rounded-full bg-slate-900 px-5 py-2.5 text-center text-sm font-semibold text-white transition hover:bg-slate-700"
          >
            {t("collections.index.drawerOpen")}
          </Link>
        </footer>
      </aside>
    </div>
  );
}
