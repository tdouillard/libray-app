import { useEffect, useState, type RefObject } from "react";
import { useI18n } from "../i18n/I18nContext";

interface ScanSaveBarProps {
  barRef: RefObject<HTMLDivElement>;
  /** Books the main button adds. */
  count: number;
  saving: boolean;
  saveError: string;
  /** Books of the review list not validated yet: they are not added. Zero hides the line. */
  pendingCount: number;
  /** Books already in the library, held back from the save. Zero hides the line. */
  ownedCount: number;
  pendingLookups: number;
  onSave: () => void;
  /** Opens the books not validated yet (the line is tapped). */
  onShowPending: () => void;
  onAddOwned: () => void;
}

/** The bar fixed at the bottom of the page: the save button, and what it leaves out or waits for. */
export function ScanSaveBar({
  barRef,
  count,
  saving,
  saveError,
  pendingCount,
  ownedCount,
  pendingLookups,
  onSave,
  onShowPending,
  onAddOwned,
}: ScanSaveBarProps) {
  const { t } = useI18n();
  // Adding to the library asks first, in place: the question replaces the save button.
  const [asking, setAsking] = useState(false);
  // Emptied or saving: the question closes by itself.
  useEffect(() => {
    if (count === 0 || saving) setAsking(false);
  }, [count, saving]);
  const question = t(count === 1 ? "scanPage.saveAskOne" : "scanPage.saveAskMany", { n: count });
  const label = saving
    ? t("scanPage.saving")
    : saveError
      ? t(count === 1 ? "scanPage.retryOne" : "scanPage.retryMany", { n: count })
      : t(count === 1 ? "scanPage.saveOne" : "scanPage.saveMany", { n: count });

  return (
    <div ref={barRef} className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white px-4 py-3">
      <div className="mx-auto flex max-w-xl flex-col items-center gap-1">
        {saveError && (
          <p className="text-sm text-red-600" role="alert">
            {saveError}
          </p>
        )}
        {pendingCount > 0 && (
          <button type="button" onClick={onShowPending} className="text-xs font-semibold text-slate-700 underline">
            {t(pendingCount === 1 ? "scanPage.pendingOne" : "scanPage.pendingMany", { n: pendingCount })}
          </button>
        )}
        {asking && count > 0 && !saving ? (
          <div role="group" aria-label={question} className="flex w-full flex-col gap-2">
            <p className="text-center text-sm font-semibold text-slate-900">{question}</p>
            <div className="flex w-full gap-2">
              <button
                type="button"
                onClick={() => setAsking(false)}
                className="min-h-[44px] flex-1 rounded-2xl border border-slate-300 bg-white text-base font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  setAsking(false);
                  onSave();
                }}
                className="min-h-[44px] flex-1 rounded-2xl bg-emerald-700 text-base font-bold text-white transition hover:bg-emerald-800"
              >
                {t("scanPage.saveYes")}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={count === 0 || saving}
            onClick={() => setAsking(true)}
            className="w-full rounded-2xl bg-slate-900 py-3 text-base font-bold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {label}
          </button>
        )}
        {ownedCount > 0 && (
          <p className="flex flex-wrap items-center justify-center gap-x-2 text-center text-xs text-slate-600">
            <span>{t(ownedCount === 1 ? "scanPage.ownedOne" : "scanPage.ownedMany", { n: ownedCount })}</span>
            <button type="button" onClick={onAddOwned} className="min-h-[36px] font-semibold text-indigo-700 underline">
              {t("scanPage.addOwned")}
            </button>
          </p>
        )}
        {pendingLookups > 0 && (
          <p className="text-xs text-slate-500">{t(pendingLookups === 1 ? "scanPage.lookupsOne" : "scanPage.lookupsMany", { n: pendingLookups })}</p>
        )}
      </div>
    </div>
  );
}
