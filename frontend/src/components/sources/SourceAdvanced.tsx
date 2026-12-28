import type { Dispatch, SetStateAction } from "react";
import { useI18n } from "../../i18n/I18nContext";
import type { SourceDefinition, Transport } from "../../services/sources/types";
import { Field, inputClass } from "./Field";
import { formatHeaders, parseHeaders } from "./sourceDraft";

/* How a source is asked, for all its answers: transport and headers. */
export function SourceAdvanced({
  definition,
  setDefinition,
}: {
  definition: SourceDefinition;
  setDefinition: Dispatch<SetStateAction<SourceDefinition>>;
}) {
  const { t } = useI18n();
  return (
    <details className="rounded-lg border border-slate-200 p-3">
      <summary className="cursor-pointer text-sm font-medium text-slate-700">{t("sources.advanced")}</summary>
      <div className="mt-3 space-y-3">
        <Field label={t("sources.transport")}>
          {(id) => (
            <select
              id={id}
              value={definition.transport}
              onChange={(e) => setDefinition((d) => ({ ...d, transport: e.target.value as Transport }))}
              className={inputClass}
            >
              <option value="browser">{t("sources.transport.browser")}</option>
              <option value="server">{t("sources.transport.server")}</option>
            </select>
          )}
        </Field>
        <Field label={t("sources.headers")} hint={t("sources.headersHint")}>
          {(id) => (
            <textarea
              id={id}
              rows={3}
              defaultValue={formatHeaders(definition.headers)}
              onChange={(e) => setDefinition((d) => ({ ...d, headers: parseHeaders(e.target.value) }))}
              className={`${inputClass} font-mono text-xs`}
            />
          )}
        </Field>
      </div>
    </details>
  );
}
