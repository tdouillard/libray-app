import type { RefreshProgress } from "../hooks/useMetadataRefresh";
import { useI18n } from "../i18n/I18nContext";

interface SelectionProgressProps {
  progress: RefreshProgress;
  onCancel: () => void;
  onDismiss: () => void;
}

/** A metadata refresh while it runs, then its result until the user dismisses it. Shown in place of the selection rows. */
export function SelectionProgress({ progress, onCancel, onDismiss }: SelectionProgressProps) {
  const { t } = useI18n();
  const { running, done, total, refreshed, changed, failed, cancelled, providers } = progress;
  const sources = Object.entries(providers);

  const summary = running
    ? t("bookList.progress.running", { done, total, refreshed, changed })
    : t(cancelled ? "bookList.progress.cancelled" : "bookList.progress.done", { refreshed, changed }) +
      (failed > 0 ? t("bookList.progress.failed", { failed }) : "");
  // A bar that does not divide by zero before the first book is counted.
  const percent = total > 0 ? (done / total) * 100 : 0;

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span role="status" className="flex min-w-0 items-center gap-2 font-medium text-indigo-900">
          {running && (
            <svg className="h-4 w-4 shrink-0 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
              <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </svg>
          )}
          {summary}
        </span>
        {running ? (
          <button
            type="button"
            onClick={onCancel}
            className="min-h-9 shrink-0 rounded-full border border-indigo-300 px-3 py-1 font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            {t("common.cancel")}
          </button>
        ) : (
          <button
            type="button"
            onClick={onDismiss}
            className="min-h-9 shrink-0 rounded-full border border-indigo-300 px-3 py-1 font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            {t("bookList.progress.dismiss")}
          </button>
        )}
      </div>

      {sources.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-indigo-900" aria-label={t("bookList.progress.sources")}>
          {sources.map(([name, stats]) => (
            <li key={name}>
              <span className="font-semibold">{name}</span>
              {t("bookList.progress.sourceCounts", { found: stats.found, notFound: stats.notFound })}
              {stats.error > 0 && (
                <span className="text-red-700">{t("bookList.progress.sourceError", { error: stats.error })}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-label={t("bookList.progress.bar")}
        className="mt-2 h-2 overflow-hidden rounded-full bg-indigo-100"
      >
        <div className="h-full rounded-full bg-indigo-600 transition-all" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
