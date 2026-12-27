import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n/I18nContext";

/* Short messages at the bottom of the page ("3 books removed · Undo"). One at a time: a new one replaces the last. */

export interface ToastOptions {
  message: string;
  tone?: "info" | "error";
  /** A button in the message, such as Undo. The message closes when it is used. */
  action?: { label: string; onClick: () => void };
  /** How long it stays, in ms. A message with an action stays longer by default. */
  duration?: number;
}

/** Null takes the message away. */
type ShowToast = (toast: ToastOptions | null) => void;

const ToastContext = createContext<ShowToast>(() => undefined);

const SHORT_MS = 4000;
const ACTION_MS = 8000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [toast, setToast] = useState<(ToastOptions & { id: number }) | null>(null);
  // The pointer or the focus on the message keeps it: Undo must not vanish under the finger.
  const [held, setHeld] = useState(false);
  const nextId = useRef(0);

  const show = useCallback<ShowToast>((next) => {
    nextId.current += 1;
    setHeld(false);
    setToast(next && { ...next, id: nextId.current });
  }, []);

  useEffect(() => {
    if (!toast || held) return;
    const timer = window.setTimeout(() => setToast(null), toast.duration ?? (toast.action ? ACTION_MS : SHORT_MS));
    return () => window.clearTimeout(timer);
  }, [toast, held]);

  const value = useMemo(() => show, [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex justify-center px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          <div
            key={toast.id}
            role={toast.tone === "error" ? "alert" : "status"}
            onMouseEnter={() => setHeld(true)}
            onMouseLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
            className={`pointer-events-auto flex max-w-lg items-center gap-3 rounded-2xl px-4 py-3 text-sm text-white shadow-xl ${
              toast.tone === "error" ? "bg-red-700" : "bg-slate-900"
            }`}
          >
            <span className="min-w-0 break-words">{toast.message}</span>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  toast.action?.onClick();
                  setToast(null);
                }}
                className="shrink-0 rounded-full bg-white/20 px-3 py-1 font-semibold hover:bg-white/30"
              >
                {toast.action.label}
              </button>
            )}
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label={t("toast.close")}
              className="shrink-0 rounded-full px-1.5 opacity-80 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </ToastContext.Provider>
  );
}

/** Shows a message. Without a provider (an isolated component test) it does nothing. */
export const useToast = (): ShowToast => useContext(ToastContext);
