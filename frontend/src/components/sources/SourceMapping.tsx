import { useMemo } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { suggestMapping } from "../../services/sources/readAnswer";
import { SOURCE_FIELDS, type SourceField, type SourceFormat, type SourceOperation } from "../../services/sources/types";
import { Field, inputClass } from "./Field";

/* Where each field of a book is found in the answer. The choices are the paths of the last answer, with a sample of
   their value; a value the answer does not have any more stays in the list so that nothing is lost. */
export function SourceMapping({
  body,
  format,
  fields,
  onField,
}: {
  body: string;
  format: SourceFormat;
  fields: SourceOperation["fields"];
  onField: (field: SourceField, value: string) => void;
}) {
  const { t } = useI18n();
  const paths = useMemo(() => suggestMapping(body, format).paths, [body, format]);
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-slate-700">{t("sources.mapping")}</p>
      {SOURCE_FIELDS.map((field) => {
        const value = fields[field] ?? "";
        return (
          <Field key={field} label={t(`sources.field.${field}`)}>
            {(id) => (
              <select id={id} value={value} onChange={(e) => onField(field, e.target.value)} className={inputClass}>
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
