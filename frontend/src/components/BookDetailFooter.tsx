import { useState } from "react";
import { useI18n } from "../i18n/I18nContext";

interface RefreshControls {
  refreshing: boolean;
  /** At least one field is ticked in the picker. */
  canRefresh: boolean;
  showOptions: boolean;
  onToggleOptions: () => void;
  onRefresh: () => void;
}

interface BookDetailFooterProps {
  onRemove: () => void;
  /** Given when metadata can be refreshed. */
  refresh?: RefreshControls;
  /** Given when the window can step through the books. */
  onNavigate?: (direction: -1 | 1) => void;
  onClose: () => void;
}

const ICON_BUTTON = "flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 text-sm hover:bg-slate-50";

/* Bottom bar. It wraps on a narrow screen; the step buttons and the refresh button are icon-only there. */
export function BookDetailFooter({ onRemove, refresh, onNavigate, onClose }: BookDetailFooterProps) {
  const { t } = useI18n();
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  return (
    <div className="relative flex flex-wrap items-center justify-between gap-1 border-t border-slate-200 bg-white/90 px-3 py-3 sm:gap-2 sm:px-8">
      <div className="flex flex-wrap items-center gap-1 sm:gap-2">
        {confirmingRemove ? (
          <>
            <span className="text-sm text-red-700">{t("bookDetail.confirmRemove")}</span>
            <button
              type="button"
              onClick={onRemove}
              className="h-9 rounded-full bg-red-600 px-3 text-sm font-semibold text-white hover:bg-red-500"
            >
              {t("bookDetail.removeYes")}
            </button>
            <button
              type="button"
              onClick={() => setConfirmingRemove(false)}
              className="h-9 rounded-full border border-slate-200 px-3 text-sm hover:bg-slate-50"
            >
              {t("common.cancel")}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setConfirmingRemove(true)}
              className="h-9 rounded-full px-2 text-sm font-medium text-red-600 hover:bg-red-50 sm:px-3"
            >
              {t("bookDetail.remove")}
            </button>
            {refresh && (
              <>
                <button
                  type="button"
                  onClick={refresh.onRefresh}
                  disabled={refresh.refreshing || !refresh.canRefresh}
                  aria-busy={refresh.refreshing}
                  className="flex h-9 items-center gap-2 whitespace-nowrap rounded-full border border-slate-200 px-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-70 sm:px-3"
                >
                  <svg
                    className={`h-4 w-4 ${refresh.refreshing ? "animate-spin" : ""}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path d="M21 12a9 9 0 1 1-3-6.7" />
                    <path d="M21 4v5h-5" />
                  </svg>
                  {/* Icon-only on a phone: the label stays for screen readers. */}
                  <span className="sr-only sm:not-sr-only">
                    {refresh.refreshing ? t("bookDetail.refreshing") : t("bookDetail.refresh")}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={refresh.onToggleOptions}
                  aria-expanded={refresh.showOptions}
                  aria-label={t("bookDetail.refreshFields")}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-sm text-slate-500 hover:bg-slate-50"
                >
                  {refresh.showOptions ? "▴" : "▾"}
                </button>
              </>
            )}
          </>
        )}
      </div>

      {/* ml-auto: when the bar wraps on a phone, these stay on the right. */}
      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        {onNavigate && (
          <>
            <button
              type="button"
              data-nav="previous"
              onClick={() => onNavigate(-1)}
              aria-label={t("bookDetail.previous")}
              className={ICON_BUTTON}
            >
              <span aria-hidden="true">←</span>
            </button>
            <button type="button" data-nav="next" onClick={() => onNavigate(1)} aria-label={t("bookDetail.next")} className={ICON_BUTTON}>
              <span aria-hidden="true">→</span>
            </button>
          </>
        )}
        <button
          type="button"
          data-autofocus
          onClick={onClose}
          className="h-9 rounded-full bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-700 sm:px-5"
        >
          {t("bookDetail.done")}
        </button>
      </div>
    </div>
  );
}
