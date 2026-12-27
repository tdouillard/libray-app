import type { RefreshFields } from "../services/bookLookup";
import { useI18n } from "../i18n/I18nContext";
import type { MessageKey } from "../i18n";

const OPTIONS: Array<{ key: keyof RefreshFields; label: MessageKey }> = [
  { key: "title", label: "bookList.refresh.title" },
  { key: "originalTitle", label: "bookList.refresh.originalTitle" },
  { key: "author", label: "bookList.refresh.author" },
  { key: "volume", label: "bookList.refresh.volume" },
  { key: "publisher", label: "bookList.refresh.publisher" },
  { key: "editorCollection", label: "bookList.refresh.editorCollection" },
  { key: "cover", label: "bookList.refresh.cover" },
  { key: "category", label: "bookList.refresh.category" },
];

interface Props {
  value: RefreshFields;
  onChange: (next: RefreshFields) => void;
  disabled?: boolean;
}

/** One checkbox per field a metadata refresh may overwrite. */
export function RefreshFieldsPicker({ value, onChange, disabled }: Props) {
  const { t } = useI18n();
  return (
    <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" disabled={disabled}>
      <legend className="sr-only">{t("bookList.refresh.legend")}</legend>
      <span className="font-medium text-slate-600" aria-hidden="true">
        {t("bookList.refresh.update")}
      </span>
      {OPTIONS.map(({ key, label }) => (
        <label key={key} className="flex min-h-9 cursor-pointer items-center gap-1.5 text-slate-700">
          <input
            type="checkbox"
            checked={value[key]}
            onChange={(event) => onChange({ ...value, [key]: event.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
          />
          {t(label)}
        </label>
      ))}
    </fieldset>
  );
}
