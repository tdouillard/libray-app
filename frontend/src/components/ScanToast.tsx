import { Link } from "react-router-dom";
import { useI18n } from "../i18n/I18nContext";

export interface ScanToastMessage {
  message: string;
  undo?: () => void;
  /** After a save: a link to the library. */
  libraryLink?: boolean;
}

interface ScanToastProps {
  toast: ScanToastMessage;
  /** Distance from the bottom of the screen, in px: above the save bar, whatever its height. */
  bottom: number;
  onDone: () => void;
}

/** A short message of the scan page. It sits above the save bar, so the bar's button is never covered. */
export function ScanToast({ toast, bottom, onDone }: ScanToastProps) {
  const { t } = useI18n();
  return (
    <div
      role="status"
      style={{ bottom }}
      className="fixed left-1/2 z-30 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl bg-slate-900 px-4 py-2.5 text-sm text-white shadow-lg"
    >
      <span className="min-w-0 break-words">{toast.message}</span>
      {toast.undo && (
        <button
          type="button"
          className="font-semibold text-indigo-300"
          onClick={() => {
            toast.undo?.();
            onDone();
          }}
        >
          {t("common.undo")}
        </button>
      )}
      {toast.libraryLink && (
        <Link to="/" className="font-semibold text-indigo-300" onClick={onDone}>
          {t("scanPage.viewLibrary")}
        </Link>
      )}
    </div>
  );
}
