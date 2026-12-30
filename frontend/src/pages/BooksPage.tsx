import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AddBookDrawer } from "../components/AddBookDrawer";
import { BookCard } from "../components/BookCard";
import { BookDetailModal } from "../components/BookDetailModal";
import { BookRow } from "../components/BookRow";
import { BooksToolbar } from "../components/BooksToolbar";
import { LoadError } from "../components/LoadError";
import { SelectionPanel } from "../components/SelectionPanel";
import { ShelfView } from "../components/ShelfView";
import { useToast } from "../components/Toast";
import { updateAppSetting, useAppSettings, type ViewMode } from "../appSettings";
import { getLocale, type MessageKey } from "../i18n";
import { useI18n } from "../i18n/I18nContext";
import { matchesStatus, useBooksQuery, type StatusFilter } from "../hooks/useBooksQuery";
import { isLent } from "../bookStatus";
import { useLibraryData, type DeletedBooks } from "../hooks/useLibraryData";
import { useMetadataRefresh } from "../hooks/useMetadataRefresh";
import { matchesBook } from "../services/bookSearch";
import { sortBooks } from "../services/bookSort";
import type { Book, BookStatus } from "../types";

/* Books shown at first; more as the user nears the end of the list (a big library stays fast). */
const PAGE_SIZE = 120;

const UPDATED_KEYS = ["books.updatedOne", "books.updatedMany"] as const;
const REMOVED_KEYS = ["books.removedOne", "books.removedMany"] as const;
const COLLECTION_KEYS = ["books.collectionOne", "books.collectionMany"] as const;

/* Browsers without IntersectionObserver get a "Show more" button instead of the scroll trigger. */
const canObserve = () => typeof IntersectionObserver !== "undefined";

export function BooksPage() {
  const { t } = useI18n();
  const toast = useToast();
  const {
    books: bookList,
    collections,
    isLoading,
    loadError,
    refreshLibrary,
    addBook,
    updateBook,
    updateBooks,
    deleteBooks,
    restoreBooks,
    addBooksToCollection,
    removeBooksFromCollection,
  } = useLibraryData();
  // The library's settings (settings page): the view and the sort the page opens with.
  const settings = useAppSettings();
  const query = useBooksQuery(settings.defaultSort);
  const { search, status, kind, sort, bookId } = query;
  const view = settings.defaultView;
  const locale = getLocale();

  const [adding, setAdding] = useState<null | "form" | "scan">(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const showError = useCallback(
    (error: unknown) => {
      const message = error instanceof Error && error.message ? error.message : t("error.generic");
      toast({ tone: "error", message: t("error.saveFailed", { message }) });
    },
    [t, toast]
  );

  // A failed refresh write is shown too (the refresh itself goes on with the next book).
  const saveRefreshed = useCallback(
    async (id: string, updates: Partial<Book>) => {
      try {
        await updateBook(id, updates);
      } catch (error) {
        showError(error);
        throw error;
      }
    },
    [updateBook, showError]
  );
  const { progress, refreshMany, cancel, dismiss, refreshOne } = useMetadataRefresh(saveRefreshed);
  const refreshRunning = progress?.running === true;

  const countMessage = (count: number, keys: readonly [MessageKey, MessageKey]) =>
    t(count === 1 ? keys[0] : keys[1], { n: count });

  const exitSelection = useCallback(() => {
    setSelectionMode(false);
    setCheckedIds(new Set());
  }, []);

  // Selected books that were removed (or are gone after an undo) leave the selection.
  useEffect(() => {
    const ids = new Set(bookList.map((book) => book.id));
    setCheckedIds((current) => {
      const kept = new Set(Array.from(current).filter((id) => ids.has(id)));
      return kept.size === current.size ? current : kept;
    });
  }, [bookList]);

  // The view switched here is the default from now on (the settings page shows it too).
  const changeView = (next: ViewMode) => updateAppSetting("defaultView", next);

  const selectedBook = useMemo(() => bookList.find((book) => book.id === bookId) ?? null, [bookList, bookId]);

  // "/" focuses the search box; Escape leaves the selection. Neither acts while a dialog is open.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = !!target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if (selectedBook || adding !== null || document.querySelector('[aria-modal="true"]')) return;
      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.key === "Escape" && !typing && selectionMode) {
        exitSelection();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedBook, adding, selectionMode, exitSelection]);

  // Typing filters the list a moment later, so a long list does not stutter under the keys.
  const deferredSearch = useDeferredValue(search);
  const scoped = useMemo(
    () => bookList.filter((book) => (kind === "all" || book.kind === kind) && matchesBook(book, deferredSearch)),
    [bookList, kind, deferredSearch]
  );

  // Tab counts follow the search + type filters, so they always add up to what the list can show.
  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = { all: scoped.length, owned: 0, reading: 0, borrowed: 0, wishlist: 0, lent: 0 };
    scoped.forEach((book) => {
      counts[book.status] += 1;
      if (isLent(book)) counts.lent += 1;
    });
    return counts;
  }, [scoped]);

  const filteredBooks = useMemo(
    () => sortBooks(status === "all" ? scoped : scoped.filter((book) => matchesStatus(book, status)), sort, locale),
    [scoped, status, sort, locale]
  );

  // How many books of the list are drawn. Back to the first page when the filters change.
  const filterKey = `${deferredSearch}\n${status}\n${kind}\n${sort}`;
  const [paging, setPaging] = useState({ key: filterKey, limit: PAGE_SIZE });
  const limit = paging.key === filterKey ? paging.limit : PAGE_SIZE;
  const visible = view === "shelf" ? filteredBooks : filteredBooks.slice(0, limit);
  const hasMore = visible.length < filteredBooks.length;
  const showMore = useCallback(() => setPaging({ key: filterKey, limit: limit + PAGE_SIZE }), [filterKey, limit]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || !canObserve()) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) showMore();
      },
      { rootMargin: "400px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, showMore]);

  const moveBook = (direction: -1 | 1) => {
    if (filteredBooks.length === 0) return;
    const index = filteredBooks.findIndex((book) => book.id === bookId);
    if (index < 0) return;
    query.moveBook(filteredBooks[(index + direction + filteredBooks.length) % filteredBooks.length].id);
  };

  // ---- Writes. Each one shows a toast; a failed one is never swallowed.

  // Runs a bulk write with the buttons off meanwhile; a failure is shown.
  const runWrite = async (write: () => Promise<void>) => {
    setBusy(true);
    try {
      await write();
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };

  const undoStatus = (previous: Map<BookStatus, string[]>) =>
    void runWrite(async () => {
      for (const [previousStatus, ids] of Array.from(previous)) await updateBooks(ids, { status: previousStatus });
    });

  const setStatusOf = (targets: Book[], next: BookStatus) => {
    // Undo puts back each previous status, one write per status.
    const previous = new Map<BookStatus, string[]>();
    for (const book of targets) previous.set(book.status, [...(previous.get(book.status) ?? []), book.id]);
    const ids = targets.map((book) => book.id);
    void runWrite(async () => {
      await updateBooks(ids, { status: next });
      toast({
        message: countMessage(ids.length, UPDATED_KEYS),
        action: { label: t("common.undo"), onClick: () => undoStatus(previous) },
      });
    });
  };

  const addToCollection = (targets: Book[], collectionId: string) =>
    void runWrite(async () => {
      await addBooksToCollection(collectionId, targets.map((book) => book.id));
      toast({ message: countMessage(targets.length, COLLECTION_KEYS) });
    });

  const undoRemoval = (removed: DeletedBooks) => void runWrite(() => restoreBooks(removed));

  // `afterDelete` runs once the books are gone (the detail window closes then).
  const removeBooks = (targets: Book[], afterDelete?: () => void) =>
    void runWrite(async () => {
      const removed = await deleteBooks(targets.map((book) => book.id));
      afterDelete?.();
      toast({
        message: countMessage(removed.length, REMOVED_KEYS),
        action: { label: t("common.undo"), onClick: () => undoRemoval(removed) },
      });
    });

  // Single-book changes from the detail window: a failure is shown; the window stays open.
  const saveChange = async (bookId: string, updates: Partial<Book>) => {
    try {
      await updateBook(bookId, updates);
    } catch (error) {
      showError(error);
    }
  };

  const editBook = async (bookId: string, updates: Partial<Book>) => {
    try {
      await updateBook(bookId, updates);
    } catch (error) {
      showError(error);
      throw error; // the window stays open with the edit
    }
  };

  // The drawer closes itself after a save (or stays open for "add another"): the page only shows the result.
  const addNewBook = async (book: Book) => {
    try {
      await addBook(book);
    } catch (error) {
      showError(error);
      throw error; // the drawer stays open
    }
    toast({ message: t("books.addedToLibrary", { title: book.title }) });
  };

  const hasActiveFilters = search.trim().length > 0 || status !== "all" || kind !== "all";
  const isEmptyLibrary = !isLoading && !loadError && bookList.length === 0;
  const hasBooks = bookList.length > 0;

  // The same function on every render, so that only the cards that change are drawn again.
  const clickRef = useRef<(book: Book) => void>(() => undefined);
  clickRef.current = (book) => (selectionMode ? toggleChecked(book.id) : query.openBook(book.id));
  const handleBookClick = useCallback((book: Book) => clickRef.current(book), []);

  function toggleChecked(id: string) {
    setCheckedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <>
      <div>
        <BooksToolbar
          search={search}
          searchRef={searchRef}
          onSearchChange={query.setSearch}
          onClearSearch={query.clearSearch}
          sort={sort}
          onSortChange={query.setSort}
          view={view}
          onViewChange={changeView}
          selectionMode={selectionMode}
          selectionDisabled={refreshRunning || bookList.length === 0}
          onToggleSelection={() => (selectionMode ? exitSelection() : setSelectionMode(true))}
          onScan={() => setAdding("scan")}
          onAdd={() => setAdding("form")}
          status={status}
          onStatusChange={query.setStatus}
          statusCounts={statusCounts}
          kind={kind}
          onKindChange={query.setKind}
        />

        {(selectionMode || progress) && (
          <div className="mt-3">
            <SelectionPanel
              books={bookList}
              shown={filteredBooks}
              checkedIds={checkedIds}
              onCheck={setCheckedIds}
              onClose={exitSelection}
              collections={collections}
              busy={busy}
              onSetStatus={setStatusOf}
              onAddToCollection={addToCollection}
              onDelete={(targets) => removeBooks(targets)}
              progress={progress}
              onRefresh={(targets, fields) => {
                exitSelection();
                void refreshMany(targets, fields);
              }}
              onCancelRefresh={cancel}
              onDismissRefresh={dismiss}
            />
          </div>
        )}

        {loadError && (
          <div className="mt-5">
            <LoadError message={loadError} onRetry={() => void refreshLibrary()} />
          </div>
        )}

        {!isLoading && hasBooks && (
          <p className="mt-5 text-sm text-slate-500">
            {t("books.count", { shown: filteredBooks.length, total: bookList.length })}
          </p>
        )}

        <section className="mt-4" aria-busy={isLoading}>
          {isLoading ? (
            <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {Array.from({ length: 12 }, (_, index) => (
                <div key={index} className="animate-pulse">
                  <div className="aspect-[2/3] rounded-xl bg-slate-200" />
                  <div className="mt-2 h-3 w-4/5 rounded bg-slate-200" />
                  <div className="mt-1.5 h-3 w-1/2 rounded bg-slate-200" />
                </div>
              ))}
              <span className="sr-only">{t("books.loading")}</span>
            </div>
          ) : isEmptyLibrary ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-14 text-center">
              <p className="text-lg font-semibold text-slate-900">{t("books.emptyTitle")}</p>
              <p className="mt-1 text-sm text-slate-500">{t("books.emptyBody")}</p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setAdding("scan")}
                  className="rounded-full border border-indigo-200 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  {t("books.scanBook")}
                </button>
                <button
                  type="button"
                  onClick={() => setAdding("form")}
                  className="rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
                >
                  {t("books.addManually")}
                </button>
              </div>
              <div className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm font-semibold text-indigo-700">
                <Link to="/scan" className="underline-offset-4 hover:underline">
                  {t("books.scanShelf")}
                </Link>
                <Link to="/settings" className="underline-offset-4 hover:underline">
                  {t("books.importFile")}
                </Link>
              </div>
            </div>
          ) : !hasBooks ? null : filteredBooks.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-14 text-center">
              <p className="text-lg font-semibold text-slate-900">{t("books.noMatchTitle")}</p>
              <p className="mt-1 text-sm text-slate-500">{t("books.noMatchBody")}</p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={query.clearFilters}
                  className="mt-4 rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
                >
                  {t("books.clearFilters")}
                </button>
              )}
            </div>
          ) : view === "shelf" ? (
            <ShelfView books={filteredBooks} onSelectBook={handleBookClick} checkedIds={checkedIds} />
          ) : view === "grid" ? (
            <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {visible.map((book) => (
                <BookCard
                  key={book.id}
                  book={book}
                  onSelectBook={handleBookClick}
                  selectionMode={selectionMode}
                  selected={checkedIds.has(book.id)}
                />
              ))}
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              {visible.map((book) => (
                <BookRow
                  key={book.id}
                  book={book}
                  onSelectBook={handleBookClick}
                  selectionMode={selectionMode}
                  selected={checkedIds.has(book.id)}
                />
              ))}
            </div>
          )}

          {view !== "shelf" && hasMore && (
            <>
              {canObserve() ? (
                <div ref={sentinelRef} aria-hidden="true" className="h-px" />
              ) : (
                <div className="mt-6 text-center">
                  <button
                    type="button"
                    onClick={showMore}
                    className="rounded-full border border-slate-200 bg-white px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    {t("books.showMore")}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {adding !== null && (
        <AddBookDrawer
          books={bookList}
          startWithScanner={adding === "scan"}
          onAdd={addNewBook}
          onClose={() => setAdding(null)}
          onOpenExisting={(id) => {
            setAdding(null);
            query.openBook(id);
          }}
        />
      )}

      <BookDetailModal
        book={selectedBook}
        collections={collections}
        library={bookList}
        onClose={query.closeBook}
        onNavigate={filteredBooks.length > 1 ? moveBook : undefined}
        onRefreshMetadata={refreshOne}
        onEdit={editBook}
        onStatusChange={(id, next) => void saveChange(id, { status: next })}
        onRatingChange={(id, rating) => void saveChange(id, { rating })}
        onDelete={(id) => {
          const book = bookList.find((candidate) => candidate.id === id);
          if (book) removeBooks([book], query.closeBook);
        }}
        onSelectBook={query.moveBook}
        onSearch={query.searchFor}
        onAddToCollection={async (id, collectionId) => {
          try {
            await addBooksToCollection(collectionId, [id]);
          } catch (error) {
            showError(error);
            throw error;
          }
        }}
        onRemoveFromCollection={async (id, collectionId) => {
          try {
            await removeBooksFromCollection(collectionId, [id]);
          } catch (error) {
            showError(error);
            throw error;
          }
        }}
      />
    </>
  );
}
