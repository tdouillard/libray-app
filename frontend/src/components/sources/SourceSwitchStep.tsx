import { useI18n } from "../../i18n/I18nContext";
import { CAPABILITIES, type SourceDefinition } from "../../services/sources/types";
import { Field, inputClass } from "./Field";
import type { Settings } from "./sourceDraft";

interface Props {
  settings: Settings;
  patch: (change: Partial<Settings>) => void;
  definition: SourceDefinition;
}

/* Step 3: the limits (only for a source read from the server), the switch, and a summary before saving. */
export function SourceSwitchStep({ settings, patch, definition }: Props) {
  const { t } = useI18n();
  const server = definition.transport === "server";
  const answers = CAPABILITIES.filter((capability) => definition.operations[capability])
    .map((capability) => t(`sources.use.${capability}`))
    .join(", ");
  return (
    <div className="space-y-4">
      {server && (
        <>
          <Field label={t("sources.dailyLimit")} hint={t("sources.dailyLimitHint")}>
            {(id) => (
              <input
                id={id}
                type="number"
                min={1}
                inputMode="numeric"
                value={settings.dailyLimit}
                onChange={(e) => patch({ dailyLimit: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
          <Field label={t("sources.cacheDays")}>
            {(id) => (
              <input
                id={id}
                type="number"
                min={0}
                max={365}
                inputMode="numeric"
                value={settings.cacheDays}
                onChange={(e) => patch({ cacheDays: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
        </>
      )}
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={settings.enabled} onChange={(e) => patch({ enabled: e.target.checked })} className="h-4 w-4" />
        {t("sources.enabled")}
      </label>
      <p className="break-words rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
        {t("sources.summary", { name: settings.name.trim(), format: definition.format.toUpperCase(), answers })}
      </p>
    </div>
  );
}
