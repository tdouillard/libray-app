import { useCallback, useEffect, useRef, useState } from "react";
import { getLocale } from "../i18n";
import { useI18n } from "../i18n/I18nContext";
import { deleteErrorLogs, ERROR_SOURCES, ERRORS_PER_PAGE, fetchErrorLogs, type ErrorLog } from "../services/errorLogAdmin";
import type { ErrorSource } from "../services/errorLogs";

/* The errors of the app, for all users, in the settings page. Only administrators get this section. */

const buttonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
const dangerClass = "rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50";
const codeClass = "max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-100 p-2 font-mono text-xs text-slate-800";

export function ErrorLogPanel() {
  const { t } = useI18n();
  const [source, setSource] = useState<ErrorSource | "all">("all");
  const [logs, setLogs] = useState<ErrorLog[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  // Only the latest request answers: a slow one must not bring back the previous filter.
  const latest = useRef(0);

  const load = useCallback(async (from: ErrorSource | "all", before?: ErrorLog) => {
    const request = ++latest.current;
    setBusy(true);
    setError("");
    try {
      const page = await fetchErrorLogs(from, before);
      if (request !== latest.current) return;
      setLogs((shown) => (before ? [...shown, ...page] : page));
      setMore(page.length === ERRORS_PER_PAGE);
    } catch (e) {
      if (request === latest.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (request === latest.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    setLogs([]);
    setMore(false);
    void load(source);
    return () => {
      latest.current += 1;
    };
  }, [source, load]);

  const remove = async (id: string | "all") => {
    if (id === "all" && !window.confirm(t("errors.confirmClear"))) return;
    setError("");
    try {
      await deleteErrorLogs(id);
      if (id === "all") {
        setLogs([]);
        setMore(false);
      } else setLogs((shown) => shown.filter((log) => log.id !== id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const copy = async (log: ErrorLog) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(log, null, 2));
      setCopied(log.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          {t("errors.source")}
          <select value={source} onChange={(e) => setSource(e.target.value as ErrorSource | "all")} className="rounded-lg border border-slate-300 bg-white px-2 py-1.5">
            <option value="all">{t("errors.all")}</option>
            {ERROR_SOURCES.map((name) => (
              <option key={name} value={name}>
                {t(`errors.source.${name}`)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => void load(source)} disabled={busy} className={buttonClass}>
          {t("errors.refresh")}
        </button>
        <button type="button" onClick={() => void remove("all")} disabled={busy || logs.length === 0} className={dangerClass}>
          {t("errors.clearAll")}
        </button>
      </div>

      {error && <p role="alert" className="text-sm text-red-600">{t("errors.failed", { message: error })}</p>}
      {!busy && !error && logs.length === 0 && <p className="text-sm text-slate-500">{t("errors.empty")}</p>}

      <ul className="space-y-2">
        {logs.map((log) => (
          <li key={log.id}>
            <details className="rounded-lg border border-slate-200 bg-white">
              <summary className="cursor-pointer px-3 py-2 text-sm">
                <span className="break-words font-medium text-slate-900">
                  {log.name}: {log.message}
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  {new Date(log.occurred_at).toLocaleString(getLocale())} · {t(`errors.source.${log.source}`)} · {log.app_version}
                </span>
              </summary>
              <div className="space-y-2 border-t border-slate-200 px-3 py-2 text-xs text-slate-600">
                <p className="break-words">{log.user_agent}</p>
                <p>
                  {t("errors.user")} <span className="font-mono">{log.user_id.slice(0, 8)}</span> · {t("errors.page")} <span className="font-mono">{log.page}</span>
                </p>
                {(log.context.steps?.length ?? 0) > 0 && (
                  <p className="break-words">
                    {t("errors.steps")} <span className="font-mono">{log.context.steps!.map(({ step }) => step).join(" → ")}</span>
                  </p>
                )}
                {log.stack && <pre className={codeClass}>{log.stack}</pre>}
                <pre className={codeClass}>{JSON.stringify({ ...log.context, steps: undefined }, null, 2)}</pre>
                <div className="flex gap-2">
                  <button type="button" onClick={() => void copy(log)} className={buttonClass}>
                    {copied === log.id ? t("errors.copied") : t("errors.copy")}
                  </button>
                  <button type="button" onClick={() => void remove(log.id)} className={dangerClass}>
                    {t("errors.delete")}
                  </button>
                </div>
              </div>
            </details>
          </li>
        ))}
      </ul>

      {busy && <p className="text-sm text-slate-500">{t("errors.loading")}</p>}
      {more && !busy && (
        <button type="button" onClick={() => void load(source, logs[logs.length - 1])} className={buttonClass}>
          {t("errors.older")}
        </button>
      )}
    </div>
  );
}
