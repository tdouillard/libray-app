import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useI18n } from "../i18n/I18nContext";
import { BOOK_KINDS, type Book } from "../types";
import { changesOf, draftFromBook, isDirty, type DraftError, type EditDraft } from "./bookEditDraft";
import { EDIT_INPUT, EditField } from "./BookEditField";

interface BookEditFormProps {
  book: Book;
  /** Gets the changed fields only. A rejection keeps the form open with the typed text. */
  onSave: (updates: Partial<Book>) => Promise<void> | void;
  /** Leaves the edit mode: after a save, when nothing changed, or when the changes are discarded. */
  onLeave: () => void;
}

/** The edit form of the book window. Escape or Cancel asks before dropping typed changes. */
export function BookEditForm({ book, onSave, onLeave }: BookEditFormProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<EditDraft>(() => draftFromBook(book));
  const [fieldError, setFieldError] = useState<DraftError | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const dirty = isDirty(book, draft);
  const split = draft.kind !== "Book";

  useEffect(() => {
    if (confirmingDiscard) keepEditingRef.current?.focus();
  }, [confirmingDiscard]);

  const set = (key: keyof EditDraft) => (value: string) => setDraft((current) => ({ ...current, [key]: value }));

  const askOrLeave = () => {
    if (dirty) setConfirmingDiscard(true);
    else onLeave();
  };

  const save = async () => {
    if (saving) return;
    const result = changesOf(book, draft);
    setFieldError(result.error);
    if (result.error) return;
    if (Object.keys(result.updates).length === 0) {
      onLeave();
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(result.updates);
    } catch (error) {
      // The form stays open with what was typed, so the save can be retried.
      setSaveError(t("error.saveFailed", { message: error instanceof Error ? error.message : t("error.generic") }));
      setSaving(false);
      return;
    }
    setSaving(false);
    onLeave();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Escape") return;
    // Escape leaves the edit form, not the window around it.
    event.stopPropagation();
    if (confirmingDiscard) setConfirmingDiscard(false);
    else askOrLeave();
  };

  return (
    <form
      aria-label={t("bookDetail.editForm")}
      className="space-y-3 rounded-2xl border border-slate-200 bg-white/80 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onKeyDown={onKeyDown}
    >
      <h2 id="book-detail-title" className="sr-only">
        {t("bookDetail.editingTitle", { title: book.title })}
      </h2>
      <EditField label={t("bookDetail.field.title")} value={draft.title} onChange={set("title")} required autoFocus />
      <EditField label={t("bookDetail.field.originalTitle")} value={draft.originalTitle} onChange={set("originalTitle")} />
      {split ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <EditField label={t("bookDetail.field.writer")} value={draft.writer} onChange={set("writer")} />
          <EditField label={t("bookDetail.field.artist")} value={draft.artist} onChange={set("artist")} />
        </div>
      ) : (
        <EditField label={t("bookDetail.field.author")} value={draft.author} onChange={set("author")} />
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <EditField
          label={t("bookDetail.field.volume")}
          value={draft.volume}
          onChange={set("volume")}
          placeholder={t("bookDetail.field.volumeHint")}
        />
        <EditField label={t("bookDetail.field.publisher")} value={draft.publisher} onChange={set("publisher")} />
      </div>
      <EditField label={t("bookDetail.field.editorCollection")} value={draft.editorCollection} onChange={set("editorCollection")} />
      <label className="block text-sm font-medium text-slate-700">
        {t("bookDetail.field.kind")}
        <select
          value={draft.kind}
          onChange={(event) => setDraft((current) => ({ ...current, kind: event.target.value as Book["kind"] }))}
          className={`${EDIT_INPUT} bg-white`}
        >
          {BOOK_KINDS.map((option) => (
            <option key={option} value={option}>
              {t(`collections.kind.${option}` as "collections.kind.Book")}
            </option>
          ))}
        </select>
      </label>
      <EditField
        label={t("bookDetail.field.cover")}
        type="url"
        value={draft.cover}
        onChange={set("cover")}
        placeholder={t("bookDetail.field.coverHint")}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <EditField
          label={t("bookDetail.field.isbn")}
          value={draft.isbn}
          onChange={set("isbn")}
          error={fieldError === "isbn" ? t("bookDetail.invalidIsbn") : undefined}
        />
        <EditField
          label={t("bookDetail.field.year")}
          value={draft.year}
          onChange={set("year")}
          inputMode="numeric"
          error={fieldError === "year" ? t("bookDetail.invalidYear") : undefined}
        />
      </div>
      <EditField label={t("bookDetail.field.tags")} value={draft.tags} onChange={set("tags")} hint={t("bookDetail.field.tagsHint")} />
      <label className="block text-sm font-medium text-slate-700">
        {t("bookDetail.field.description")}
        <textarea
          value={draft.description}
          onChange={(event) => set("description")(event.target.value)}
          rows={5}
          className={`${EDIT_INPUT} resize-y`}
        />
      </label>

      {saveError && (
        <p role="alert" className="text-sm text-red-600">
          {saveError}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {confirmingDiscard ? (
          <>
            <span role="alert" className="text-sm text-slate-700">
              {t("bookDetail.discardQuestion")}
            </span>
            <button
              ref={keepEditingRef}
              type="button"
              onClick={() => setConfirmingDiscard(false)}
              className="rounded-full border border-slate-200 px-4 py-2 text-sm hover:bg-slate-50"
            >
              {t("bookDetail.keepEditing")}
            </button>
            <button type="button" onClick={onLeave} className="rounded-full px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50">
              {t("bookDetail.discard")}
            </button>
          </>
        ) : (
          <>
            <button
              type="submit"
              disabled={saving}
              aria-busy={saving}
              className="rounded-full bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
            >
              {saving ? t("bookDetail.saving") : t("common.save")}
            </button>
            <button
              type="button"
              onClick={askOrLeave}
              disabled={saving}
              className="rounded-full border border-slate-200 px-4 py-2 text-sm hover:bg-slate-50"
            >
              {t("common.cancel")}
            </button>
          </>
        )}
      </div>
    </form>
  );
}
