import { useId } from "react";
import { useI18n } from "../i18n/I18nContext";
import { fieldChange, type BookDraft } from "./addBookForm";

const inputClass =
  "mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 outline-none transition focus:border-indigo-400 focus:bg-white";

interface AddBookMoreDetailsProps {
  draft: BookDraft;
  onChange: (patch: Partial<BookDraft>) => void;
  open: boolean;
  onToggle: (open: boolean) => void;
}

/** Volume, publisher, tags and description. Closed by default: most books need only the main fields. */
export function AddBookMoreDetails({ draft, onChange, open, onToggle }: AddBookMoreDetailsProps) {
  const { t } = useI18n();
  const id = useId();
  const fieldId = (name: string) => `${id}-${name}`;
  const set = (key: keyof BookDraft) => fieldChange(onChange, key);

  return (
    // A lookup that filled one of these fields opens the part (the drawer sets `open`).
    <details
      className="rounded-2xl border border-slate-200 px-4 py-3"
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary className="cursor-pointer select-none py-1 text-sm font-semibold text-slate-700">
        {t("addBook.moreDetails")}
      </summary>
      <div className="mt-3 space-y-4">
        <label htmlFor={fieldId("volume")} className="block text-sm text-slate-700">
          {t("addBook.volume")}
          <input id={fieldId("volume")} value={draft.volume} onChange={set("volume")} className={inputClass} />
        </label>
        <label htmlFor={fieldId("publisher")} className="block text-sm text-slate-700">
          {t("addBook.publisher")}
          <input id={fieldId("publisher")} value={draft.publisher} onChange={set("publisher")} className={inputClass} />
        </label>
        <div>
          <label htmlFor={fieldId("tags")} className="block text-sm text-slate-700">
            {t("addBook.tags")}
          </label>
          <input
            id={fieldId("tags")}
            value={draft.tags}
            onChange={set("tags")}
            aria-describedby={fieldId("tags-hint")}
            className={inputClass}
          />
          <p id={fieldId("tags-hint")} className="mt-1 text-xs text-slate-500">
            {t("addBook.tagsHint")}
          </p>
        </div>
        <label htmlFor={fieldId("description")} className="block text-sm text-slate-700">
          {t("addBook.description")}
          <textarea
            id={fieldId("description")}
            value={draft.description}
            onChange={set("description")}
            rows={4}
            className={inputClass}
            placeholder={t("addBook.descriptionPlaceholder")}
          />
        </label>
      </div>
    </details>
  );
}
