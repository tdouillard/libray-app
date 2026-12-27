import { useId, type RefObject } from "react";
import { useI18n } from "../i18n/I18nContext";

interface AddBookFooterProps {
  /** The in-place question "Discard this book?" is on screen. */
  askDiscard: boolean;
  keepEditingRef: RefObject<HTMLButtonElement>;
  onKeepEditing: () => void;
  onDiscard: () => void;
  saveError: string;
  /** Title of the last book added with "Add another". */
  addedTitle: string;
  addAnother: boolean;
  onAddAnotherChange: (value: boolean) => void;
  onCancel: () => void;
  saving: boolean;
  saveLabel: string;
}

/** Bottom of the add-book dialog: the discard question, the last result, "Add another" and the buttons. */
export function AddBookFooter(props: AddBookFooterProps) {
  const { t } = useI18n();
  const discardId = useId();
  const { askDiscard, saveError, addedTitle, addAnother, saving, saveLabel } = props;

  return (
    <div className="border-t border-slate-200 px-6 py-4">
      {askDiscard && (
        <div role="group" aria-labelledby={discardId} className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p id={discardId} className="font-semibold text-slate-900">
            {t("addBook.discardTitle")}
          </p>
          <p className="mt-1 text-sm text-slate-600">{t("addBook.discardBody")}</p>
          <div className="mt-3 flex justify-end gap-2">
            <button
              ref={props.keepEditingRef}
              type="button"
              onClick={props.onKeepEditing}
              className="rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              {t("addBook.keepEditing")}
            </button>
            <button
              type="button"
              onClick={props.onDiscard}
              className="rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-red-600 transition hover:bg-red-50"
            >
              {t("addBook.discard")}
            </button>
          </div>
        </div>
      )}

      {saveError && (
        <p role="alert" className="mb-3 text-sm text-red-600">
          {saveError}
        </p>
      )}
      {addedTitle && !saveError && (
        <p role="status" className="mb-3 text-sm text-emerald-700">
          {t("addBook.added", { title: addedTitle })}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={addAnother}
            onChange={(event) => props.onAddAnotherChange(event.target.checked)}
            className="h-4 w-4 accent-indigo-600"
          />
          {t("addBook.addAnother")}
        </label>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={props.onCancel}
            className="rounded-full border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-full bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-70"
          >
            {saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
