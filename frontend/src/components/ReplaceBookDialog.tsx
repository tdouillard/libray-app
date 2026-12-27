import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { ReplaceResult, ScannedBook } from "../hooks/useScanBatch";
import { useDialogKeys } from "../hooks/useDialogKeys";
import { useScrollLock } from "../hooks/useScrollLock";
import { useI18n } from "../i18n/I18nContext";
import { searchCatalogues, type CatalogueSearchUpdate } from "../services/catalogueSearch";
import type { Candidate } from "../services/shelfSearch";
import type { BookKind } from "../types";
import { BarcodeScannerModal } from "./BarcodeScannerModal";
import { BookCover } from "./BookCover";

/** A typed text is searched this long after the typing stops, when it has at least MIN_TYPED_CHARS characters. */
export const TYPING_SEARCH_MS = 500;
const MIN_TYPED_CHARS = 3;

type Phase = "idle" | "searching" | "done" | "error";

interface SearchState {
  phase: Phase;
  /** One per book, best first; the editions of a book are inside its candidate. */
  candidates: Candidate[];
  /** Catalogues still searched. */
  pending: string[];
  /** Catalogues that did not answer. */
  failed: string[];
}

const IDLE: SearchState = { phase: "idle", candidates: [], pending: [], failed: [] };

export interface ReplaceBookDialogProps {
  /** The book of the row: the one that is replaced, and kept as it is until a new one is picked. */
  book: ScannedBook;
  /** The text of the row's search field: searched at once. Without it, the user starts the search. */
  query?: string;
  /** The user picked a book, or read its barcode: the row takes it. The answer says whether it did. */
  onPick: (isbn: string, candidate?: Candidate) => ReplaceResult;
  /** Cancel, Escape, or a book replaced. Nothing is changed unless a book was picked. */
  onClose: () => void;
  /** Its barcode scanner is open or closed: the camera of the page stops while it is open. */
  onCameraBusy: (busy: boolean) => void;
}

/** One book, or one of its editions (which only shows what tells them apart). */
function Choice({ candidate, kind, edition, onPick }: { candidate: Candidate; kind: BookKind; edition?: boolean; onPick: (c: Candidate) => void }) {
  const classes =
    "flex min-h-[44px] w-full min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-2 text-left text-sm transition hover:border-indigo-400 active:scale-[0.99]";
  if (edition) {
    return (
      <button type="button" onClick={() => onPick(candidate)} className={`${classes} px-3`}>
        <span className="break-words text-slate-700">{[candidate.publisher, candidate.year, candidate.isbn].filter(Boolean).join(" · ")}</span>
      </button>
    );
  }
  const title = [candidate.series && candidate.series !== candidate.title ? candidate.series : "", candidate.volume ?? "", candidate.title]
    .filter((part) => part !== "")
    .join(" · ");
  return (
    <button type="button" onClick={() => onPick(candidate)} className={classes}>
      <span aria-hidden="true" className="block h-16 w-11 shrink-0 overflow-hidden rounded">
        <BookCover book={{ title: candidate.title, kind, cover: "", isbn: candidate.isbn }} variant="compact" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words font-semibold text-slate-900">{title}</span>
        <span className="block break-words text-xs text-slate-500">
          {[candidate.author, candidate.publisher, candidate.year, candidate.isbn].filter(Boolean).join(" · ")}
        </span>
      </span>
    </button>
  );
}

/**
 * Replaces the book of a row: a search of the catalogues (by title, author or ISBN), or the barcode of the book.
 * Full screen on a phone, a centred card on a larger screen. Results come in as the catalogues answer.
 */
export function ReplaceBookDialog({ book, query, onPick, onClose, onCameraBusy }: ReplaceBookDialogProps) {
  const { t } = useI18n();
  useScrollLock();
  const titleId = useId();
  const fieldId = useId();
  const hintId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(query ?? book.detected ?? book.title ?? "");
  const [search, setSearch] = useState<SearchState>(IDLE);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState("");
  const controllerRef = useRef<AbortController | null>(null);
  const typingTimer = useRef<number | undefined>(undefined);
  const cameraRef = useRef(onCameraBusy);
  cameraRef.current = onCameraBusy;

  /** A search in progress is aborted: a new one, or closing the dialog. Its answers are then ignored. */
  const stopSearch = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    window.clearTimeout(typingTimer.current);
  }, []);

  const runSearch = useCallback(
    (value: string) => {
      const wanted = value.trim();
      stopSearch();
      if (!wanted) {
        setSearch(IDLE);
        return;
      }
      const controller = new AbortController();
      controllerRef.current = controller;
      const show = (phase: Phase, update: CatalogueSearchUpdate) => {
        if (controller.signal.aborted) return;
        setSearch({ phase, candidates: update.candidates, pending: update.pending, failed: update.failed });
      };
      setSearch({ ...IDLE, phase: "searching" });
      searchCatalogues(wanted, { signal: controller.signal, onUpdate: (update) => show("searching", update) }).then(
        (update) => show("done", update),
        () => {
          if (!controller.signal.aborted) setSearch({ ...IDLE, phase: "error" });
        }
      );
    },
    [stopSearch]
  );

  /** Closing the dialog aborts its search, whoever closes it. */
  const close = () => {
    stopSearch();
    onClose();
  };

  // Opened from the search field of the row: the text is searched at once.
  useEffect(() => {
    if (query?.trim()) runSearch(query);
    return stopSearch;
  }, [query, runSearch, stopSearch]);

  // Focus on the dialog itself, not on the field: a focused field would open the phone keyboard. Given back on close.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => opener?.focus();
  }, []);

  // Whatever closes the dialog, the camera of the page is given back if the barcode scanner was open.
  useEffect(() => () => cameraRef.current(false), []);

  // Escape closes the dialog only when the barcode scanner is not open: the scanner has its own Escape.
  useDialogKeys(dialogRef, { onEscape: close, enabled: !scanning });

  const onType = (value: string) => {
    setText(value);
    window.clearTimeout(typingTimer.current);
    if (value.trim().length >= MIN_TYPED_CHARS) typingTimer.current = window.setTimeout(() => runSearch(value), TYPING_SEARCH_MS);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    runSearch(text);
  };

  const clear = () => {
    stopSearch();
    setText("");
    setSearch(IDLE);
    setNotice("");
  };

  const replaceWith = (isbn: string, candidate?: Candidate) => {
    const result = onPick(isbn, candidate);
    if (result === "replaced") {
      close();
      return;
    }
    setNotice(result === "duplicate" ? t("scan.shelf.alreadyInBatch") : t("scanPage.invalidIsbn"));
  };

  const openScanner = () => {
    // The page's camera stops first: two cameras must not run together.
    cameraRef.current(true);
    setScanning(true);
  };

  const closeScanner = () => {
    setScanning(false);
    cameraRef.current(false);
  };

  const scanned = (isbn: string) => {
    closeScanner();
    replaceWith(isbn);
  };

  const pendingText =
    search.pending.length > 0 ? t("scan.replace.searching", { sources: search.pending.join(", ") }) : t("scan.replace.searchingAll");
  const status =
    search.phase === "searching"
      ? pendingText
      : search.phase === "error"
        ? t("scan.replace.error")
        : search.phase === "done" && search.candidates.length === 0
          ? t("scan.replace.nothing")
          : "";
  const currentTitle = book.title || t("scanPage.unknownTitle");

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-slate-950/70 sm:items-center sm:p-4">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="flex h-full w-full max-w-xl flex-col overflow-hidden bg-white shadow-2xl outline-none sm:h-auto sm:max-h-[90vh] sm:rounded-3xl"
        >
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <h2 id={titleId} className="min-w-0 text-base font-semibold text-slate-900">
              {t("scan.replace.title")}
            </h2>
            <button
              type="button"
              onClick={close}
              className="min-h-[44px] shrink-0 rounded-full border border-slate-200 px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              {t("common.close")}
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-3">
            {book.spineImage && (
              <img
                src={book.spineImage}
                alt={t("scan.replace.photo")}
                className="max-h-[35vh] w-full rounded-lg bg-slate-100 object-contain"
              />
            )}

            <div className="mt-3 flex min-w-0 items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-2">
              {book.cover ? (
                <img src={book.cover} alt="" className="h-[60px] w-[42px] shrink-0 rounded object-cover" />
              ) : (
                <div className="flex h-[60px] w-[42px] shrink-0 items-center justify-center rounded bg-slate-300 text-lg text-white">?</div>
              )}
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t("scan.replace.current")}</p>
                <p className="break-words text-sm font-semibold text-slate-900">{currentTitle}</p>
                <p className="truncate text-xs text-slate-500">{book.author || (book.isbn ? t("scanPage.isbn", { isbn: book.isbn }) : "")}</p>
              </div>
            </div>

            <form role="search" className="mt-4" onSubmit={submit}>
              <label htmlFor={fieldId} className="block text-sm font-semibold text-slate-700">
                {t("scan.replace.fieldLabel")}
              </label>
              <div className="mt-1 flex gap-2">
                <div className="relative min-w-0 flex-1">
                  <input
                    id={fieldId}
                    value={text}
                    onChange={(event) => onType(event.target.value)}
                    aria-describedby={hintId}
                    autoComplete="off"
                    spellCheck={false}
                    enterKeyHint="search"
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white py-2 pl-3 pr-11 text-base outline-none focus:border-indigo-400"
                  />
                  {text !== "" && (
                    <button
                      type="button"
                      onClick={clear}
                      aria-label={t("scan.replace.clear")}
                      className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-lg text-slate-500 hover:bg-slate-100"
                    >
                      <span aria-hidden="true">×</span>
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  className="min-h-[44px] shrink-0 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-700"
                >
                  {t("scan.shelf.search")}
                </button>
              </div>
              <p id={hintId} className="mt-1 text-xs text-slate-500">
                {t("scan.replace.hint")}
              </p>
            </form>

            {/* Said as the search goes on: which catalogues are still asked, and when nothing is found. */}
            <p role="status" aria-live="polite" className="mt-3 text-sm text-slate-600">
              {status}
            </p>
            {search.failed.length > 0 && (
              <p className="mt-1 text-xs font-semibold text-amber-800">{t("scan.replace.failed", { sources: search.failed.join(", ") })}</p>
            )}
            {notice && (
              <p role="alert" className="mt-2 text-sm text-red-600">
                {notice}
              </p>
            )}

            {search.candidates.length > 0 && (
              <>
                <p className="mt-3 text-xs text-slate-500">{t("scan.replace.pickNote")}</p>
                <ul className="mt-2 space-y-2">
                  {search.candidates.map((candidate) => (
                    <li key={candidate.isbn} className="min-w-0">
                      <Choice candidate={candidate} kind={book.kind} onPick={(c) => replaceWith(c.isbn, c)} />
                      {candidate.editions && candidate.editions.length > 0 && (
                        <div role="group" aria-label={t("scan.shelf.editions")} className="ml-4 mt-1 min-w-0 border-l-2 border-slate-200 pl-2">
                          <p className="text-xs font-semibold text-slate-500">{t("scan.shelf.editions")}</p>
                          <ul className="mt-1 space-y-1">
                            {candidate.editions.map((edition) => (
                              <li key={edition.isbn} className="min-w-0">
                                <Choice candidate={edition} kind={book.kind} edition onPick={(c) => replaceWith(c.isbn, c)} />
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          <div className="flex flex-wrap gap-2 border-t border-slate-200 p-3">
            <button
              type="button"
              onClick={openScanner}
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-indigo-200 bg-indigo-50 px-4 text-sm font-semibold text-indigo-800 transition hover:bg-indigo-100"
            >
              {t("scan.replace.barcode")}
            </button>
            <button
              type="button"
              onClick={close}
              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      </div>
      {scanning && <BarcodeScannerModal onClose={closeScanner} onIsbn={scanned} />}
    </>
  );
}
