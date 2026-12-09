import { useEffect, useState } from "react";
import { useI18n } from "../i18n/I18nContext";
import { disableShare, enableShare, getMyShare, regenerateShare, shareUrl } from "../services/sharing";

/* The library's own "share my library" switch, shown in the settings page (the Sharing section). The Hub does not know
   about libraries, so this stays in the app. */

const inputClass = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
const buttonClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
const primaryClass = "rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50";

interface Status {
  ok: string;
  error: string;
  busy: boolean;
}

export function SharingPanel() {
  const { t } = useI18n();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [status, setStatus] = useState<Status>({ ok: "", error: "", busy: false });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMyShare()
      .then((value) => !cancelled && setToken(value))
      .catch(() => !cancelled && setToken(null));
    return () => {
      cancelled = true;
    };
  }, []);

  /* Runs one change and shows its outcome next to the controls. */
  async function run(action: () => Promise<void>, success: string) {
    setStatus({ ok: "", error: "", busy: true });
    try {
      await action();
      setStatus({ ok: success, error: "", busy: false });
    } catch (e) {
      setStatus({ ok: "", error: e instanceof Error ? e.message : t("error.generic"), busy: false });
    }
  }

  async function enable() {
    await run(async () => setToken(await enableShare()), t("account.shareEnabled"));
  }

  async function regenerate() {
    if (!window.confirm(t("account.shareRegenerateConfirm"))) return;
    await run(async () => setToken(await regenerateShare()), t("account.shareRegenerated"));
  }

  async function disable() {
    await run(async () => {
      await disableShare();
      setToken(null);
    }, t("account.shareDisabled"));
  }

  async function copy() {
    if (!token) return;
    await navigator.clipboard.writeText(shareUrl(token));
    setCopied(true);
  }

  const link = token ? shareUrl(token) : "";

  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-500">{token ? t("account.shareHintOn") : t("account.shareOff")}</p>
      {token === undefined ? null : token === null ? (
        <button type="button" onClick={() => void enable()} disabled={status.busy} className={primaryClass}>
          {t("account.shareEnable")}
        </button>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <input readOnly aria-label={t("account.shareLinkLabel")} value={link} onFocus={(e) => e.currentTarget.select()} className={`${inputClass} mt-0 font-mono text-xs`} />
            <button type="button" onClick={() => void copy()} className={buttonClass}>
              {copied ? t("account.shareCopied") : t("account.shareCopy")}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void regenerate()} disabled={status.busy} className={buttonClass}>
              {t("account.shareRegenerate")}
            </button>
            <button type="button" onClick={() => void disable()} disabled={status.busy} className="rounded-lg border border-red-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50">
              {t("account.shareDisable")}
            </button>
          </div>
        </div>
      )}
      {status.ok && <p role="status" className="text-sm text-emerald-700">{status.ok}</p>}
      {status.error && <p role="alert" className="text-sm text-red-600">{status.error}</p>}
    </div>
  );
}
