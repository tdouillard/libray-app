import { useI18n } from "../../i18n/I18nContext";
import type { MappingSuggestion } from "../../services/sources/readAnswer";
import type { SourceField, SourceOperation } from "../../services/sources/types";
import { Field, inputClass } from "./Field";

/* Where the given fields of a book are found in the answer. The choices are the paths of the last answer, with a sample
   of their value; a value the answer does not have any more stays in the list so that nothing is lost. */
export function SourceMapping({
  show,
  required,
  paths,
  fields,
  onField,
}: {
  show: SourceField[];
  required: SourceField[];
  paths: MappingSuggestion["paths"];
  fields: SourceOperation["fields"];
  onField: (field: SourceField, value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      {show.map((field) => {
        const value = fields[field] ?? "";
        const missing = !value && required.includes(field);
        return (
          <Field key={field} label={t(`sources.field.${field}`)} hint={missing ? t("sources.fieldRequired") : undefined}>
            {(id) => (
              <select
                id={id}
                value={value}
                aria-invalid={missing}
                onChange={(e) => onField(field, e.target.value)}
                className={`${inputClass} ${missing ? "border-red-600" : ""}`}
              >
                <option value="">{t("sources.none")}</option>
                {paths.map(({ path, sample }) => (
                  <option key={path} value={path}>
                    {sample ? `${path} (${sample})` : path}
                  </option>
                ))}
                {value && !paths.some((p) => p.path === value) && <option value={value}>{value}</option>}
              </select>
            )}
          </Field>
        );
      })}
    </div>
  );
}
