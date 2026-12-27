import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAutoCollections } from "../hooks/useAutoCollections";
import { useLibraryData } from "../hooks/useLibraryData";
import { useSeriesTotals } from "../hooks/useSeriesTotals";
import { getLocale } from "../i18n";
import { useI18n } from "../i18n/I18nContext";
import {
  GROUPINGS,
  GROUPING_TO_TYPE,
  type AutoCollection,
  type CollectionsKindFilter,
  type CollectionsLayout,
  type CollectionsSort,
  type CollectionsView,
  type Grouping,
  type SeriesQuery,
} from "../collections/types";
import type { Book, Collection } from "../types";
import { LoadError } from "../components/LoadError";
import { useToast } from "../components/Toast";
import { accentForKey } from "../components/collections/accent";
import { ActivityPanel } from "../components/collections/ActivityPanel";
import { AutoCollectionCard } from "../components/collections/AutoCollectionCard";
import { CollectionPreviewDrawer } from "../components/collections/CollectionPreviewDrawer";
import { CollectionsSettingsModal } from "../components/collections/CollectionsSettingsModal";
import { CollectionsToolbar } from "../components/collections/CollectionsToolbar";
import { NewCollectionModal } from "../components/collections/NewCollectionModal";
import { SavedCollectionCard } from "../components/collections/SavedCollectionCard";
import {
  GROUPING_LABEL,
  matchesQuery,
  ownedVolumeCount,
  sortAutoCollections,
  sortSavedCollections,
} from "../components/collections/indexHelpers";

const SECTION_PREVIEW = 3;

/** Title row of one section of the "All" view, with its "Show all" button. */
function Section({
  title,
  count,
  showAllLabel,
  onShowAll,
  children,
}: {
  title: string;
  count: number;
  showAllLabel: string;
  onShowAll: () => void;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-lg font-semibold tracking-tight text-slate-900">
          {title} <span className="text-sm font-normal text-slate-400">{count}</span>
        </h3>
        {count > SECTION_PREVIEW && (
          <button
            type="button"
            onClick={onShowAll}
            className="rounded-full px-3 py-1 text-sm font-semibold text-violet-700 transition hover:bg-violet-50"
          >
            {showAllLabel}
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

export function CollectionsPage() {
  const { t } = useI18n();
  const { books, collections, isLoading, loadError, refreshLibrary, addCollection, deleteCollection } = useLibraryData();
  const toast = useToast();
  const auto = useAutoCollections(books, collections, isLoading || Boolean(loadError));
  const { result, settings, prefs, setPrefs } = auto;

  const [query, setQuery] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const booksById = useMemo(() => new Map(books.map((book): [string, Book] => [book.id, book])), [books]);

  const seriesQueries = useMemo<SeriesQuery[]>(
    () =>
      result.collections
        .filter((collection) => collection.grouping === "series")
        .map((collection) => ({
          id: collection.id,
          name: collection.name,
          kind: collection.kind,
          originalTitle: collection.originalTitle,
        })),
    [result.collections]
  );
  const { totals } = useSeriesTotals(seriesQueries);

  const enabledGroupings = GROUPINGS.filter((grouping) => settings.enabled[grouping]);
  // A view whose grouping was switched off falls back to All.
  const view: CollectionsView =
    prefs.view === "all" || prefs.view === "manual" || settings.enabled[prefs.view] ? prefs.view : "all";
  const sort: CollectionsSort = prefs.sort === "completion" && view !== "series" ? "size" : prefs.sort;
  const layout: CollectionsLayout = prefs.layout;
  const kind: CollectionsKindFilter = prefs.kind ?? "all";
  const searching = query.trim().length > 0;
  const filtering = searching || kind !== "all";
  const locale = getLocale();

  // "/" focuses the search, unless the user is already typing somewhere.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A collection matches the type filter when it holds at least one book of that type.
  const hasKind = useMemo(
    () => (bookIds: string[]) => kind === "all" || bookIds.some((id) => booksById.get(id)?.kind === kind),
    [kind, booksById]
  );
  const autoOfKind = useMemo(
    () => result.collections.filter((collection) => hasKind(collection.bookIds)),
    [result.collections, hasKind]
  );
  const savedOfKind = useMemo(() => collections.filter((collection) => hasKind(collection.bookIds)), [collections, hasKind]);

  const activityRank = useMemo(() => {
    const rank = new Map<string, number>();
    auto.activity.forEach((event, index) => {
      if (!rank.has(event.collectionId)) rank.set(event.collectionId, index);
    });
    return rank;
  }, [auto.activity]);

  const ratioOf = useMemo(
    () => (collection: AutoCollection) => {
      if (collection.grouping !== "series") return -1;
      const total = totals[collection.id]?.total;
      if (!total) return -1;
      return Math.min(1, ownedVolumeCount(collection.bookIds, booksById) / total);
    },
    [totals, booksById]
  );

  const autoInView = useMemo(
    () =>
      autoOfKind.filter(
        (collection) =>
          (view === "all" || collection.grouping === view) &&
          matchesQuery(collection.name, collection.bookIds, booksById, query)
      ),
    [autoOfKind, view, booksById, query]
  );
  const sortedAuto = useMemo(
    () => sortAutoCollections(autoInView, sort, { activityRank, ratioOf, locale }),
    [autoInView, sort, activityRank, ratioOf, locale]
  );

  const savedInView = useMemo(
    () =>
      view === "all" || view === "manual"
        ? savedOfKind.filter((collection) => matchesQuery(collection.name, collection.bookIds, booksById, query))
        : [],
    [savedOfKind, view, booksById, query]
  );
  const sortedSaved = useMemo(() => sortSavedCollections(savedInView, sort, locale), [savedInView, sort, locale]);

  const groupCounts = useMemo(() => {
    const counts = Object.fromEntries(GROUPINGS.map((grouping) => [grouping, 0])) as Record<Grouping, number>;
    for (const collection of autoOfKind) counts[collection.grouping] += 1;
    return counts;
  }, [autoOfKind]);

  const tabs: { view: CollectionsView; count: number }[] = [
    { view: "all", count: autoOfKind.length + savedOfKind.length },
    ...enabledGroupings.map((grouping) => ({ view: grouping, count: groupCounts[grouping] })),
    { view: "manual", count: savedOfKind.length },
  ];

  const stats = useMemo(() => {
    const covered = new Set<string>();
    for (const collection of result.collections) collection.bookIds.forEach((id) => covered.add(id));
    for (const collection of collections) collection.bookIds.forEach((id) => covered.add(id));

    let owned = 0;
    let total = 0;
    for (const collection of result.collections) {
      if (collection.grouping !== "series") continue;
      const known = totals[collection.id]?.total;
      if (!known) continue;
      owned += Math.min(known, ownedVolumeCount(collection.bookIds, booksById));
      total += known;
    }
    return {
      automatic: result.collections.length,
      saved: collections.length,
      covered: covered.size,
      completion: total > 0 ? Math.round((owned / total) * 100) : null,
    };
  }, [result.collections, collections, totals, booksById]);

  const previewCollection = previewId ? auto.findById(previewId) : undefined;
  const visibleCount = autoInView.length + savedInView.length;

  /** Neither window stays open for these two: a failure is said in a message. */
  const saveFailed = (error: unknown) =>
    toast({ tone: "error", message: t("error.saveFailed", { message: error instanceof Error ? error.message : t("error.generic") }) });

  const handleConvert = (collection: AutoCollection) => {
    addCollection({
      id: crypto.randomUUID(),
      name: collection.name,
      description: "",
      accent: accentForKey(collection.id),
      type: GROUPING_TO_TYPE[collection.grouping],
      bookIds: [...collection.bookIds],
    }).catch(saveFailed);
  };

  const handleDelete = (collection: Collection) => {
    if (window.confirm(t("collections.index.deleteConfirm", { name: collection.name }))) {
      deleteCollection(collection.id).catch(saveFailed);
    }
  };

  const gridClass = layout === "grid" ? "grid gap-5 sm:grid-cols-2 xl:grid-cols-3" : "flex flex-col gap-3";

  const renderAuto = (list: AutoCollection[]) =>
    list.map((collection) => (
      <AutoCollectionCard
        key={collection.id}
        collection={collection}
        booksById={booksById}
        total={totals[collection.id]}
        layout={layout}
        onOpen={setPreviewId}
        onTogglePin={auto.togglePin}
        onHide={auto.hide}
        onRename={auto.rename}
        onConvert={handleConvert}
      />
    ));

  const renderSaved = (list: Collection[]) =>
    list.map((collection) => (
      <SavedCollectionCard
        key={collection.id}
        collection={collection}
        booksById={booksById}
        layout={layout}
        onDelete={handleDelete}
      />
    ));

  let content: ReactNode;
  if (isLoading) {
    content = (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-10 text-center text-slate-500">
        {t("collections.index.loading")}
      </div>
    );
  } else if (loadError) {
    content = <LoadError message={loadError} onRetry={() => void refreshLibrary()} />;
  } else if (visibleCount === 0) {
    const message = searching
      ? t("collections.index.noMatch", { query: query.trim() })
      : kind !== "all"
        ? t("collections.index.noKindMatch", { kind: t(`collections.kind.${kind}` as const) })
      : books.length === 0
        ? null
        : view === "manual"
          ? t("collections.index.noSaved")
          : t("collections.index.noViewItems");
    content = (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-10 text-center text-slate-500">
        {message === null ? (
          <>
            <p className="text-lg font-semibold text-slate-800">{t("collections.index.emptyLibraryTitle")}</p>
            <p className="mt-2 text-sm">{t("collections.index.emptyLibraryBody")}</p>
          </>
        ) : (
          <p>{message}</p>
        )}
        {filtering && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              if (kind !== "all") setPrefs({ kind: "all" });
            }}
            className="mt-4 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            {kind !== "all" ? t("collections.index.clearFilters") : t("collections.index.clearSearch")}
          </button>
        )}
      </div>
    );
  } else if (view === "all") {
    const sections: (Grouping | "manual")[] = [...enabledGroupings, "manual"];
    content = (
      <div className="space-y-10">
        {sections.map((group) => {
          if (group === "manual") {
            if (sortedSaved.length === 0) return null;
            return (
              <Section
                key="manual"
                title={t("collections.grouping.manual")}
                count={sortedSaved.length}
                showAllLabel={t("collections.index.showAll", { count: sortedSaved.length })}
                onShowAll={() => setPrefs({ view: "manual" })}
              >
                <div className={gridClass}>{renderSaved(sortedSaved.slice(0, SECTION_PREVIEW))}</div>
              </Section>
            );
          }
          const items = sortedAuto.filter((collection) => collection.grouping === group);
          if (items.length === 0) return null;
          return (
            <Section
              key={group}
              title={t(GROUPING_LABEL[group])}
              count={items.length}
              showAllLabel={t("collections.index.showAll", { count: items.length })}
              onShowAll={() => setPrefs({ view: group })}
            >
              <div className={gridClass}>{renderAuto(items.slice(0, SECTION_PREVIEW))}</div>
            </Section>
          );
        })}
      </div>
    );
  } else if (view === "manual") {
    content = <div className={gridClass}>{renderSaved(sortedSaved)}</div>;
  } else {
    content = <div className={gridClass}>{renderAuto(sortedAuto)}</div>;
  }

  return (
    <div className="space-y-8">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-violet-600">
            {t("collections.index.eyebrow")}
          </p>
          <h2 className="mt-1 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            {t("collections.index.title")}
          </h2>
          <p className="mt-2 text-slate-500">{t("collections.index.subtitle")}</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
          >
            <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
              <circle cx="16" cy="6" r="2" />
              <circle cx="10" cy="12" r="2" />
              <circle cx="16" cy="18" r="2" />
            </svg>
            {t("collections.index.settings")}
          </button>
          <button
            type="button"
            onClick={() => setNewOpen(true)}
            className="inline-flex items-center justify-center rounded-full bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-500"
          >
            {t("collections.index.newCollection")}
          </button>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        {[
          { label: t("collections.index.statAuto"), value: String(stats.automatic) },
          { label: t("collections.index.statSaved"), value: String(stats.saved) },
          { label: t("collections.index.statBooks"), value: String(stats.covered) },
          {
            label: t("collections.index.statCompletion"),
            value: stats.completion === null ? "—" : `${stats.completion}%`,
            hint: stats.completion === null ? t("collections.index.statNone") : undefined,
          },
        ].map((stat) => (
          <div key={stat.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{stat.label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{stat.value}</p>
            {stat.hint && <p className="mt-0.5 text-xs text-slate-400">{stat.hint}</p>}
          </div>
        ))}
      </section>

      <div className="space-y-6">
        <CollectionsToolbar
          view={view}
          tabs={tabs}
          onView={(next) => setPrefs({ view: next })}
          query={query}
          onQuery={setQuery}
          searchRef={searchRef}
          sort={sort}
          onSort={(next) => setPrefs({ sort: next })}
          kind={kind}
          onKind={(next) => setPrefs({ kind: next })}
          showCompletion={view === "series"}
          layout={layout}
          onLayout={(next) => setPrefs({ layout: next })}
        />

        {content}
      </div>

      <ActivityPanel events={auto.activity} onClear={auto.clearActivity} />

      {settingsOpen && (
        <CollectionsSettingsModal
          settings={settings}
          onChange={auto.setSettings}
          hidden={result.hidden}
          onRestore={auto.unhide}
          all={[...result.collections, ...result.hidden]}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {newOpen && <NewCollectionModal onSave={(collection) => addCollection(collection)} onClose={() => setNewOpen(false)} />}

      {previewCollection && (
        <CollectionPreviewDrawer
          collection={previewCollection}
          booksById={booksById}
          total={totals[previewCollection.id]}
          onClose={() => setPreviewId(null)}
        />
      )}
    </div>
  );
}
