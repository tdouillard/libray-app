import { useI18n } from "../../i18n/I18nContext";
import type { Book } from "../../types";
import type { AutoCollection, CollectionsLayout, SeriesTotal } from "../../collections/types";
import { accentForKey } from "./accent";
import { CoverMosaic } from "./CoverMosaic";
import { DesignedCover } from "./DesignedCover";
import { CollectionMenu, type CollectionMenuItem } from "./CollectionMenu";
import {
  GROUPING_LABEL,
  KIND_KEY,
  RULE_KEY,
  completionOf,
  ownedVolumeCount,
  progressText,
} from "./indexHelpers";

export interface AutoCollectionCardProps {
  collection: AutoCollection;
  booksById: Map<string, Book>;
  total: SeriesTotal | undefined;
  layout: CollectionsLayout;
  onOpen: (id: string) => void;
  onTogglePin: (id: string) => void;
  onHide: (id: string) => void;
  onRename: (id: string, name: string | null) => void;
  onConvert: (collection: AutoCollection) => void;
}

function PinIcon() {
  return (
    <svg aria-hidden="true" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
      <path d="M12 17v5" />
      <path d="M9 3h6l-1 6 3 3H7l3-3-1-6Z" />
    </svg>
  );
}

/** One automatic collection: a card in grid layout, a compact row in list layout. */
export function AutoCollectionCard({
  collection,
  booksById,
  total,
  layout,
  onOpen,
  onTogglePin,
  onHide,
  onRename,
  onConvert,
}: AutoCollectionCardProps) {
  const { t } = useI18n();
  const accent = accentForKey(collection.id);
  const isSeries = collection.grouping === "series";
  const members = collection.bookIds.map((id) => booksById.get(id)).filter((b): b is Book => Boolean(b));
  const completion = completionOf(ownedVolumeCount(collection.bookIds, booksById), total);
  const percent = completion.ratio === null ? null : Math.round(completion.ratio * 100);
  const progress = progressText(t, collection.grouping, collection.bookIds.length, completion);
  const grouping = t(GROUPING_LABEL[collection.grouping]);
  const rule = t(RULE_KEY[collection.grouping], {
    count: collection.bookIds.length,
    kind: t(KIND_KEY[collection.kind]),
    name: collection.name,
  });
  const menuItems: CollectionMenuItem[] = [
    {
      key: "pin",
      label: collection.pinned ? t("collections.index.menuUnpin") : t("collections.index.menuPin"),
      onSelect: () => onTogglePin(collection.id),
    },
    { key: "hide", label: t("collections.index.menuHide"), onSelect: () => onHide(collection.id) },
    { key: "convert", label: t("collections.index.menuConvert"), onSelect: () => onConvert(collection) },
  ];
  const menu = (
    <CollectionMenu
      label={t("collections.index.menuFor", { name: collection.name })}
      items={menuItems}
      currentName={collection.name}
      onRename={(name) => onRename(collection.id, name)}
    />
  );
  const spellings =
    collection.variants.length > 1
      ? t("collections.index.spellings", { count: collection.variants.length })
      : null;

  const bar =
    percent === null ? null : (
      <div
        role="progressbar"
        aria-label={progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 overflow-hidden rounded-full bg-slate-100"
      >
        <div className={`h-full rounded-full bg-gradient-to-r ${accent}`} style={{ width: `${percent}%` }} />
      </div>
    );

  if (layout === "list") {
    return (
      <article className="relative rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md">
        {menu}
        <button
          type="button"
          onClick={() => onOpen(collection.id)}
          className="flex w-full items-center gap-4 rounded-2xl p-3 pr-14 text-left focus:outline-none focus-visible:ring-4 focus-visible:ring-violet-200"
        >
          <div className="flex shrink-0 -space-x-2">
            {members.slice(0, 3).map((book) => (
              <div key={book.id} className="h-12 w-9 overflow-hidden rounded-md ring-2 ring-white">
                <DesignedCover book={book} accent={isSeries ? accent : undefined} size="sm" className="h-full w-full" />
              </div>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="truncate font-semibold text-slate-900">{collection.name}</span>
              {collection.pinned && (
                <span className="flex items-center gap-1 text-xs font-medium text-slate-500">
                  <PinIcon />
                  <span className="sr-only">{t("collections.index.pinned")}</span>
                </span>
              )}
            </span>
            <span className="mt-0.5 block truncate text-xs text-slate-500">
              {t("collections.index.badgeAuto", { grouping })} · {rule}
            </span>
          </div>
          <div className="hidden w-48 shrink-0 space-y-1.5 sm:block">
            {bar}
            <span className="block text-xs font-medium text-slate-500">{progress}</span>
          </div>
          <span aria-hidden="true" className="shrink-0 text-lg text-slate-300">
            ›
          </span>
        </button>
      </article>
    );
  }

  return (
    <article className="relative flex flex-col rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
      {menu}
      <button
        type="button"
        onClick={() => onOpen(collection.id)}
        className="flex flex-1 flex-col overflow-hidden rounded-2xl text-left focus:outline-none focus-visible:ring-4 focus-visible:ring-violet-200"
      >
        <div className="relative">
          <CoverMosaic books={members.slice(0, 4)} accent={accent} tintCovers={isSeries} className="h-36 w-full" />
          {collection.pinned && (
            <span className="absolute bottom-3 left-3 flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-1 text-xs font-semibold text-slate-700 shadow-sm">
              <PinIcon />
              {t("collections.index.pinned")}
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-2 p-5">
          <span className="w-fit rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
            {t("collections.index.badgeAuto", { grouping })}
          </span>
          <span className="truncate text-lg font-semibold text-slate-900">{collection.name}</span>
          <span className="line-clamp-2 text-sm text-slate-500">{rule}</span>
          {spellings && (
            <span
              title={t("collections.index.spellingsTitle", { list: collection.variants.join(", ") })}
              className="text-xs text-slate-400"
            >
              {spellings}
            </span>
          )}
          <div className="mt-auto space-y-2 pt-2">
            {bar}
            <span className="block text-xs font-medium text-slate-500">{progress}</span>
          </div>
        </div>
      </button>
    </article>
  );
}
