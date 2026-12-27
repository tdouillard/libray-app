import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useI18n } from "../i18n/I18nContext";
import { useDialogKeys } from "../hooks/useDialogKeys";
import { useIsbnLookup } from "../hooks/useIsbnLookup";
import { useScrollLock } from "../hooks/useScrollLock";
import { findDuplicate } from "../services/bookSearch";
import { normalizeIsbn } from "../services/isbn";
import type { Book, BookKind } from "../types";
import { AddBookFields } from "./AddBookFields";
import { AddBookFooter } from "./AddBookFooter";
import { BarcodeScannerModal } from "./BarcodeScannerModal";
import {
  changeKind,
  draftFromLookup,
  draftToBook,
  EMPTY_DRAFT,
  isDraftDirty,
  resetForNextBook,
  type BookDraft,
} from "./addBookForm";

export interface AddBookDrawerProps {
  /** The whole library, to warn about a book that is already in it. */
  books: Book[];
  /** Opens the barcode scanner first. Closing the scanner without a result then closes the drawer. */
  startWithScanner?: boolean;
  /** Saves the book. A rejection keeps the drawer open and shows the error. */
  onAdd: (book: Book) => Promise<void>;
  onClose: () => void;
  /** Opens a book of the library (the duplicate that was found). The parent closes the drawer. */
  onOpenExisting: (bookId: string) => void;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** The "Add a book" dialog. Mounted while open: the parent renders it only when it is shown. */
export function AddBookDrawer({ books, startWithScanner = false, onAdd, onClose, onOpenExisting }: AddBookDrawerProps) {
  const { t } = useI18n();
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const isbnRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  // Read on mount, before anything moves the focus, so closing the drawer can give it back.
  const [opener] = useState<HTMLElement | null>(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null
  );

  const [draft, setDraft] = useState<BookDraft>(EMPTY_DRAFT);
  const [scannerOpen, setScannerOpen] = useState(startWithScanner);
  // The scanner was opened as the first step: closing it without an ISBN closes the drawer as well.
  const scannerIsFirst = useRef(startWithScanner);
  const [isbnError, setIsbnError] = useState("");
  const [titleError, setTitleError] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [addAnother, setAddAnother] = useState(false);
  const [saving, setSaving] = useState(false);
  // A ref too: a second submit in the same tick must not add the book twice, before React re-renders.
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState("");
  const [addedTitle, setAddedTitle] = useState("");
  const [askDiscard, setAskDiscard] = useState(false);

  const { looking, message: lookupMessage, lookup, reset: resetLookup } = useIsbnLookup({
    kind: draft.kind,
    onStart: (isbn) => setDraft((current) => ({ ...current, isbn })),
    onFound: (metadata) => {
      setDraft((current) => draftFromLookup(current, metadata));
      // Fields the user may not look at unless they are shown: open them when the lookup filled one.
      if (metadata.volume || metadata.publisher || metadata.description || metadata.tags?.length) setMoreOpen(true);
    },
  });

  const duplicate = useMemo(
    () => findDuplicate(books, { isbn: draft.isbn, title: draft.title, volume: draft.volume }),
    [books, draft.isbn, draft.title, draft.volume]
  );

  useScrollLock();

  const requestClose = () => {
    if (saving) return;
    if (isDraftDirty(draft)) setAskDiscard(true);
    else onClose();
  };
  // Escape answers the question first, when it is on screen. Off while the scanner is open: it closes alone.
  useDialogKeys(dialogRef, {
    onEscape: () => (askDiscard ? setAskDiscard(false) : requestClose()),
    enabled: !scannerOpen,
  });

  useEffect(() => () => opener?.focus(), [opener]);
  // The ISBN field gets the focus, unless the scanner has it. Coming back from the scanner, too.
  useEffect(() => {
    if (!scannerOpen) isbnRef.current?.focus();
  }, [scannerOpen]);
  useEffect(() => {
    if (askDiscard) keepEditingRef.current?.focus();
  }, [askDiscard]);

  const updateDraft = (patch: Partial<BookDraft>) => {
    if ("isbn" in patch) setIsbnError("");
    if ("title" in patch) setTitleError("");
    setDraft((current) => ({ ...current, ...patch }));
  };

  const handleKindChange = (kind: BookKind) => setDraft((current) => changeKind(current, kind));

  // A typed or scanned ISBN that is not valid is reported under the field and never looked up.
  const lookupIsbn = (raw: string) => {
    const isbn = normalizeIsbn(raw);
    if (!isbn) {
      setIsbnError(t("addBook.isbnInvalid"));
      isbnRef.current?.focus();
      return;
    }
    setIsbnError("");
    void lookup(isbn);
  };

  const openScanner = () => {
    scannerIsFirst.current = false;
    setScannerOpen(true);
  };

  const closeScanner = () => {
    setScannerOpen(false);
    if (scannerIsFirst.current) {
      scannerIsFirst.current = false;
      onClose();
    }
  };

  const handleScannedIsbn = (isbn: string) => {
    scannerIsFirst.current = false;
    setScannerOpen(false);
    lookupIsbn(isbn);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingRef.current) return;

    // An ISBN is optional (old books have none), but a typed one must be valid before anything is saved.
    if (draft.isbn.trim() && !normalizeIsbn(draft.isbn)) {
      setIsbnError(t("addBook.isbnInvalid"));
      isbnRef.current?.focus();
      return;
    }
    if (!draft.title.trim()) {
      setTitleError(t("addBook.titleRequired"));
      titleRef.current?.focus();
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setSaveError("");
    try {
      const book = draftToBook(draft, crypto.randomUUID());
      await onAdd(book);
      if (!addAnother) {
        onClose();
        return;
      }
      // The next book starts empty; the type and the status are often the same for a run of books.
      setDraft((current) => resetForNextBook(current));
      setAddedTitle(book.title);
      resetLookup();
      setMoreOpen(false);
      isbnRef.current?.focus();
    } catch (error) {
      setSaveError(t("addBook.addFailed", { message: errorMessage(error, t("error.generic")) }));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const saveLabel = saving ? t("addBook.saving") : duplicate ? t("addBook.saveAnyway") : t("addBook.save");

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex justify-end bg-slate-950/50"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) requestClose();
        }}
      >
        <aside
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl outline-none"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
            <h3 id={titleId} className="text-xl font-semibold text-slate-900">
              {t("addBook.title")}
            </h3>
            <button
              type="button"
              onClick={requestClose}
              aria-label={t("common.close")}
              className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
            >
              ✕
            </button>
          </div>

          <form className="flex flex-1 flex-col overflow-hidden" onSubmit={(event) => void submit(event)}>
            <div className="flex-1 overflow-y-auto p-6">
              <AddBookFields
                draft={draft}
                onChange={updateDraft}
                onKindChange={handleKindChange}
                onScan={openScanner}
                onLookup={() => lookupIsbn(draft.isbn)}
                looking={looking}
                lookupMessage={lookupMessage}
                isbnError={isbnError}
                titleError={titleError}
                duplicate={duplicate}
                onOpenExisting={onOpenExisting}
                moreOpen={moreOpen}
                onMoreToggle={setMoreOpen}
                isbnRef={isbnRef}
                titleRef={titleRef}
              />
            </div>

            <AddBookFooter
              askDiscard={askDiscard}
              keepEditingRef={keepEditingRef}
              onKeepEditing={() => setAskDiscard(false)}
              onDiscard={onClose}
              saveError={saveError}
              addedTitle={addedTitle}
              addAnother={addAnother}
              onAddAnotherChange={setAddAnother}
              onCancel={requestClose}
              saving={saving}
              saveLabel={saveLabel}
            />
          </form>
        </aside>
      </div>

      {scannerOpen && <BarcodeScannerModal onClose={closeScanner} onIsbn={handleScannedIsbn} />}
    </>
  );
}
