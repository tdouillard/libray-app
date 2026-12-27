import { useId, type RefObject } from "react";
import { useI18n } from "../i18n/I18nContext";
import { displayTitle } from "../bookTitle";
import { STATUS_ORDER, statusKey } from "../bookStatus";
import { BOOK_KINDS, type Book, type BookKind } from "../types";
import { BookCover } from "./BookCover";
import { fieldChange, type BookDraft } from "./addBookForm";
import { AddBookMoreDetails } from "./AddBookMoreDetails";

const inputClass =
  "mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 outline-none transition focus:border-indigo-400 focus:bg-white";
const buttonClass =
  "rounded-xl border px-3 py-2.5 text-xs font-semibold uppercase tracking-[0.12em] transition disabled:cursor-not-allowed disabled:opacity-70";
const errorClass = "mt-2 text-xs text-red-600";

interface AddBookFieldsProps {
  draft: BookDraft;
  onChange: (patch: Partial<BookDraft>) => void;
  onKindChange: (kind: BookKind) => void;
  onScan: () => void;
  onLookup: () => void;
  looking: boolean;
  lookupMessage: string;
  isbnError: string;
  titleError: string;
  /** A book of the library that looks like this one. Warns; does not block the save. */
  duplicate?: Book;
  onOpenExisting: (bookId: string) => void;
  moreOpen: boolean;
  onMoreToggle: (open: boolean) => void;
  isbnRef: RefObject<HTMLInputElement>;
  titleRef: RefObject<HTMLInputElement>;
}

/** The fields of the add-book form. Labels are tied to their inputs by id, the ISBN buttons stay out of the label. */
export function AddBookFields(props: AddBookFieldsProps) {
  const { draft, onChange, onKindChange, onScan, onLookup, looking, lookupMessage, isbnError, titleError, duplicate } =
    props;
  const { t } = useI18n();
  const id = useId();
  const fieldId = (name: string) => `${id}-${name}`;
  const split = draft.kind !== "Book";

  const set = (key: keyof BookDraft) => fieldChange(onChange, key);

  return (
    <div className="space-y-4">
      {duplicate && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
        >
          <span>{t("addBook.duplicate", { title: displayTitle(duplicate) })}</span>
          <button
            type="button"
            onClick={() => props.onOpenExisting(duplicate.id)}
            className="rounded-full border border-amber-200 bg-white px-3 py-1.5 text-sm font-semibold text-amber-800 transition hover:bg-amber-100"
          >
            {t("addBook.openExisting")}
          </button>
        </div>
      )}

      <div>
        <label htmlFor={fieldId("isbn")} className="block text-sm text-slate-700">
          {t("addBook.isbn")}
        </label>
        <div className="mt-1 flex flex-wrap gap-2">
          <input
            id={fieldId("isbn")}
            ref={props.isbnRef}
            value={draft.isbn}
            onChange={set("isbn")}
            onKeyDown={(event) => {
              // Enter looks the ISBN up; it must not submit the form.
              if (event.key === "Enter") {
                event.preventDefault();
                if (draft.isbn.trim()) onLookup();
              }
            }}
            placeholder={t("addBook.isbnPlaceholder")}
            autoComplete="off"
            aria-invalid={isbnError ? true : undefined}
            aria-describedby={isbnError ? fieldId("isbn-error") : undefined}
            className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 outline-none transition focus:border-indigo-400 focus:bg-white sm:w-auto sm:flex-1"
          />
          <button
            type="button"
            onClick={onScan}
            className={`${buttonClass} border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100`}
          >
            {t("addBook.scan")}
          </button>
          <button
            type="button"
            onClick={onLookup}
            disabled={looking || !draft.isbn.trim()}
            className={`${buttonClass} border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200`}
          >
            {looking ? t("addBook.lookupBusy") : t("addBook.lookup")}
          </button>
        </div>
        {isbnError && (
          <p id={fieldId("isbn-error")} role="alert" className={errorClass}>
            {isbnError}
          </p>
        )}
        {lookupMessage && (
          <p role="status" className="mt-2 text-xs text-slate-500">
            {lookupMessage}
          </p>
        )}
      </div>

      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <label htmlFor={fieldId("title")} className="block text-sm text-slate-700">
            {t("addBook.titleLabel")}
          </label>
          <input
            id={fieldId("title")}
            ref={props.titleRef}
            value={draft.title}
            onChange={set("title")}
            className={inputClass}
            placeholder={t("addBook.titlePlaceholder")}
            required
            aria-invalid={titleError ? true : undefined}
            aria-describedby={titleError ? fieldId("title-error") : undefined}
          />
          {titleError && (
            <p id={fieldId("title-error")} role="alert" className={errorClass}>
              {titleError}
            </p>
          )}
        </div>
        {draft.cover && (
          <div className="mt-6 h-16 w-11 shrink-0 overflow-hidden rounded-md border border-slate-200 shadow-sm">
            <BookCover book={{ title: draft.title, kind: draft.kind, cover: draft.cover, isbn: "" }} variant="compact" />
          </div>
        )}
      </div>

      {split ? (
        <>
          <label htmlFor={fieldId("writer")} className="block text-sm text-slate-700">
            {t("addBook.writer")}
            <input id={fieldId("writer")} value={draft.writer} onChange={set("writer")} className={inputClass} />
          </label>
          <label htmlFor={fieldId("artist")} className="block text-sm text-slate-700">
            {t("addBook.artist")}
            <input id={fieldId("artist")} value={draft.artist} onChange={set("artist")} className={inputClass} />
          </label>
        </>
      ) : (
        <label htmlFor={fieldId("author")} className="block text-sm text-slate-700">
          {t("addBook.author")}
          <input
            id={fieldId("author")}
            value={draft.author}
            onChange={set("author")}
            className={inputClass}
            placeholder={t("addBook.authorPlaceholder")}
          />
        </label>
      )}

      <div className="grid grid-cols-2 gap-4">
        <label htmlFor={fieldId("kind")} className="block text-sm text-slate-700">
          {t("addBook.kind")}
          <select
            id={fieldId("kind")}
            value={draft.kind}
            onChange={(event) => onKindChange(event.target.value as BookKind)}
            className={inputClass}
          >
            {BOOK_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`collections.kind.${kind}` as const)}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={fieldId("year")} className="block text-sm text-slate-700">
          {t("addBook.year")}
          <input
            id={fieldId("year")}
            type="number"
            inputMode="numeric"
            value={draft.year}
            onChange={set("year")}
            className={inputClass}
          />
        </label>
      </div>

      <label htmlFor={fieldId("status")} className="block text-sm text-slate-700">
        {t("addBook.status")}
        <select id={fieldId("status")} value={draft.status} onChange={set("status")} className={inputClass}>
          {STATUS_ORDER.map((status) => (
            <option key={status} value={status}>
              {t(statusKey(status))}
            </option>
          ))}
        </select>
      </label>

      <AddBookMoreDetails
        draft={draft}
        onChange={onChange}
        open={props.moreOpen}
        onToggle={props.onMoreToggle}
      />
    </div>
  );
}
