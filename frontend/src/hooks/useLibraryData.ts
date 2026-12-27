import { useCallback, useEffect, useRef, useState } from "react";
import { libraryApi } from "../services/libraryApi";
import { planSeriesCollections } from "../services/series";
import { t } from "../i18n";
import type { Book, Collection } from "../types";

/** Fields that can change which series a book belongs to. */
const SERIES_FIELDS: (keyof Book)[] = ["title", "volume", "isbn", "originalTitle", "editorCollection"];

/** Deleted books with the place each had in the list (in list order). */
export type DeletedBooks = { book: Book; index: number }[];

export function useLibraryData() {
  const [books, setBooksState] = useState<Book[]>([]);
  const [collections, setCollectionsState] = useState<Collection[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  /** Why the library could not be loaded: an empty list is then not an empty library. */
  const [loadError, setLoadError] = useState<string | null>(null);
  // Always-current copies, so queued series syncs never work on stale data.
  const booksRef = useRef<Book[]>([]);
  const collectionsRef = useRef<Collection[]>([]);
  const syncQueue = useRef<Promise<void>>(Promise.resolve());

  const setBooks = useCallback((next: Book[] | ((current: Book[]) => Book[])) => {
    booksRef.current = typeof next === "function" ? next(booksRef.current) : next;
    setBooksState(booksRef.current);
  }, []);

  const setCollections = useCallback((next: Collection[] | ((current: Collection[]) => Collection[])) => {
    collectionsRef.current = typeof next === "function" ? next(collectionsRef.current) : next;
    setCollectionsState(collectionsRef.current);
  }, []);

  /**
   * Completes the saved "Series" collections with new volumes. Series without a saved collection are
   * no longer created here: they are derived on the fly (see services/autoCollections). Runs one at a
   * time; idempotent.
   */
  const syncSeriesCollections = useCallback(() => {
    const run = async () => {
      const plan = planSeriesCollections(booksRef.current, collectionsRef.current);
      for (const { collectionId, bookIds } of plan.addBooks) {
        await libraryApi.addBooksToCollection(collectionId, bookIds);
        setCollections((current) =>
          current.map((c) => (c.id === collectionId ? { ...c, bookIds: [...c.bookIds, ...bookIds] } : c))
        );
        setBooks((current) =>
          current.map((b) => (bookIds.includes(b.id) ? { ...b, collectionIds: [...b.collectionIds, collectionId] } : b))
        );
      }
    };
    syncQueue.current = syncQueue.current.then(run).catch((error) => {
      console.info("Series collection sync failed", error);
    });
    return syncQueue.current;
  }, [setBooks, setCollections]);

  const refreshLibrary = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [nextBooks, nextCollections] = await Promise.all([
        libraryApi.getBooks(),
        libraryApi.getCollections(),
      ]);
      setBooks(nextBooks);
      setCollections(nextCollections);
      return true;
    } catch (error) {
      console.error(error);
      setLoadError(error instanceof Error && error.message ? error.message : t("error.generic"));
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [setBooks, setCollections]);

  const addBook = useCallback(
    async (book: Book) => {
      await libraryApi.createBook(book);
      setBooks((current) => [book, ...current]);
      await syncSeriesCollections();
    },
    [setBooks, syncSeriesCollections]
  );

  const addBooks = useCallback(
    async (newBooks: Book[]) => {
      await libraryApi.createBooks(newBooks);
      setBooks((current) => [...newBooks, ...current]);
      await syncSeriesCollections();
    },
    [setBooks, syncSeriesCollections]
  );

  const addCollection = useCallback(
    async (collection: Collection) => {
      await libraryApi.createCollection(collection);
      setCollections((current) => [collection, ...current]);
      if (collection.bookIds.length > 0) {
        setBooks((current) =>
          current.map((b) =>
            collection.bookIds.includes(b.id) ? { ...b, collectionIds: [...b.collectionIds, collection.id] } : b
          )
        );
      }
    },
    [setBooks, setCollections]
  );

  const updateBook = useCallback(
    async (bookId: string, updates: Partial<Book>) => {
      await libraryApi.updateBook(bookId, updates);
      setBooks((current) => current.map((book) => (book.id === bookId ? { ...book, ...updates } : book)));
      if (SERIES_FIELDS.some((field) => field in updates)) await syncSeriesCollections();
    },
    [setBooks, syncSeriesCollections]
  );

  const updateCollection = useCallback(
    async (collectionId: string, updates: Partial<Pick<Collection, "name" | "description" | "accent" | "type">>) => {
      await libraryApi.updateCollection(collectionId, updates);
      setCollections((current) => current.map((c) => (c.id === collectionId ? { ...c, ...updates } : c)));
    },
    [setCollections]
  );

  const deleteCollection = useCallback(
    async (collectionId: string) => {
      await libraryApi.deleteCollection(collectionId);
      setCollections((current) => current.filter((c) => c.id !== collectionId));
      setBooks((current) =>
        current.map((b) => ({ ...b, collectionIds: b.collectionIds.filter((id) => id !== collectionId) }))
      );
    },
    [setBooks, setCollections]
  );

  const addBooksToCollection = useCallback(
    async (collectionId: string, bookIds: string[]) => {
      const collection = collectionsRef.current.find((c) => c.id === collectionId);
      const fresh = bookIds.filter((id) => !collection?.bookIds.includes(id));
      await libraryApi.addBooksToCollection(collectionId, fresh);
      setCollections((current) =>
        current.map((c) => (c.id === collectionId ? { ...c, bookIds: [...c.bookIds, ...fresh] } : c))
      );
      setBooks((current) =>
        current.map((b) => (fresh.includes(b.id) ? { ...b, collectionIds: [...b.collectionIds, collectionId] } : b))
      );
    },
    [setBooks, setCollections]
  );

  const removeBooksFromCollection = useCallback(
    async (collectionId: string, bookIds: string[]) => {
      await libraryApi.removeBooksFromCollection(collectionId, bookIds);
      setCollections((current) =>
        current.map((c) => (c.id === collectionId ? { ...c, bookIds: c.bookIds.filter((id) => !bookIds.includes(id)) } : c))
      );
      setBooks((current) =>
        current.map((b) =>
          bookIds.includes(b.id) ? { ...b, collectionIds: b.collectionIds.filter((id) => id !== collectionId) } : b
        )
      );
    },
    [setBooks, setCollections]
  );

  const deleteBook = useCallback(
    async (bookId: string) => {
      await libraryApi.deleteBook(bookId);
      setBooks((current) => current.filter((book) => book.id !== bookId));
      setCollections((current) => current.map((c) => ({ ...c, bookIds: c.bookIds.filter((id) => id !== bookId) })));
    },
    [setBooks, setCollections]
  );

  /** The same change on many books, in one go. */
  const updateBooks = useCallback(
    async (bookIds: string[], updates: Partial<Book>) => {
      await libraryApi.updateBooks(bookIds, updates);
      const ids = new Set(bookIds);
      setBooks((current) => current.map((book) => (ids.has(book.id) ? { ...book, ...updates } : book)));
      if (SERIES_FIELDS.some((field) => field in updates)) await syncSeriesCollections();
    },
    [setBooks, syncSeriesCollections]
  );

  /** Deletes the books and returns them with their place, for restoreBooks(). */
  const deleteBooks = useCallback(
    async (bookIds: string[]): Promise<DeletedBooks> => {
      const ids = new Set(bookIds);
      const removed = booksRef.current.flatMap((book, index) => (ids.has(book.id) ? [{ book, index }] : []));
      await libraryApi.deleteBooks(removed.map(({ book }) => book.id));
      setBooks((current) => current.filter((book) => !ids.has(book.id)));
      setCollections((current) => current.map((c) => ({ ...c, bookIds: c.bookIds.filter((id) => !ids.has(id)) })));
      return removed;
    },
    [setBooks, setCollections]
  );

  /** Undoes deleteBooks(): the books come back where they were, in their collections. */
  const restoreBooks = useCallback(
    async (removed: DeletedBooks) => {
      // A collection deleted since then is not linked again.
      const known = new Set(collectionsRef.current.map((c) => c.id));
      const back = removed.map(({ book, index }) => ({
        index,
        book: { ...book, collectionIds: book.collectionIds.filter((id) => known.has(id)) },
      }));
      await libraryApi.restoreBooks(back.map(({ book }) => book));
      setBooks((current) => {
        const next = [...current];
        for (const { book, index } of back) next.splice(Math.min(index, next.length), 0, book);
        return next;
      });
      setCollections((current) =>
        current.map((c) => ({
          ...c,
          bookIds: [...c.bookIds, ...back.filter(({ book }) => book.collectionIds.includes(c.id)).map(({ book }) => book.id)],
        }))
      );
    },
    [setBooks, setCollections]
  );

  useEffect(() => {
    // Once loaded, saved "Series" collections get the volumes they miss (idempotent: nothing to add, nothing written).
    void refreshLibrary().then((loaded) => (loaded ? syncSeriesCollections() : undefined));
  }, [refreshLibrary, syncSeriesCollections]);

  return {
    books,
    collections,
    isLoading,
    loadError,
    addBook,
    addBooks,
    addCollection,
    updateCollection,
    deleteCollection,
    addBooksToCollection,
    removeBooksFromCollection,
    updateBook,
    updateBooks,
    deleteBook,
    deleteBooks,
    restoreBooks,
    refreshLibrary,
    syncSeriesCollections,
    setBooks,
    setCollections,
  };
}
