import { useScrollLock } from "../../hooks/useScrollLock";
import { useEffect, useRef, type ReactNode } from "react";
import { useEscapeKey } from "./indexHelpers";

export interface CollectionModalShellProps {
  titleId: string;
  onClose: () => void;
  widthClass?: string;
  children: ReactNode;
}

/** Centred dialog: closes on Esc and on a backdrop click, moves focus into the first field on open. */
export function CollectionModalShell({ titleId, onClose, widthClass = "max-w-lg", children }: CollectionModalShellProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useScrollLock();
  useEscapeKey(onClose);

  useEffect(() => {
    panelRef.current?.querySelector<HTMLElement>("input, select, textarea, button")?.focus();
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`max-h-[90vh] supports-[height:1dvh]:max-h-[90dvh] w-full overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl sm:p-8 ${widthClass}`}
      >
        {children}
      </div>
    </div>
  );
}
