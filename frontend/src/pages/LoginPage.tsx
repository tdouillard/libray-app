import { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { useI18n } from "../i18n/I18nContext";
import { isLanguage } from "../i18n";
import { isSupabaseConfigured } from "../services/hub";

/* Accounts live on the Hub: the sign-in is the Hub's (single sign-on), then the browser comes back here. */
export function LoginPage() {
  const { ssoEnabled, signInWithHub } = useAuth();
  const { t, lang, languages, setLang } = useI18n();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Safari brings the page back as it was left when the user goes back from the Hub: the button would stay disabled.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  async function handleHub() {
    setError("");
    setBusy(true);
    try {
      // On success the browser leaves for the hub, so `busy` stays on until then.
      await signInWithHub();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("login.failed"));
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">{t("app.tagline")}</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">{t("login.title")}</h1>
          </div>
          <select
            aria-label={t("menu.language")}
            value={lang}
            onChange={(e) => isLanguage(e.target.value) && setLang(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm"
          >
            {languages.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>

        {!isSupabaseConfigured && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{t("login.notConfigured")}</p>
        )}

        {ssoEnabled ? (
          <button
            type="button"
            onClick={() => void handleHub()}
            disabled={busy}
            className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? t("oauth.redirecting") : t("login.sso")}
          </button>
        ) : (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{t("login.ssoNotConfigured")}</p>
        )}

        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
    </div>
  );
}
