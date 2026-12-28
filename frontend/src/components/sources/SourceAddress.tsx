import { useI18n } from "../../i18n/I18nContext";
import type { Capability, SourceOperation } from "../../services/sources/types";
import { Field, inputClass } from "./Field";

/* Where one answer is asked: its address, and under Advanced its method and its JSON body. */
export function SourceAddress({
  capability,
  operation,
  onOperation,
}: {
  capability: Capability;
  operation: SourceOperation;
  onOperation: (change: (operation: SourceOperation) => SourceOperation) => void;
}) {
  const { t } = useI18n();
  const post = operation.method === "POST";
  return (
    <section className="space-y-3 rounded-lg border border-slate-200 p-3">
      <Field label={t(`sources.address.${capability}`)} hint={t(post ? "sources.addressPostHint" : "sources.addressHint")}>
        {(id) => (
          <input
            id={id}
            type="url"
            value={operation.url}
            onChange={(e) => onOperation((op) => ({ ...op, url: e.target.value }))}
            className={`${inputClass} font-mono text-xs`}
          />
        )}
      </Field>
      <details className="rounded-lg border border-slate-200 p-2">
        <summary className="cursor-pointer text-sm text-slate-700">{t("sources.advanced")}</summary>
        <div className="mt-2 space-y-3">
          <Field label={t("sources.method")}>
            {(id) => (
              <select
                id={id}
                value={operation.method}
                // A GET has no body: one left behind would make the definition invalid.
                onChange={(e) =>
                  onOperation(({ body, ...op }) => (e.target.value === "POST" ? { ...op, method: "POST", body: body ?? "" } : { ...op, method: "GET" }))
                }
                className={inputClass}
              >
                <option value="GET">GET</option>
                <option value="POST">POST</option>
              </select>
            )}
          </Field>
          {post && (
            <Field label={t("sources.body")} hint={t("sources.bodyHint")}>
              {(id) => (
                <textarea
                  id={id}
                  rows={5}
                  value={operation.body ?? ""}
                  onChange={(e) => onOperation((op) => ({ ...op, body: e.target.value }))}
                  className={`${inputClass} font-mono text-xs`}
                />
              )}
            </Field>
          )}
        </div>
      </details>
    </section>
  );
}
