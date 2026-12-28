import { useState, type FormEvent } from "react";
import { useI18n } from "../../i18n/I18nContext";
import type { Capability, SourceField, SourceFormat, SourceOperation, SourceRecord } from "../../services/sources/types";
import { describeError } from "./sourceErrors";
import { Field, buttonClass, inputClass } from "./Field";
import { SourceMapping } from "./SourceMapping";
import { SourceRecords } from "./SourceRecords";
import { formatWhere, parseWhere, withField, type Test } from "./sourceDraft";

interface Props {
  capability: Capability;
  /** What is asked when nothing was typed yet. */
  example: string;
  operation: SourceOperation;
  format: SourceFormat;
  /** The last answer read for this capability, if it was tested. */
  test?: Test;
  records: SourceRecord[];
  onTest: (query: string) => Promise<void>;
  onOperation: (change: (operation: SourceOperation) => SourceOperation) => void;
}

const INPUT_KEY = { isbn: "sources.input.isbn", search: "sources.input.search", series: "sources.input.series" } as const;

/* One answer of step 2: type an example, test it, see what was read, and place the fields that were not found. */
export function SourceTestCapability({ capability, example, operation, format, test, records, onTest, onOperation }: Props) {
  const { t } = useI18n();
  const [query, setQuery] = useState(test?.query ?? example);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onTest(query.trim());
    } catch (failure) {
      setError(describeError(failure, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 p-3">
      <h3 className="text-sm font-semibold text-slate-800">{t(`sources.answer.${capability}`)}</h3>
      <form onSubmit={run} className="space-y-3">
        <Field label={t(INPUT_KEY[capability])}>
          {(id) => <input id={id} value={query} onChange={(e) => setQuery(e.target.value)} className={inputClass} />}
        </Field>
        <button type="submit" disabled={busy || !query.trim()} className={buttonClass}>
          {busy ? t("sources.testing") : t("sources.test")}
        </button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {test && (
        <>
          <SourceRecords records={records} />
          <SourceMapping
            body={test.body}
            format={format}
            fields={operation.fields}
            onField={(field: SourceField, value) => onOperation((op) => ({ ...op, fields: withField(op.fields, field, value) }))}
          />
        </>
      )}
      <details className="rounded-lg border border-slate-200 p-2">
        <summary className="cursor-pointer text-sm text-slate-700">{t("sources.advanced")}</summary>
        <div className="mt-2 space-y-3">
          <Field label={t("sources.items")} hint={t("sources.itemsHint")}>
            {(id) => (
              <input
                id={id}
                value={operation.items}
                onChange={(e) => onOperation((op) => ({ ...op, items: e.target.value }))}
                className={`${inputClass} font-mono text-xs`}
              />
            )}
          </Field>
          <Field label={t("sources.where")} hint={t("sources.whereHint")}>
            {(id) => (
              <input
                id={id}
                defaultValue={formatWhere(operation.where)}
                onChange={(e) => onOperation((op) => ({ ...op, where: parseWhere(e.target.value) }))}
                className={`${inputClass} font-mono text-xs`}
              />
            )}
          </Field>
        </div>
      </details>
    </section>
  );
}
