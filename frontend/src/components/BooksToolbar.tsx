import type { KeyboardEvent, RefObject } from "react";
import { LENT_META, STATUS_META, STATUS_ORDER, statusKey } from "../bookStatus";
import type { MessageKey } from "../i18n";
import { useI18n } from "../i18n/I18nContext";
import type { SortKey, ViewMode } from "../appSettings";
import { BOOK_KINDS } from "../types";
import type { KindFilter, StatusFilter } from "../hooks/useBooksQuery";

export interface BooksToolbarProps {
  search: string;
  searchRef: RefObject<HTMLInputElement>;
  onSearchChange: (text: string) => void;
  onClearSearch: () => void;
  sort: SortKey;
  onSortChange: (sort: SortKey) => void;
  view: ViewMode;
  onViewChange: (view: ViewMode) => void;
  selectionMode: boolean;
  selectionDisabled: boolean;
  onToggleSelection: () => void;
  onScan: () => void;
  onAdd: () => void;
  status: StatusFilter;
  onStatusChange: (status: StatusFilter) => void;
  /** Tab counts: they follow the search and the type, so they add up to what the list can show. */
  statusCounts: Record<StatusFilter, number>;
  kind: KindFilter;
  onKindChange: (kind: KindFilter) => void;
}

const VIEWS: ViewMode[] = ["grid", "list", "shelf"];
const VIEW_LABEL_KEYS = {
  grid: "books.viewGrid",
  list: "books.viewList",
  shelf: "books.viewShelf",
} as const satisfies Record<ViewMode, MessageKey>;

/* Small line icons for the view buttons (the labels stay on aria-label and title). */
function ViewIcon({ mode }: { mode: ViewMode }) {
  const common = { className: "h-4 w-4", fill: "none", stroke: "currentColor", strokeWidth: 2, viewBox: "0 0 24 24", "aria-hidden": true };
  if (mode === "grid") {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </svg>
    );
  }
  if (mode === "list") {
    return (
      <svg {...common} strokeLinecap="round">
        <path d="M9 6h12M9 12h12M9 18h12" />
        <path d="M4 6h.01M4 12h.01M4 18h.01" />
      </svg>
    );
  }
  return (
    <svg {...common} strokeLinejoin="round">
      <path d="M3 21h18" />
      <path d="M5 21V4h4v17M9 21V8h4v13" />
      <path d="m15 21 3-13 3 1-3 12" />
    </svg>
  );
}

export function BooksToolbar(props: BooksToolbarProps) {
  const { t } = useI18n();
  const { search, searchRef, onSearchChange, onClearSearch, sort, onSortChange, view, onViewChange } = props;
  const { selectionMode, selectionDisabled, onToggleSelection, onScan, onAdd } = props;
  const { status, onStatusChange, statusCounts, kind, onKindChange } = props;

  // Escape empties the search box; it does not reach the page (which leaves selection mode on Escape).
  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && search) {
      event.preventDefault();
      event.stopPropagation();
      onClearSearch();
    }
  };

  const viewLabel = (mode: ViewMode) => t(VIEW_LABEL_KEYS[mode]);

  return (
    <div className="rounded-3xl border border-slate-200 bg-slate-50/90 p-2.5 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        {/* The search takes its own line on a phone, and shares the row from the tablet up. */}
        <div className="relative w-full min-w-0 sm:w-auto sm:min-w-[200px] sm:flex-1">
          <svg
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            ref={searchRef}
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder={t("books.searchPlaceholder")}
            aria-label={t("books.searchLabel")}
            className="w-full rounded-full border border-slate-200 bg-white py-2.5 pl-10 pr-11 text-sm outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"
          />
          {search ? (
            <button
              type="button"
              onClick={() => {
                onClearSearch();
                searchRef.current?.focus();
              }}
              aria-label={t("books.clearSearch")}
              title={t("books.clearSearch")}
              className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              ✕
            </button>
          ) : (
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-slate-200 px-1.5 font-mono text-[11px] text-slate-400"
            >
              /
            </kbd>
          )}
        </div>

        {/* Shelves are always ordered by series then volume, like a real bookcase. */}
        {view !== "shelf" && (
          <select
            value={sort}
            onChange={(event) => onSortChange(event.target.value as SortKey)}
            aria-label={t("books.sortLabel")}
            className="min-w-0 flex-1 basis-40 rounded-full border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 outline-none focus:border-indigo-400 sm:flex-none sm:basis-auto"
          >
            <option value="recent">{t("books.sortRecent")}</option>
            <option value="title">{t("books.sortTitle")}</option>
            <option value="author">{t("books.sortAuthor")}</option>
            <option value="rating">{t("books.sortRating")}</option>
            <option value="year">{t("books.sortYear")}</option>
            <option value="series">{t("books.sortSeries")}</option>
          </select>
        )}

        <div className="flex shrink-0 rounded-full border border-slate-200 bg-white p-0.5" role="group" aria-label={t("books.viewLabel")}>
          {VIEWS.map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => onViewChange(mode)}
              aria-pressed={view === mode}
              aria-label={viewLabel(mode)}
              title={viewLabel(mode)}
              className={`flex h-9 w-9 items-center justify-center rounded-full ${
                view === mode ? "bg-slate-900 text-white" : "text-slate-500 hover:bg-slate-100"
              }`}
            >
              <ViewIcon mode={mode} />
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onToggleSelection}
          aria-pressed={selectionMode}
          aria-label={t("books.selectBooks")}
          title={t("books.selectBooks")}
          disabled={selectionDisabled}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border hover:bg-slate-100 disabled:opacity-60 ${
            selectionMode ? "border-indigo-300 bg-indigo-50 text-indigo-700" : "border-slate-200 bg-white text-slate-700"
          }`}
        >
          <svg className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 11l3 3L22 4" />
            <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
          </svg>
        </button>

        <button
          type="button"
          onClick={onScan}
          aria-label={t("books.scanBook")}
          title={t("books.scanBook")}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
        >
          <svg className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M8 9v6M12 9v6M16 9v6" />
          </svg>
        </button>

        <button
          type="button"
          onClick={onAdd}
          className="flex-1 whitespace-nowrap rounded-full bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 sm:flex-none"
        >
          {t("books.addBook")}
        </button>
      </div>

      {/* Status tabs scroll sideways in their own row; on a phone the type chips take the next row. */}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-2 border-t border-dashed border-slate-200 pt-2.5">
        <div className="flex min-w-0 max-w-full flex-1 basis-full items-center gap-0.5 overflow-x-auto sm:basis-auto" role="tablist" aria-label={t("books.statusLabel")}>
          {(["all", ...STATUS_ORDER, "lent"] as const).map((option) => {
            const active = status === option;
            const meta = option === "all" ? null : option === "lent" ? LENT_META : STATUS_META[option];
            const activeTone = meta ? meta.chip : "bg-slate-900 text-white";
            return (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onStatusChange(option)}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-sm transition ${
                  active ? `${activeTone} font-bold` : "font-medium text-slate-600 hover:bg-slate-200/70"
                }`}
              >
                {meta && <span aria-hidden="true" className={`h-2 w-2 rounded-full ${meta.dot}`} />}
                <span>
                  {option === "all" ? t("books.statusAll") : option === "lent" ? t("books.statusLent") : t(statusKey(option))}{" "}
                  <span className={active ? "opacity-70" : "text-slate-400"}>{statusCounts[option]}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:ml-auto" role="group" aria-label={t("books.typeLabel")}>
          {(["all", ...BOOK_KINDS] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={kind === option}
              onClick={() => onKindChange(option)}
              className={`whitespace-nowrap rounded-full border px-3 py-1 text-xs [@media(pointer:coarse)]:py-2 font-semibold transition ${
                kind === option
                  ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              {option === "all" ? t("books.typeAny") : t(`collections.kind.${option}` as const)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
