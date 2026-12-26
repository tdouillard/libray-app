import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useI18n } from "../i18n/I18nContext";

/* Asks before the first photo leaves the device. Radix keeps the focus inside the dialog and closes it on Escape (that is
   a cancel). "Turn on" needs the checkbox: the choice is never made by a single click. */
export function AiConsentDialog(props: { open: boolean; onAccept: () => void; onCancel: () => void }) {
  const { open, onAccept, onCancel } = props;
  const { t } = useI18n();
  const [understood, setUnderstood] = useState(false);

  // Each opening starts unticked.
  useEffect(() => {
    if (open) setUnderstood(false);
  }, [open]);

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onCancel()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] supports-[height:1dvh]:max-h-[90dvh] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
          <Dialog.Title className="text-lg font-semibold text-slate-900">{t("ai.consent.title")}</Dialog.Title>
          <Dialog.Description asChild>
            <div className="mt-3 space-y-3 text-sm text-slate-700">
              <p>{t("ai.consent.text")}</p>
              <p>{t("ai.consent.location")}</p>
              <p>
                <a href="https://www.anthropic.com/legal/privacy" target="_blank" rel="noopener noreferrer" className="font-medium text-slate-900 underline">
                  {t("ai.consent.privacy")}
                </a>
              </p>
            </div>
          </Dialog.Description>

          <label className="mt-5 flex items-start gap-2 text-sm text-slate-800">
            <input type="checkbox" checked={understood} onChange={(event) => setUnderstood(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t("ai.consent.check")}</span>
          </label>

          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <button type="button" onClick={onCancel} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50">
              {t("common.cancel")}
            </button>
            <button
              type="button"
              disabled={!understood}
              onClick={onAccept}
              className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {t("ai.consent.accept")}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
