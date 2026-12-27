import type { RefreshOneResult } from "../hooks/useMetadataRefresh";
import type { ProviderStatus, RefreshOutcome } from "../services/bookLookup";
import type { MessageKey } from "../i18n";
import { useI18n } from "../i18n/I18nContext";

const OUTCOME_KEYS: Record<RefreshOutcome, MessageKey> = {
  updated: "bookDetail.outcome.updated",
  unchanged: "bookDetail.outcome.unchanged",
  "not-found": "bookDetail.outcome.notFound",
  "no-isbn": "bookDetail.outcome.noIsbn",
  error: "bookDetail.outcome.error",
};

const SOURCE_KEYS: Record<ProviderStatus, MessageKey> = {
  found: "bookDetail.source.found",
  "not-found": "bookDetail.source.notFound",
  error: "bookDetail.source.error",
};

/** What a metadata refresh found, and which catalogues were asked. */
export function BookRefreshResult({ result }: { result: RefreshOneResult }) {
  const { t } = useI18n();
  return (
    <div role="status" className="relative border-t border-slate-200 bg-slate-50 px-6 py-3 text-sm sm:px-8">
      <p className="font-semibold text-slate-800">{t(OUTCOME_KEYS[result.outcome])}</p>
      {result.trace.length > 0 && (
        <ul className="mt-2 space-y-1" aria-label={t("bookDetail.sources")}>
          {result.trace.map((entry) => (
            <li key={entry.name} className="flex items-center justify-between gap-4">
              {entry.status === "found" && entry.url ? (
                <a
                  href={entry.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-indigo-600 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-500"
                >
                  {entry.name} ↗
                </a>
              ) : (
                <span className="text-slate-600">{entry.name}</span>
              )}
              <span
                className={`font-medium ${
                  entry.status === "found" ? "text-emerald-700" : entry.status === "error" ? "text-red-700" : "text-slate-500"
                }`}
              >
                {t(SOURCE_KEYS[entry.status])}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
