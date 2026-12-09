import type { RefObject } from "react";
import { useI18n } from "../../i18n/I18nContext";
import type { CollectionsKindFilter, CollectionsLayout, CollectionsSort, CollectionsView } from "../../collections/types";
import { viewLabelKey } from "./indexHelpers";

export interface CollectionsToolbarProps {
  view: CollectionsView;
  tabs: { view: CollectionsView; count: number }[];
  onView: (view: CollectionsView) => void;
  query: string;
  onQuery: (query: string) => void;
  searchRef: RefObject<HTMLInputElement>;
  sort: CollectionsSort;
  onSort: (sort: CollectionsSort) => void;
  /** Book type filter (Book / BD / Manga). */
  kind: CollectionsKindFilter;
  onKind: (kind: CollectionsKindFilter) => void;
  /** The "Completion" sort only makes sense for the Series view. */
  showCompletion: boolean;
  layout: CollectionsLayout;
  onLayout: (layout: CollectionsLayout) => void;
}

const TOOLBAR_BUTTON =
  "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition focus:outline-none focus-visible:ring-4 focus-visible:ring-violet-200";

/** Sticky bar above the collections: view tabs, search, sort and layout. */
export function CollectionsToolbar({
  view,
  tabs,
  onView,
  query,
  onQuery,
  searchRef,
  sort,
  onSort,
  kind,
  onKind,
  showCompletion,
  layout,
  onLayout,
}: CollectionsToolbarProps) {
  const { t } = useI18n();

  return (
    <div className="sticky top-0 z-20 -mx-4 border-b border-slate-200 bg-slate-50/90 px-4 pb-3 pt-4 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
      <div
        role="group"
        aria-label={t("collections.index.viewsLabel")}
        className="no-scrollbar inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-white p-1 ring-1 ring-slate-200"
      >
        {tabs.map((tab) => {
          const active = tab.view === view;
          return (
            <button
              key={tab.view}
              type="button"
              aria-pressed={active}
              onClick={() => onView(tab.view)}
              className={`${TOOLBAR_BUTTON} ${
                active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <span>{t(viewLabelKey(tab.view))}</span>
              <span className={`tabular-nums text-xs ${active ? "text-slate-300" : "text-slate-400"}`}>{tab.count}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            viewBox="0 0 24 24"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            ref={searchRef}
            type="search"
            aria-label={t("collections.index.searchLabel")}
            placeholder={t("collections.index.searchPlaceholder")}
            autoComplete="off"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            className="w-full rounded-full border border-slate-200 bg-white py-2.5 pl-10 pr-12 text-sm outline-none transition focus:border-violet-400 focus:ring-4 focus:ring-violet-100"
          />
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 rounded-md border border-slate-200 bg-slate-50 px-1.5 text-xs text-slate-400"
          >
            /
          </kbd>
        </div>

        <div role="group" aria-label={t("collections.index.kindLabel")} className="flex rounded-full border border-slate-200 bg-white p-0.5">
          {(["all", "Book", "BD", "Manga"] as const).map((option) => {
            const active = kind === option;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={active}
                onClick={() => onKind(option)}
                className={`rounded-full px-3 py-1.5 text-sm transition ${
                  active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {option === "all" ? t("collections.index.kindAll") : t(`collections.kind.${option}` as const)}
              </button>
            );
          })}
        </div>

        <label className="sr-only" htmlFor="collections-sort">
          {t("collections.index.sortLabel")}
        </label>
        <select
          id="collections-sort"
          value={sort}
          onChange={(event) => onSort(event.target.value as CollectionsSort)}
          className="rounded-full border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-violet-400"
        >
          <option value="recent">{t("collections.index.sortRecent")}</option>
          <option value="name">{t("collections.index.sortName")}</option>
          <option value="size">{t("collections.index.sortSize")}</option>
          {showCompletion && <option value="completion">{t("collections.index.sortCompletion")}</option>}
        </select>

        <div role="group" aria-label={t("collections.index.layoutLabel")} className="flex rounded-full border border-slate-200 bg-white p-0.5">
          {(["grid", "list"] as const).map((option) => {
            const active = layout === option;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={active}
                onClick={() => onLayout(option)}
                className={`rounded-full px-3 py-1.5 text-sm transition ${
                  active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {option === "grid" ? t("collections.index.layoutGrid") : t("collections.index.layoutList")}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
