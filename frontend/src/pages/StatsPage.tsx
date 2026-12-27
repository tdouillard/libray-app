import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { StatsGrid } from "../components/stats/StatsGrid";
import { useLibraryData } from "../hooks/useLibraryData";
import { useI18n } from "../i18n/I18nContext";
import { computeStats } from "../services/libraryStats";

/* Placeholder tiles and cards while the library loads. Pulsing is skipped for reduced motion. */
function StatsSkeleton() {
  const { t } = useI18n();
  return (
    <div aria-busy="true" className="space-y-6">
      <span className="sr-only" role="status">
        {t("stats.loading")}
      </span>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className="h-24 rounded-2xl bg-slate-200 motion-safe:animate-pulse" />
        ))}
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="h-56 rounded-2xl bg-slate-200 motion-safe:animate-pulse" />
        ))}
      </div>
    </div>
  );
}

export function StatsPage() {
  const { t } = useI18n();
  const { books, isLoading, loadError, refreshLibrary } = useLibraryData();
  const stats = useMemo(() => computeStats(books), [books]);

  let body: ReactNode;
  if (loadError) {
    body = (
      <div role="alert" className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <p className="font-semibold text-red-600">{t("stats.error.title")}</p>
        <p className="mt-1 text-sm text-slate-500">{loadError}</p>
        <button
          type="button"
          onClick={() => void refreshLibrary()}
          className="mt-4 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
        >
          {t("common.retry")}
        </button>
      </div>
    );
  } else if (isLoading) {
    body = <StatsSkeleton />;
  } else if (books.length === 0) {
    body = (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-10 text-center">
        <p className="text-lg font-semibold text-slate-800">{t("stats.empty.title")}</p>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">{t("stats.empty.body")}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            to="/"
            className="rounded-full bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700"
          >
            {t("stats.empty.books")}
          </Link>
          <Link
            to="/scan"
            className="rounded-full border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            {t("stats.empty.scan")}
          </Link>
        </div>
      </div>
    );
  } else {
    body = <StatsGrid stats={stats} />;
  }

  return (
    <div className="space-y-8">
      <header className="max-w-2xl">
        <p className="text-xs font-semibold uppercase tracking-wider text-violet-600">{t("stats.eyebrow")}</p>
        <h2 className="mt-1 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{t("stats.title")}</h2>
        <p className="mt-2 text-slate-500">{t("stats.subtitle")}</p>
      </header>
      {body}
    </div>
  );
}
