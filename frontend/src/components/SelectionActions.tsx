import { useId, useMemo, useState } from "react";
import { STATUS_ORDER, statusKey } from "../bookStatus";
import { hasNoCover } from "../hooks/useMetadataRefresh";
import { useI18n } from "../i18n/I18nContext";
import { ALL_REFRESH_FIELDS } from "../services/bookLookup";
import type { RefreshFields } from "../services/bookLookup";
import type { Book, BookStatus, Collection } from "../types";
import { RefreshFieldsPicker } from "./RefreshFieldsPicker";

const selectClass =
  "min-h-9 rounded-full border border-indigo-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 outline-none focus:border-indigo-400 disabled:opacity-50";
const labelClass = "font-semibold text-indigo-900";
const primaryClass =
  "min-h-9 rounded-full bg-indigo-600 px-3 py-1 font-semibold text-white hover:bg-indigo-500 disabled:opacity-50";
const secondaryClass =
  "min-h-9 rounded-full border border-indigo-300 px-3 py-1 font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50";

interface SelectionActionsProps {
  /** The whole library: "refresh without cover" looks at all of it, not at the books the page shows. */
  library: Book[];
  checked: Book[];
  collections: Collection[];
  busy: boolean;
  onSetStatus: (books: Book[], status: BookStatus) => void;
  onAddToCollection: (books: Book[], collectionId: string) => void;
  onRefresh: (books: Book[], fields: RefreshFields) => void;
  onRemove: (books: Book[]) => void;
}

/** The bulk actions on the checked books: status, collection, metadata refresh and removal. */
export function SelectionActions({
  library,
  checked,
  collections,
  busy,
  onSetStatus,
  onAddToCollection,
  onRefresh,
  onRemove,
}: SelectionActionsProps) {
  const { t } = useI18n();
  const statusId = useId();
  const collectionId = useId();
  const refreshPanelId = useId();
  const [refreshOpen, setRefreshOpen] = useState(false);
  const [fields, setFields] = useState<RefreshFields>(ALL_REFRESH_FIELDS);
  const [askingRemove, setAskingRemove] = useState(false);

  const count = checked.length;
  const noneChecked = count === 0;
  const noFieldChosen = !Object.values(fields).some(Boolean);
  const withoutCover = useMemo(() => library.filter(hasNoCover), [library]);
  const bulkOff = busy || noneChecked;
  // The question closes by itself when the selection empties (e.g. "Clear selection").
  const confirming = askingRemove && !noneChecked;

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-dashed border-indigo-200 pt-3">
      <label htmlFor={statusId} className={labelClass}>
        {t("bookList.selection.setStatus")}
      </label>
      {/* Choosing a status applies it at once; the placeholder comes back so the same choice can be made again. */}
      <select
        id={statusId}
        value=""
        disabled={bulkOff}
        className={selectClass}
        onChange={(event) => {
          const next = event.target.value as BookStatus | "";
          if (next) onSetStatus(checked, next);
        }}
      >
        <option value="">{t("bookList.selection.choose")}</option>
        {STATUS_ORDER.map((status) => (
          <option key={status} value={status}>
            {t(statusKey(status))}
          </option>
        ))}
      </select>

      {collections.length > 0 && (
        <>
          <label htmlFor={collectionId} className={labelClass}>
            {t("bookList.selection.addToCollection")}
          </label>
          <select
            id={collectionId}
            value=""
            disabled={bulkOff}
            className={selectClass}
            onChange={(event) => {
              if (event.target.value) onAddToCollection(checked, event.target.value);
            }}
          >
            <option value="">{t("bookList.selection.choose")}</option>
            {collections.map((collection) => (
              <option key={collection.id} value={collection.id}>
                {collection.name}
              </option>
            ))}
          </select>
        </>
      )}

      <div className="ml-auto flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={refreshOpen}
          aria-controls={refreshPanelId}
          onClick={() => setRefreshOpen((open) => !open)}
          disabled={busy}
          className={`${secondaryClass} ${refreshOpen ? "bg-indigo-100" : ""}`}
        >
          {t("bookList.selection.refreshMetadata")}
        </button>

        {confirming ? (
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-red-600">
              {t(count === 1 ? "bookList.selection.removeOne" : "bookList.selection.removeMany", { n: count })}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setAskingRemove(false);
                onRemove(checked);
              }}
              className="min-h-9 rounded-full bg-red-600 px-3 py-1 font-semibold text-white hover:bg-red-500 disabled:opacity-50"
            >
              {t("bookList.selection.removeConfirm")}
            </button>
            <button
              type="button"
              onClick={() => setAskingRemove(false)}
              className="min-h-9 rounded-full px-3 py-1 font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              {t("common.cancel")}
            </button>
          </span>
        ) : (
          <button
            type="button"
            disabled={bulkOff}
            onClick={() => setAskingRemove(true)}
            className="min-h-9 rounded-full border border-indigo-300 bg-white px-3 py-1 font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
          >
            {t("bookList.selection.remove")}
          </button>
        )}
      </div>

      {refreshOpen && (
        <div id={refreshPanelId} className="w-full rounded-xl border border-indigo-200 bg-white p-3">
          <RefreshFieldsPicker value={fields} onChange={setFields} disabled={busy} />
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={bulkOff || noFieldChosen}
              onClick={() => onRefresh(checked, fields)}
              className={primaryClass}
            >
              {t("bookList.selection.refreshSelected", { n: count })}
            </button>
            <button
              type="button"
              disabled={busy || noFieldChosen || withoutCover.length === 0}
              onClick={() => onRefresh(withoutCover, fields)}
              className={primaryClass}
            >
              {t("bookList.selection.refreshWithoutCover", { n: withoutCover.length })}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
