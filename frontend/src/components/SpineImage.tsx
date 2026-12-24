import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useI18n } from "../i18n/I18nContext";

interface SpineImageProps {
  /** Photo of the spine (small JPEG data URL). */
  src: string;
}

/**
 * Photo of a spine, as a button: tap to see it enlarged. Spines are long and thin, so the enlarged photo is turned
 * upright to fill a phone screen.
 */
export function SpineImage({ src }: SpineImageProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // Spine photos are wide; a tall one (read the other way) is shown as it is.
  const [wide, setWide] = useState(true);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          aria-label={t("scan.progress.enlarge")}
          className="block w-full overflow-hidden rounded-lg bg-slate-100 active:scale-[0.99]"
        >
          <img src={src} alt="" className="mx-auto h-auto max-h-14 min-h-6 max-w-full rounded object-contain" />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/85" />
        <Dialog.Content
          className="fixed inset-0 z-50 overflow-hidden focus:outline-none"
          onClick={() => setOpen(false)}
        >
          <Dialog.Title className="sr-only">{t("scan.progress.enlarge")}</Dialog.Title>
          <Dialog.Description className="sr-only">{t("scan.progress.spineHint")}</Dialog.Description>
          <img
            src={src}
            alt={t("scan.progress.enlarge")}
            onLoad={(event) => setWide(event.currentTarget.naturalWidth >= event.currentTarget.naturalHeight)}
            className={
              wide
                ? "absolute left-1/2 top-1/2 h-auto max-w-none rounded-lg object-contain"
                : "absolute left-1/2 top-1/2 max-h-[92vh] max-w-[92vw] -translate-x-1/2 -translate-y-1/2 rounded-lg object-contain"
            }
            style={wide ? { width: "92vh", transform: "translate(-50%, -50%) rotate(90deg)" } : undefined}
          />
          <p aria-hidden="true" className="absolute inset-x-0 bottom-3 text-center text-xs text-white/70">
            {t("scan.progress.spineHint")}
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
