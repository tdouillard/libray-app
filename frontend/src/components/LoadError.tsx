import { useI18n } from "../i18n/I18nContext";

/** Shown in place of the books when they could not be loaded: an empty page would look like a lost library. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div role="alert" className="rounded-3xl border border-amber-200 bg-amber-50 p-10 text-center">
      <p className="text-lg font-semibold text-amber-900">{t("error.loadTitle")}</p>
      <p className="mt-1 text-sm text-amber-800">{t("error.loadHint")}</p>
      <p className="mt-2 break-words text-xs text-amber-800">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-5 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-700"
      >
        {t("common.retry")}
      </button>
    </div>
  );
}
