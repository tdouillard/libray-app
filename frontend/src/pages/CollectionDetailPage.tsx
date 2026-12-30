import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { GROUPING_TO_TYPE, type SeriesQuery } from "../collections/types";
import { accentForKey } from "../components/collections/accent";
import { AddBooksDrawer } from "../components/collections/AddBooksDrawer";
import { DesignedCover } from "../components/collections/DesignedCover";
import { EditCollectionModal } from "../components/collections/EditCollectionModal";
import { LoadError } from "../components/LoadError";
import { VolumeTracker } from "../components/collections/VolumeTracker";
import { useAutoCollections } from "../hooks/useAutoCollections";
import { useLibraryData } from "../hooks/useLibraryData";
import { useSeriesTotals } from "../hooks/useSeriesTotals";
import type { MessageKey } from "../i18n";
import { useI18n } from "../i18n/I18nContext";
import { isLent } from "../bookStatus";
import { bookVolume } from "../services/autoCollections";
import { foldText } from "../services/bookSearch";
import type { Book, BookKind, BookStatus } from "../types";

/** "lent" is not a status: it keeps the books lent to someone, whatever their status. */
type StatusFilter = "all" | BookStatus | "lent";
type SortKey = "volume" | "title" | "author" | "year" | "rating";
type Layout = "grid" | "list";

const STATUSES: BookStatus[] = ["owned", "reading", "borrowed", "wishlist"];
const SORTS: SortKey[] = ["volume", "title", "author", "year", "rating"];
const EMPTY_IDS: string[] = [];

const STATUS_STYLE: Record<BookStatus, { dot: string; chip: string }> = {
  owned: { dot: "bg-emerald-500", chip: "bg-emerald-100 text-emerald-700" },
  reading: { dot: "bg-sky-500", chip: "bg-sky-100 text-sky-700" },
  borrowed: { dot: "bg-amber-500", chip: "bg-amber-100 text-amber-700" },
  wishlist: { dot: "bg-violet-500", chip: "bg-violet-100 text-violet-700" },
};

const key = (name: string) => name as MessageKey;

/** The URL id is either a saved uuid or an automatic `grouping:key`, possibly percent-encoded. */
function decodeId(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Most frequent value (first one wins a tie). */
function mostCommon<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: T | undefined;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

function compareBooks(sort: SortKey): (a: Book, b: Book) => number {
  const byTitle = (a: Book, b: Book) => a.title.localeCompare(b.title);
  switch (sort) {
    case "title":
      return byTitle;
    case "author":
      return (a, b) => a.author.localeCompare(b.author) || byTitle(a, b);
    case "year":
      return (a, b) => (a.year || 0) - (b.year || 0) || byTitle(a, b);
    case "rating":
      return (a, b) => b.rating - a.rating || byTitle(a, b);
    default:
      return (a, b) => {
        const na = bookVolume(a);
        const nb = bookVolume(b);
        if (na !== null && nb !== null && na !== nb) return na - nb;
        if (na !== null && nb === null) return -1;
        if (na === null && nb !== null) return 1;
        return byTitle(a, b);
      };
  }
}

export function CollectionDetailPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { id: rawId = "" } = useParams();
  const id = decodeId(rawId);

  const lib = useLibraryData();
  const auto = useAutoCollections(lib.books, lib.collections, lib.isLoading || Boolean(lib.loadError));
  const saved = lib.collections.find((collection) => collection.id === id);
  const autoCol = saved ? undefined : auto.findById(id);
  const current = saved ?? autoCol;

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<SortKey>("volume");
  const [layout, setLayout] = useState<Layout>("grid");
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [drawer, setDrawer] = useState<{ open: boolean; query: string }>({ open: false, query: "" });
  const [editOpen, setEditOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const booksById = useMemo(() => new Map<string, Book>(lib.books.map((book) => [book.id, book])), [lib.books]);
  const memberIds = saved?.bookIds ?? autoCol?.bookIds ?? EMPTY_IDS;
  const members = useMemo(
    () =>
      memberIds.flatMap((bookId) => {
        const book = booksById.get(bookId);
        return book ? [book] : [];
      }),
    [memberIds, booksById]
  );

  const isSeries = autoCol?.grouping === "series" || saved?.type === "Series";
  const kind: BookKind = useMemo(() => mostCommon(members.map((book) => book.kind)) ?? "Book", [members]);
  const originalTitle = useMemo(
    () => autoCol?.originalTitle ?? mostCommon(members.map((book) => book.originalTitle).filter(Boolean)),
    [autoCol, members]
  );
  const seriesName = current?.name;
  const seriesQueries: SeriesQuery[] =
    isSeries && seriesName ? [{ id, name: seriesName, kind, originalTitle }] : [];
  const { totals, setManualTotal } = useSeriesTotals(seriesQueries);

  // Another collection opened from the same page: start from a clean view.
  useEffect(() => {
    setQuery("");
    setStatus("all");
    setSelecting(false);
    setPicked(new Set());
    setMenuOpen(false);
    setError(null);
  }, [id]);

  const overlayOpen = drawer.open || editOpen;
  useEffect(() => {
    if (overlayOpen || (!menuOpen && !selecting)) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (menuOpen) setMenuOpen(false);
      else {
        setSelecting(false);
        setPicked(new Set());
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [overlayOpen, menuOpen, selecting]);

  const visible = useMemo(() => {
    const needle = foldText(query);
    const compare = compareBooks(sort);
    return members
      .filter(
        (book) =>
          (status === "all" || (status === "lent" ? isLent(book) : book.status === status)) &&
          (!needle || foldText(`${book.title} ${book.author} ${book.volume} ${book.originalTitle}`).includes(needle))
      )
      .sort(compare);
  }, [members, query, status, sort]);

  if (!current) {
    if (lib.isLoading) {
      return (
        <p role="status" className="mt-10 text-center text-sm text-slate-500">
          {t(key("collections.detail.loading"))}
        </p>
      );
    }
    // Not "not found": the collection may well be there.
    if (lib.loadError) return <LoadError message={lib.loadError} onRetry={() => void lib.refreshLibrary()} />;
    return (
      <section className="mx-auto mt-8 max-w-xl rounded-3xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
        <h1 className="text-xl font-bold">{t(key("collections.detail.notFound.title"))}</h1>
        <p className="mt-2 text-sm text-slate-500">{t(key("collections.detail.notFound.text"))}</p>
        <Link
          to="/collections"
          className="mt-6 inline-flex rounded-full border border-slate-200 px-4 py-2.5 text-sm font-medium hover:bg-slate-50"
        >
          {t(key("collections.detail.backToCollections"))}
        </Link>
      </section>
    );
  }

  // Everything below renders with a current collection.
  const accent = saved?.accent || accentForKey(id);
  // Only series covers take the collection colour; other books keep their own generated cover.
  const coverAccent = isSeries ? accent : undefined;
  const counts: Record<StatusFilter, number> = {
    all: members.length,
    owned: members.filter((book) => book.status === "owned").length,
    reading: members.filter((book) => book.status === "reading").length,
    borrowed: members.filter((book) => book.status === "borrowed").length,
    wishlist: members.filter((book) => book.status === "wishlist").length,
    lent: members.filter(isLent).length,
  };
  const rated = members.filter((book) => book.rating > 0);
  const averageRating = rated.length
    ? (rated.reduce((sum, book) => sum + book.rating, 0) / rated.length).toFixed(1)
    : "–";

  const runAction = async (task: () => Promise<unknown>) => {
    setError(null);
    try {
      await task();
    } catch {
      setError(t(key("error.generic")));
    }
  };

  const removeOne = async (bookId: string) => {
    const title = members.find((book) => book.id === bookId)?.title ?? "";
    if (!window.confirm(t(key("collections.detail.card.removeConfirm"), { title }))) return;
    await runAction(() => lib.removeBooksFromCollection(id, [bookId]));
  };

  const removeSelected = () =>
    runAction(async () => {
      await lib.removeBooksFromCollection(id, [...picked]);
      setPicked(new Set());
      setSelecting(false);
    });

  const deleteCollection = () => {
    setMenuOpen(false);
    if (!saved) return;
    if (!window.confirm(t(key("collections.detail.action.deleteConfirm"), { name: saved.name }))) return;
    void runAction(async () => {
      await lib.deleteCollection(saved.id);
      navigate("/collections");
    });
  };

  const saveAsCollection = () => {
    if (!autoCol) return;
    void runAction(async () => {
      const newId = crypto.randomUUID();
      await lib.addCollection({
        id: newId,
        name: autoCol.name,
        description: "",
        accent: accentForKey(autoCol.id),
        type: GROUPING_TO_TYPE[autoCol.grouping],
        bookIds: [...autoCol.bookIds],
      });
      navigate(`/collections/${newId}`);
    });
  };

  const hideCollection = () => {
    if (!autoCol) return;
    auto.hide(autoCol.id);
    navigate("/collections");
  };

  const togglePick = (bookId: string) => {
    setPicked((previous) => {
      const next = new Set(previous);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };

  const openDrawer = (initialQuery = "") => setDrawer({ open: true, query: initialQuery });
  const closeDrawer = () => setDrawer((previous) => ({ ...previous, open: false }));

  const groupingLabel = autoCol ? t(key(`collections.grouping.${autoCol.grouping}`)) : "";
  const description = saved
    ? saved.description || t(key("collections.detail.description.empty"))
    : autoCol
      ? t(key(`collections.detail.rule.${autoCol.grouping}`), { count: autoCol.bookIds.length, name: autoCol.name })
      : "";
  const badge = saved
    ? t(key("collections.detail.badge.saved"), { type: t(key(`collections.detail.type.${saved.type}`)) })
    : t(key("collections.detail.badge.auto"), { grouping: groupingLabel });
  const seriesTotal = totals[id];
  const canSelect = Boolean(saved);

  const stat = (value: string | number, label: string) => (
    <span key={label} className="rounded-full bg-white/15 px-3 py-1.5 backdrop-blur">
      <b className="font-semibold">{value}</b> <span className="text-white/80">{label}</span>
    </span>
  );

  return (
    <div className="pb-28">
      <nav aria-label={t(key("collections.detail.breadcrumb"))} className="flex items-center gap-2 text-sm text-slate-500">
        <Link
          to="/collections"
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 hover:bg-slate-200/70 hover:text-slate-800"
        >
          {t(key("collections.detail.back"))}
        </Link>
        <span className="text-slate-300">/</span>
        <span className="min-w-0 truncate font-medium text-slate-800" aria-current="page">
          {current.name}
        </span>
      </nav>

      {/* Hero */}
      <section className={`relative mt-4 overflow-hidden rounded-3xl bg-gradient-to-br text-white shadow-xl ${accent}`}>
        <div aria-hidden="true" className="absolute inset-0">
          <div className="absolute inset-0 grid scale-110 grid-cols-3 gap-4 p-6 opacity-40 blur-2xl md:grid-cols-6">
            {members.slice(0, 6).map((book) => (
              <div key={book.id} className="aspect-[2/3] overflow-hidden rounded-lg">
                <DesignedCover book={book} accent={coverAccent} size="lg" />
              </div>
            ))}
          </div>
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/50 to-transparent" />
        </div>

        <div className="relative flex flex-col gap-8 p-6 sm:p-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-xs font-semibold uppercase tracking-wider backdrop-blur">
              {badge}
            </span>
            <h1 className="mt-4 break-words text-3xl font-bold leading-tight tracking-tight sm:text-4xl lg:text-5xl">
              {current.name}
            </h1>
            <p className="mt-3 text-base leading-relaxed text-white/85">{description}</p>
            {autoCol && (
              <p className="mt-2 text-xs text-white/75">{t(key("collections.detail.autoNote"))}</p>
            )}
            <div className="mt-6 flex flex-wrap gap-2 text-sm">
              {stat(members.length, t(key("collections.detail.stat.books")))}
              {stat(counts.owned, t(key("collections.detail.stat.owned")))}
              {stat(counts.reading, t(key("collections.detail.stat.reading")))}
              {stat(counts.borrowed, t(key("collections.detail.stat.borrowed")))}
              {stat(counts.wishlist, t(key("collections.detail.stat.wishlist")))}
              {stat(`★ ${averageRating}`, t(key("collections.detail.stat.avgRating")))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {saved && (
              <>
                <button
                  type="button"
                  onClick={() => openDrawer()}
                  className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-indigo-700 shadow-lg hover:bg-indigo-50"
                >
                  {t(key("collections.detail.action.addBooks"))}
                </button>
                <button
                  type="button"
                  onClick={() => setEditOpen(true)}
                  className="rounded-full border border-white/30 bg-white/15 px-4 py-2.5 text-sm font-semibold backdrop-blur hover:bg-white/25"
                >
                  {t(key("collections.detail.action.edit"))}
                </button>
                <div className="relative">
                  <button
                    type="button"
                    aria-label={t(key("collections.detail.action.more"))}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    onClick={() => setMenuOpen((open) => !open)}
                    className="flex h-10 w-10 items-center justify-center rounded-full border border-white/30 bg-white/15 text-lg backdrop-blur hover:bg-white/25"
                  >
                    ⋯
                  </button>
                  {menuOpen && (
                    <>
                      <div aria-hidden="true" className="fixed inset-0 z-20" onClick={() => setMenuOpen(false)} />
                      <div
                        role="menu"
                        className="absolute right-0 top-12 z-30 w-56 rounded-2xl bg-white p-1.5 text-sm text-slate-700 shadow-xl ring-1 ring-black/5"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={deleteCollection}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-red-600 hover:bg-red-50"
                        >
                          {t(key("collections.detail.action.delete"))}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
            {autoCol && (
              <>
                <button
                  type="button"
                  aria-pressed={autoCol.pinned}
                  onClick={() => auto.togglePin(autoCol.id)}
                  className="rounded-full border border-white/30 bg-white/15 px-4 py-2.5 text-sm font-semibold backdrop-blur hover:bg-white/25"
                >
                  {autoCol.pinned
                    ? t(key("collections.detail.action.unpin"))
                    : t(key("collections.detail.action.pin"))}
                </button>
                <button
                  type="button"
                  onClick={saveAsCollection}
                  className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-indigo-700 shadow-lg hover:bg-indigo-50"
                >
                  {t(key("collections.detail.action.saveAsCollection"))}
                </button>
                <button
                  type="button"
                  onClick={hideCollection}
                  className="rounded-full border border-white/30 bg-white/15 px-4 py-2.5 text-sm font-semibold backdrop-blur hover:bg-white/25"
                >
                  {t(key("collections.detail.action.hide"))}
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {error && (
        <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}

      {isSeries && members.length > 0 && (
        <VolumeTracker
          books={members}
          total={seriesTotal}
          accent={accent}
          onSetTotal={(n) => setManualTotal(id, n)}
          onAddMissing={saved ? () => openDrawer(saved.name) : undefined}
          missingHref={saved ? undefined : "/"}
        />
      )}

      {members.length === 0 ? (
        <section className="mx-auto mt-8 max-w-xl rounded-3xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <svg viewBox="0 0 200 120" className="mx-auto h-32 w-48" aria-hidden="true">
            <rect x="10" y="104" width="180" height="8" rx="3" fill="#cbd5e1" />
            <rect x="30" y="34" width="26" height="70" rx="3" fill="none" stroke="#94a3b8" strokeWidth="2" strokeDasharray="5 4" />
            <rect x="62" y="44" width="26" height="60" rx="3" fill="none" stroke="#94a3b8" strokeWidth="2" strokeDasharray="5 4" />
            <rect x="94" y="26" width="26" height="78" rx="3" fill="none" stroke="#94a3b8" strokeWidth="2" strokeDasharray="5 4" />
            <g transform="translate(136 40) rotate(12)">
              <rect width="40" height="54" rx="4" fill="#c7d2fe" />
              <path d="M8 14h24M8 22h18" stroke="#6366f1" strokeWidth="3" strokeLinecap="round" />
            </g>
            <text x="150" y="28" fontSize="14" fill="#a5b4fc">
              ✦
            </text>
          </svg>
          <h2 className="mt-4 text-xl font-bold">{t(key("collections.detail.empty.title"))}</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm text-slate-500">
            {saved ? t(key("collections.detail.empty.text")) : t(key("collections.detail.empty.autoText"))}
          </p>
          {saved && (
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => openDrawer()}
                className="rounded-full bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow hover:bg-indigo-500"
              >
                {t(key("collections.detail.action.addBooks"))}
              </button>
              <Link
                to="/collections"
                className="rounded-full border border-slate-200 px-4 py-2.5 text-sm font-medium hover:bg-slate-50"
              >
                {t(key("collections.detail.backToCollections"))}
              </Link>
            </div>
          )}
        </section>
      ) : (
        <>
          {/* Toolbar */}
          <div className="mt-6 space-y-3 border-b border-slate-200 pb-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative min-w-[200px] flex-1">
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
                  type="search"
                  aria-label={t(key("collections.detail.toolbar.search"))}
                  placeholder={t(key("collections.detail.toolbar.searchPlaceholder"))}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="w-full rounded-full border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"
                />
              </div>
              <select
                aria-label={t(key("collections.detail.toolbar.sort"))}
                value={sort}
                onChange={(event) => setSort(event.target.value as SortKey)}
                className="rounded-full border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400"
              >
                {SORTS.map((option) => (
                  <option key={option} value={option}>
                    {t(key(`collections.detail.sort.${option}`))}
                  </option>
                ))}
              </select>
              <div role="group" aria-label={t(key("collections.detail.toolbar.view"))} className="flex rounded-full border border-slate-200 bg-white p-0.5">
                {(["grid", "list"] as Layout[]).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={layout === option}
                    onClick={() => setLayout(option)}
                    className={`rounded-full px-3 py-1.5 text-sm transition ${
                      layout === option ? "bg-slate-900 text-white" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {t(key(`collections.detail.view.${option}`))}
                  </button>
                ))}
              </div>
              {canSelect && (
                <button
                  type="button"
                  aria-pressed={selecting}
                  onClick={() => {
                    setSelecting((on) => !on);
                    setPicked(new Set());
                  }}
                  className={`rounded-full border px-4 py-2.5 text-sm font-medium transition ${
                    selecting
                      ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {selecting ? t(key("collections.detail.select.done")) : t(key("collections.detail.select.start"))}
                </button>
              )}
            </div>

            <div role="group" aria-label={t(key("collections.detail.toolbar.filterLabel"))} className="flex flex-wrap items-center gap-1">
              {(["all", ...STATUSES, "lent"] as StatusFilter[]).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={status === option}
                  onClick={() => setStatus(option)}
                  className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
                    status === option ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200/70"
                  }`}
                >
                  {t(key(`collections.detail.status.${option}`))}{" "}
                  <span className={status === option ? "text-slate-300" : "text-slate-400"}>{counts[option]}</span>
                </button>
              ))}
            </div>
          </div>

          <p aria-live="polite" className="mt-5 text-sm text-slate-500">
            {t(key("collections.detail.summary"), { shown: visible.length, total: members.length })}
          </p>

          {visible.length === 0 ? (
            <div className="mt-4 rounded-3xl border border-dashed border-slate-300 bg-white p-14 text-center">
              <p className="text-lg font-semibold">{t(key("collections.detail.noMatch.title"))}</p>
              <p className="mt-1 text-sm text-slate-500">{t(key("collections.detail.noMatch.text"))}</p>
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setStatus("all");
                }}
                className="mt-4 rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
              >
                {t(key("collections.detail.noMatch.clear"))}
              </button>
            </div>
          ) : layout === "grid" ? (
            <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
              {visible.map((book) => (
                <BookCard
                  key={book.id}
                  book={book}
                  accent={coverAccent}
                  selectable={selecting}
                  selected={picked.has(book.id)}
                  onToggle={() => togglePick(book.id)}
                  removable={canSelect && !selecting}
                  onRemove={() => void removeOne(book.id)}
                />
              ))}
            </ul>
          ) : (
            <ul className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white">
              {visible.map((book) => (
                <BookRow
                  key={book.id}
                  book={book}
                  accent={coverAccent}
                  selectable={selecting}
                  selected={picked.has(book.id)}
                  onToggle={() => togglePick(book.id)}
                  removable={canSelect && !selecting}
                  onRemove={() => void removeOne(book.id)}
                />
              ))}
            </ul>
          )}
        </>
      )}

      {selecting && saved && (
        <div className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-2xl bg-slate-900 px-3 py-2 text-white shadow-2xl">
          <span className="px-2 text-sm font-semibold">
            {t(key("collections.detail.bulk.selected"), { n: picked.size })}
          </span>
          <button
            type="button"
            onClick={() => void removeSelected()}
            disabled={picked.size === 0}
            className="rounded-full px-3 py-1.5 text-sm text-red-300 hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t(key("collections.detail.bulk.remove"), { n: picked.size })}
          </button>
          <button
            type="button"
            aria-label={t(key("collections.detail.bulk.clear"))}
            onClick={() => setPicked(new Set())}
            className="rounded-full px-2 py-1.5 text-sm text-slate-400 hover:text-white"
          >
            ✕
          </button>
        </div>
      )}

      {saved && (
        <>
          <AddBooksDrawer
            open={drawer.open}
            onClose={closeDrawer}
            books={lib.books}
            memberIds={saved.bookIds}
            initialQuery={drawer.query}
            collectionName={saved.name}
            onAdd={(ids) => lib.addBooksToCollection(saved.id, ids)}
          />
          <EditCollectionModal
            open={editOpen}
            onClose={() => setEditOpen(false)}
            collection={saved}
            onSave={(updates) => lib.updateCollection(saved.id, updates)}
          />
        </>
      )}
    </div>
  );
}

interface BookItemProps {
  book: Book;
  /** Gradient classes for series covers; undefined keeps the book's own generated cover. */
  accent: string | undefined;
  selectable: boolean;
  selected: boolean;
  onToggle: () => void;
  removable: boolean;
  onRemove: () => void;
}

/** Grid card: cover, title, volume, author, status and rating. */
function BookCard({ book, accent, selectable, selected, onToggle, removable, onRemove }: BookItemProps) {
  const { t } = useI18n();
  const style = STATUS_STYLE[book.status];
  const statusLabel = t(key(`collections.detail.status.${book.status}`));
  const kindLabel = t(key(`collections.kind.${book.kind}`));
  return (
    <li className="group relative select-none">
      <div
        className={`relative aspect-[2/3] overflow-hidden rounded-xl shadow-md transition duration-200 group-hover:-translate-y-1 group-hover:shadow-xl ${
          selected ? "ring-4 ring-indigo-400" : "ring-1 ring-black/5"
        }`}
      >
        <DesignedCover book={book} accent={accent} />
        {!book.volume && (
          <span className="absolute bottom-2 left-2 rounded-full bg-slate-950/75 px-2 py-0.5 text-[11px] font-semibold text-white">
            {kindLabel}
          </span>
        )}
        {selectable && (
          <button
            type="button"
            aria-pressed={selected}
            aria-label={t(key("collections.detail.card.select"), { title: book.title })}
            onClick={onToggle}
            className="absolute inset-0 z-10"
          >
            <span
              aria-hidden="true"
              className={`absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-md border-2 text-xs font-bold ${
                selected ? "border-indigo-600 bg-indigo-600 text-white" : "border-white bg-white/90 text-transparent"
              }`}
            >
              ✓
            </span>
          </button>
        )}
        {removable && (
          <button
            type="button"
            onClick={onRemove}
            title={t(key("collections.detail.card.remove"), { title: book.title })}
            aria-label={t(key("collections.detail.card.remove"), { title: book.title })}
            className="absolute right-2 top-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-slate-600 opacity-0 [@media(hover:none)]:opacity-100 shadow transition hover:bg-red-600 hover:text-white focus-visible:opacity-100 group-hover:opacity-100"
          >
            ✕
          </button>
        )}
      </div>
      <p className="mt-2 line-clamp-2 text-sm font-semibold leading-snug">
        {book.title}
        {book.volume && (
          <span className="font-normal text-slate-500"> {t(key("collections.volumeShort"), { n: book.volume })}</span>
        )}
      </p>
      <p className="truncate text-xs text-slate-500">{book.author}</p>
      {isLent(book) && (
        <p className="truncate text-xs font-medium text-rose-600">{t("bookList.lentTo", { name: book.lentTo?.trim() ?? "" })}</p>
      )}
      <div className="mt-1.5 flex items-center justify-between text-xs">
        <span className="flex items-center gap-1.5 text-slate-600">
          <span className={`h-2 w-2 rounded-full ${style.dot}`} />
          {statusLabel}
        </span>
        {book.rating > 0 ? (
          <span className="text-amber-500">★ {book.rating.toFixed(1)}</span>
        ) : (
          <span className="text-slate-400">{t(key("collections.detail.card.unrated"))}</span>
        )}
      </div>
    </li>
  );
}

/** List row: cover, title and author, then volume, year, status and rating. */
function BookRow({ book, accent, selectable, selected, onToggle, removable, onRemove }: BookItemProps) {
  const { t } = useI18n();
  const style = STATUS_STYLE[book.status];
  const volume = book.volume
    ? t(key("collections.volumeShort"), { n: book.volume })
    : t(key(`collections.kind.${book.kind}`));
  return (
    <li
      className={`flex items-center gap-4 border-b border-slate-100 px-4 py-3 last:border-0 hover:bg-slate-50 ${
        selected ? "bg-indigo-50/60" : ""
      }`}
    >
      {selectable && (
        <button
          type="button"
          aria-pressed={selected}
          aria-label={t(key("collections.detail.card.select"), { title: book.title })}
          onClick={onToggle}
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 text-xs font-bold ${
            selected ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 bg-white text-transparent"
          }`}
        >
          ✓
        </button>
      )}
      <div className="h-16 w-11 shrink-0 overflow-hidden rounded-md shadow ring-1 ring-black/5">
        <DesignedCover book={book} accent={accent} size="sm" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{book.title}</p>
        <p className="truncate text-sm text-slate-500">{book.author}</p>
        {isLent(book) && (
          <p className="truncate text-xs font-medium text-rose-600">{t("bookList.lentTo", { name: book.lentTo?.trim() ?? "" })}</p>
        )}
      </div>
      <span className="hidden w-16 text-xs font-semibold text-slate-500 sm:block">{volume}</span>
      <span className="hidden w-12 text-sm text-slate-500 md:block">{book.year || ""}</span>
      <span className={`hidden rounded-full px-2.5 py-1 text-[11px] font-semibold sm:inline-block ${style.chip}`}>
        {t(key(`collections.detail.status.${book.status}`))}
      </span>
      <span className="w-16 text-right text-sm text-slate-600">
        {book.rating > 0 ? `★ ${book.rating.toFixed(1)}` : "–"}
      </span>
      {removable && (
        <button
          type="button"
          onClick={onRemove}
          title={t(key("collections.detail.card.remove"), { title: book.title })}
          aria-label={t(key("collections.detail.card.remove"), { title: book.title })}
          className="rounded-full p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
        >
          ✕
        </button>
      )}
    </li>
  );
}
