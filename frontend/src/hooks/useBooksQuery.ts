import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { SORT_KEYS, type SortKey } from "../appSettings";
import { STATUS_ORDER, isLent } from "../bookStatus";
import { BOOK_KINDS, type Book, type BookKind, type BookStatus } from "../types";

/* The books page keeps its filters in the URL (?q, status, kind, sort, book): a link or a reload shows the same list,
   and the phone's Back button walks back through the book windows. */

/** "lent" is not a status: it keeps the books lent to someone, whatever their status. */
export type StatusFilter = "all" | BookStatus | "lent";

/** Whether a book passes the status filter. */
export function matchesStatus(book: Book, filter: StatusFilter): boolean {
  if (filter === "all") return true;
  if (filter === "lent") return isLent(book);
  return book.status === filter;
}
export type KindFilter = "all" | BookKind;

/* Typing is written to the URL after this pause, not on every key. */
const SEARCH_DELAY_MS = 200;

/* Put on the history entry that opened the book window: closing it can then go back (navigate(-1)). */
const WINDOW_STATE = { booksWindow: true };

function isWindowState(state: unknown): boolean {
  return typeof state === "object" && state !== null && (state as { booksWindow?: unknown }).booksWindow === true;
}

// Unknown or misspelt values are ignored: the default applies.
function parseStatus(value: string | null): StatusFilter {
  if (value === "lent") return "lent";
  return value !== null && (STATUS_ORDER as readonly string[]).includes(value) ? (value as BookStatus) : "all";
}

function parseKind(value: string | null): KindFilter {
  return value !== null && (BOOK_KINDS as readonly string[]).includes(value) ? (value as BookKind) : "all";
}

function parseSort(value: string | null, fallback: SortKey): SortKey {
  return value !== null && (SORT_KEYS as readonly string[]).includes(value) ? (value as SortKey) : fallback;
}

/* A default is left out of the URL, so the address stays short. */
function setOrDelete(params: URLSearchParams, key: string, value: string | null) {
  if (value === null || value === "") params.delete(key);
  else params.set(key, value);
}

export function useBooksQuery(defaultSort: SortKey) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const urlSearch = params.get("q") ?? "";
  const status = parseStatus(params.get("status"));
  const kind = parseKind(params.get("kind"));
  const sort = parseSort(params.get("sort"), defaultSort);
  const bookId = params.get("book") || null;

  // What the input shows: it leads the URL while the user types.
  const [search, setDraft] = useState(urlSearch);
  // Text typed but not yet in the URL, and the timer that will write it.
  const pending = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  // What this hook last wrote to the URL. A location change that differs came from outside (Back, a tag link).
  const written = useRef({ search: location.search, state: location.state as unknown });

  const stopTimer = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  // Writes one change to the URL. Built on what this hook wrote last, not on the render, so two writes in one tick both stick.
  const commit = (change: (next: URLSearchParams) => void, options: { push?: boolean; state?: unknown } = {}) => {
    const next = new URLSearchParams(written.current.search);
    change(next);
    const query = next.toString();
    // `state: undefined` keeps the state of the entry; null clears it.
    const state = options.state !== undefined ? options.state : written.current.state;
    const search = query ? `?${query}` : "";
    written.current = { search, state };
    navigate({ pathname: location.pathname, search }, { replace: !options.push, state });
  };

  // Writes the pending text now, so the URL has it before anything else is written.
  const writePending = () => {
    stopTimer();
    if (pending.current === null) return;
    const text = pending.current;
    pending.current = null;
    commit((next) => setOrDelete(next, "q", text.trim() === "" ? null : text));
  };

  // Changes made outside this hook (Back, a tag link, a book window closed by the browser): the input follows them.
  useEffect(() => {
    if (location.search === written.current.search) return;
    written.current = { search: location.search, state: location.state as unknown };
    pending.current = null;
    stopTimer();
    setDraft(new URLSearchParams(location.search).get("q") ?? "");
  }, [location, stopTimer]);

  // On unmount the pending text is dropped, not written: the user may have left for another page.
  useEffect(
    () => () => {
      pending.current = null;
      stopTimer();
    },
    [stopTimer]
  );

  const setSearch = (text: string) => {
    setDraft(text);
    pending.current = text;
    stopTimer();
    timer.current = window.setTimeout(writePending, SEARCH_DELAY_MS);
  };

  const clearSearch = () => {
    setDraft("");
    pending.current = null;
    stopTimer();
    commit((next) => next.delete("q"));
  };

  const setStatus = (next: StatusFilter) => commit((params) => setOrDelete(params, "status", next === "all" ? null : next));

  const setKind = (next: KindFilter) => commit((params) => setOrDelete(params, "kind", next === "all" ? null : next));

  const setSort = (next: SortKey) => commit((params) => setOrDelete(params, "sort", next === defaultSort ? null : next));

  const clearFilters = () => {
    setDraft("");
    pending.current = null;
    stopTimer();
    commit((next) => {
      next.delete("q");
      next.delete("status");
      next.delete("kind");
    });
  };

  // Opening pushes an entry, so Back closes the window. The typed text goes first: Back then returns to it.
  const openBook = (id: string) => {
    writePending();
    commit((next) => next.set("book", id), { push: true, state: WINDOW_STATE });
  };

  // Previous / next book: replaces the entry, so Back still closes the window in one step.
  const moveBook = (id: string) => commit((next) => next.set("book", id));

  const closeBook = () => {
    if (isWindowState(written.current.state)) {
      navigate(-1);
    } else {
      commit((next) => next.delete("book"), { state: null });
    }
  };

  // "Find this author" from the book window: closes it and searches the list, on the same entry.
  const searchFor = (text: string) => {
    pending.current = null;
    stopTimer();
    setDraft(text);
    commit(
      (next) => {
        next.delete("book");
        setOrDelete(next, "q", text.trim() === "" ? null : text);
      },
      { state: null }
    );
  };

  return {
    search,
    setSearch,
    clearSearch,
    status,
    setStatus,
    kind,
    setKind,
    sort,
    setSort,
    bookId,
    openBook,
    moveBook,
    closeBook,
    searchFor,
    clearFilters,
  };
}
