import type { Dispatch, SetStateAction } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { CAPABILITIES, type SourceDefinition, type Transport } from "../../services/sources/types";
import { Field, inputClass } from "./Field";
import { formatHeaders, parseHeaders, patchOperation } from "./sourceDraft";

/* The details of how a source is asked: transport, headers, and per answer the method and the JSON body. */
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
        {CAPABILITIES.filter((capability) => definition.operations[capability]).map((capability) => {
          const operation = definition.operations[capability]!;
          return (
            <div key={capability} className="space-y-2 rounded-lg bg-slate-50 p-2">
              <p className="text-xs font-semibold text-slate-600">{t(`sources.answer.${capability}`)}</p>
              <Field label={t("sources.method")}>
                {(id) => (
                  <select
                    id={id}
                    value={operation.method}
                    onChange={(e) =>
                      setDefinition((d) => patchOperation(d, capability, (op) => ({ ...op, method: e.target.value as "GET" | "POST" })))
                    }
                    className={inputClass}
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                  </select>
                )}
              </Field>
              {operation.method === "POST" && (
                <Field label={t("sources.body")} hint={t("sources.bodyHint")}>
                  {(id) => (
                    <textarea
                      id={id}
                      rows={3}
                      value={operation.body ?? ""}
                      onChange={(e) => setDefinition((d) => patchOperation(d, capability, (op) => ({ ...op, body: e.target.value })))}
                      className={`${inputClass} font-mono text-xs`}
                    />
                  )}
                </Field>
              )}
            </div>
          );
        })}
      </div>
    </details>
  );
}
