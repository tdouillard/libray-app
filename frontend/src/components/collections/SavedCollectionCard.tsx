import { Link } from "react-router-dom";
import { useI18n } from "../../i18n/I18nContext";
import type { Book, Collection } from "../../types";
import type { CollectionsLayout } from "../../collections/types";
import { CoverMosaic } from "./CoverMosaic";
import { DesignedCover } from "./DesignedCover";
import { CollectionMenu } from "./CollectionMenu";
import { TYPE_KEY, bookCountText } from "./indexHelpers";

export interface SavedCollectionCardProps {
  collection: Collection;
  booksById: Map<string, Book>;
  layout: CollectionsLayout;
  onDelete: (collection: Collection) => void;
}

/** A saved (manual) collection. Opens its own page. */
export function SavedCollectionCard({ collection, booksById, layout, onDelete }: SavedCollectionCardProps) {
  const { t } = useI18n();
  const members = collection.bookIds.map((id) => booksById.get(id)).filter((b): b is Book => Boolean(b));
  const href = `/collections/${encodeURIComponent(collection.id)}`;
  const count = bookCountText(t, collection.bookIds.length);
  const menu = (
    <CollectionMenu
      label={t("collections.index.menuFor", { name: collection.name })}
      items={[
        {
          key: "delete",
          label: t("collections.index.menuDelete"),
          danger: true,
          onSelect: () => onDelete(collection),
        },
      ]}
    />
  );

  if (layout === "list") {
    return (
      <article className="relative rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md">
        {menu}
        <Link
          to={href}
          className="flex items-center gap-4 rounded-2xl p-3 pr-14 focus:outline-none focus-visible:ring-4 focus-visible:ring-violet-200"
        >
          <div className="flex shrink-0 -space-x-2">
            {members.slice(0, 3).map((book) => (
              <div key={book.id} className="h-12 w-9 overflow-hidden rounded-md ring-2 ring-white">
                <DesignedCover book={book} size="sm" className="h-full w-full" />
              </div>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <span className="block truncate font-semibold text-slate-900">{collection.name}</span>
            <span className="mt-0.5 block truncate text-xs text-slate-500">
              {t(TYPE_KEY[collection.type])}
              {collection.description ? ` · ${collection.description}` : ""}
            </span>
          </div>
          <span className="shrink-0 text-xs font-medium text-slate-500">{count}</span>
          <span aria-hidden="true" className="shrink-0 text-lg text-slate-300">
            ›
          </span>
        </Link>
      </article>
    );
  }

  return (
    <article className="relative flex flex-col rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
      {menu}
      <Link
        to={href}
        className="flex flex-1 flex-col overflow-hidden rounded-2xl focus:outline-none focus-visible:ring-4 focus-visible:ring-violet-200"
      >
        <CoverMosaic books={members.slice(0, 4)} accent={collection.accent} className="h-36 w-full" />
        <div className="flex flex-1 flex-col gap-2 p-5">
          <span className="w-fit rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
            {t(TYPE_KEY[collection.type])}
          </span>
          <span className="truncate text-lg font-semibold text-slate-900">{collection.name}</span>
          {collection.description && (
            <span className="line-clamp-2 text-sm text-slate-500">{collection.description}</span>
          )}
          <span className="mt-auto pt-2 text-xs font-medium text-slate-500">{count}</span>
        </div>
      </Link>
    </article>
  );
}
