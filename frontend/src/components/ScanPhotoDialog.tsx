import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useI18n } from "../i18n/I18nContext";
import type { PhotoRef } from "../services/scanStore";

interface ScanPhotoDialogProps {
  photo: PhotoRef;
  /** Reads the file of the photo from this device: null when it is no longer kept. */
  load: (id: string) => Promise<Blob | null>;
  onClose: () => void;
}

type View = { status: "loading" } | { status: "ready"; url: string } | { status: "missing" };

/** One photo of the scan, full screen: read from this device only when it is opened, so a list of 35 photos stays light. */
export function ScanPhotoDialog({ photo, load, onClose }: ScanPhotoDialogProps) {
  const { t } = useI18n();
  const [view, setView] = useState<View>({ status: "loading" });
  // The parent may pass a new function at each render: the photo is read once, for this photo only.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    // Set when the photo is closed or changes: an answer that comes later is dropped, and its URL is never made.
    let cancelled = false;
    let url: string | null = null;
    setView({ status: "loading" });
    loadRef.current(photo.id)
      .then((blob) => {
        if (cancelled) return;
        if (!blob) {
          setView({ status: "missing" });
          return;
        }
        url = URL.createObjectURL(blob);
        setView({ status: "ready", url });
      })
      .catch(() => {
        if (!cancelled) setView({ status: "missing" });
      });
    return () => {
      cancelled = true;
      // Frees the picture's memory: an iPad keeps only so much.
      if (url) URL.revokeObjectURL(url);
    };
  }, [photo.id]);

  const ref = t("scan.photos.ref", { lot: photo.lot, n: photo.n });

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        // Escape or a tap outside: the same as the close button.
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/85" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col focus:outline-none"
        >
          <div className="flex shrink-0 items-center gap-2 p-3">
            <Dialog.Title className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{ref}</Dialog.Title>
            <button
              type="button"
              aria-label={t("common.close")}
              onClick={onClose}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-base text-white transition hover:bg-white/20 active:scale-95"
            >
              ✕
            </button>
          </div>
          <div className="relative min-h-0 flex-1 p-3">
            {/* The picture fills the screen, whole: object-contain keeps its proportions. */}
            <div className="absolute inset-3 flex items-center justify-center">
              {view.status === "loading" && <div data-testid="scan-photo-loading" className="h-full w-full animate-pulse rounded-lg bg-slate-700" />}
              {view.status === "missing" && <p className="p-6 text-center text-sm text-white">{t("scan.photos.missing")}</p>}
              {view.status === "ready" && (
                <img
                  src={view.url}
                  alt={ref}
                  onError={() => setView({ status: "missing" })}
                  className="h-full w-full object-contain"
                />
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
