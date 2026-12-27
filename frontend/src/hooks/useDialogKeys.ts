import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

interface DialogKeysOptions {
  onEscape: () => void;
  /** Off while another dialog sits on top of this one. */
  enabled?: boolean;
}

/**
 * Keyboard side of a modal dialog: Escape calls onEscape, and Tab / Shift+Tab stay inside `dialog`.
 * Listens on the window, so Escape works wherever the focus is (a click on the backdrop moves it to the body).
 */
export function useDialogKeys(dialog: RefObject<HTMLElement>, { onEscape, enabled = true }: DialogKeysOptions) {
  // Read through a ref: the listener is attached once, but always calls the latest handler.
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onEscapeRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const root = dialog.current;
      if (!root) return;
      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        root.focus();
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active !== null && root.contains(active);
      if (event.shiftKey && (!inside || active === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialog, enabled]);
}
