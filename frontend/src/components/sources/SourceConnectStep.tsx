import type { Dispatch, SetStateAction } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { SOURCE_TEMPLATES } from "../../services/sources/templates";
import { usesKey } from "../../services/sources/definition";
import { CAPABILITIES, type CustomSource, type SourceDefinition } from "../../services/sources/types";
import { Field, inputClass } from "./Field";
import { SourceAdvanced } from "./SourceAdvanced";
import { EMPTY_TEMPLATES, patchOperation, setOperation, type Settings } from "./sourceDraft";

interface Props {
  settings: Settings;
  patch: (change: Partial<Settings>) => void;
  definition: SourceDefinition;
  setDefinition: Dispatch<SetStateAction<SourceDefinition>>;
  /** The source being edited; null for a new one. */
  editing: CustomSource | null;
  onTemplate: (id: string) => void;
}

/* Step 1: where the source is, what it answers, and its key. */
export function SourceConnectStep({ settings, patch, definition, setDefinition, editing, onTemplate }: Props) {
  const { t } = useI18n();
  const keyUrl = SOURCE_TEMPLATES.find((template) => template.id === settings.templateId)?.keyUrl;

  return (
    <div className="space-y-4">
      {!editing && (
        <Field label={t("sources.template")}>
          {(id) => (
            <select id={id} value={settings.templateId} onChange={(e) => onTemplate(e.target.value)} className={inputClass}>
              {SOURCE_TEMPLATES.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
              {EMPTY_TEMPLATES.map((empty) => (
                <option key={empty.id} value={empty.id}>
                  {t(`sources.template.${empty.id}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}

      <Field label={t("sources.name")} hint={settings.name.trim() ? undefined : t("sources.nameMissing")}>
        {(id) => <input id={id} value={settings.name} onChange={(e) => patch({ name: e.target.value })} className={inputClass} />}
      </Field>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-700">{t("sources.answers")}</legend>
        {CAPABILITIES.map((capability) => (
          <label key={capability} className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={definition.operations[capability] !== undefined}
              onChange={(e) => setDefinition((d) => setOperation(d, capability, e.target.checked))}
              className="h-4 w-4"
            />
            {t(`sources.answer.${capability}`)}
          </label>
        ))}
      </fieldset>

      {CAPABILITIES.filter((capability) => definition.operations[capability]).map((capability) => (
        <Field key={capability} label={t(`sources.address.${capability}`)} hint={capability === "isbn" ? t("sources.addressHint") : undefined}>
          {(id) => (
            <input
              id={id}
              type="url"
              value={definition.operations[capability]!.url}
              onChange={(e) =>
                setDefinition((d) => patchOperation(d, capability, (operation) => ({ ...operation, url: e.target.value })))
              }
              className={`${inputClass} font-mono text-xs`}
            />
          )}
        </Field>
      ))}

      {usesKey(definition) && (
        <Field label={t("sources.key")} hint={editing?.has_key ? t("sources.keyKeep") : undefined}>
          {(id) => (
            <input
              id={id}
              type="password"
              autoComplete="off"
              value={settings.key}
              onChange={(e) => patch({ key: e.target.value })}
              className={inputClass}
            />
          )}
        </Field>
      )}
      {keyUrl && (
        <a href={keyUrl} target="_blank" rel="noreferrer" className="text-sm text-indigo-600 underline">
          {t("sources.keyLink")}
        </a>
      )}

      <SourceAdvanced definition={definition} setDefinition={setDefinition} />
    </div>
  );
}
