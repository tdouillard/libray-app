import { useState } from "react";
import { useI18n } from "../i18n/I18nContext";

interface ScanRestoreNoticeProps {
  /** Books the draft brought back when the page opened. */
  count: number;
  onClear: () => void;
  onDismiss: () => void;
}

/** Said once, when the page opens with the batch of the last visit. Emptying the list asks first, in place. */
export function ScanRestoreNotice({ count, onClear, onDismiss }: ScanRestoreNoticeProps) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-900">
      {asking ? (
        <>
          <p className="min-w-0 flex-1 font-semibold">{t("scanPage.clearAsk")}</p>
          <button
            type="button"
            onClick={() => setAsking(false)}
            className="min-h-[36px] rounded-full px-3 text-sm font-semibold text-slate-700"
          >
            {t("common.cancel")}
          </button>
          <button type="button" onClick={onClear} className="min-h-[36px] rounded-full bg-red-700 px-3 text-sm font-semibold text-white">
            {t("scanPage.clearYes")}
          </button>
        </>
      ) : (
        <>
          <p className="min-w-0 flex-1">{t(count === 1 ? "scanPage.restoredOne" : "scanPage.restoredMany", { n: count })}</p>
          <button type="button" onClick={() => setAsking(true)} className="min-h-[36px] rounded-full px-3 text-sm font-semibold text-indigo-700 underline">
            {t("scanPage.clearList")}
          </button>
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={onDismiss}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-600 hover:bg-white"
          >
            ✕
          </button>
        </>
      )}
    </div>
  );
}
