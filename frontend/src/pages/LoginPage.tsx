import { useState, type FormEvent } from "react";
import { useAuth } from "../auth/AuthContext";
import { useI18n } from "../i18n/I18nContext";
import { isLanguage } from "../i18n";
import { isSupabaseConfigured } from "../services/supabase";
import { currentReturnTo } from "../services/oauth";

export function LoginPage() {
  const { signIn, ssoEnabled, signInWithHub } = useAuth();
  const { t, lang, languages, setLang } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // With single sign-on the password form is folded away behind a link; without it, the form is the only way in.
  const [showPassword, setShowPassword] = useState(!ssoEnabled);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await signIn(email, password);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("login.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleHub() {
    setError("");
    setBusy(true);
    try {
      // On success the browser leaves for the hub, so `busy` stays on until then.
      await signInWithHub(currentReturnTo());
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
            aria-label={t("account.language")}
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

        {ssoEnabled && (
          <button
            type="button"
            onClick={() => void handleHub()}
            disabled={busy}
            className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? t("oauth.redirecting") : t("login.sso")}
          </button>
        )}

        {ssoEnabled && !showPassword && (
          <button
            type="button"
            onClick={() => setShowPassword(true)}
            className="w-full text-center text-sm text-slate-600 underline hover:text-slate-900"
          >
            {t("login.usePassword")}
          </button>
        )}

        {showPassword && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block text-sm font-medium text-slate-700">
              {t("login.email")}
              <input
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              {t("login.password")}
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy ? t("login.busy") : t("login.submit")}
            </button>
          </form>
        )}

        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
    </div>
  );
}
