import type { RefObject } from "react";
import { useI18n } from "../i18n/I18nContext";

interface ScanSaveBarProps {
  barRef: RefObject<HTMLDivElement>;
  /** Books the main button adds. */
  count: number;
  saving: boolean;
  saveError: string;
  /** Books the app picked for the user: tapping the line goes to the first one. */
  autoCount: number;
  /** Books already in the library, held back from the save. Zero hides the line. */
  ownedCount: number;
  pendingLookups: number;
  onSave: () => void;
  onShowAuto: () => void;
  onAddOwned: () => void;
}

/** The bar fixed at the bottom of the page: the save button, and what it leaves out or waits for. */
export function ScanSaveBar({
  barRef,
  count,
  saving,
  saveError,
  autoCount,
  ownedCount,
  pendingLookups,
  onSave,
  onShowAuto,
  onAddOwned,
}: ScanSaveBarProps) {
  const { t } = useI18n();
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
        {autoCount > 0 && (
          <button type="button" onClick={onShowAuto} className="text-xs font-semibold text-teal-800 underline">
            {t("scan.shelf.autoNotice", { n: autoCount })}
          </button>
        )}
        <button
          type="button"
          disabled={count === 0 || saving}
          onClick={onSave}
          className="w-full rounded-2xl bg-slate-900 py-3 text-base font-bold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {label}
        </button>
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
