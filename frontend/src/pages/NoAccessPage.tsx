import { useAuth } from "../auth/AuthContext";
import { useI18n } from "../i18n/I18nContext";

/* Shown to a signed-in user whose access token does not list the library app (no app_access.library).
   Also shown after the hub denied the sign-in (no session); `onSignOut` then leads back to the sign-in page. */
export function NoAccessPage({ onSignOut }: { onSignOut?: () => void } = {}) {
  const { user, signOut } = useAuth();
  const { t } = useI18n();
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <section role="alert" className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">{t("noAccess.title")}</h1>
        <p className="text-sm text-slate-600">{t("noAccess.text")}</p>
        <p data-testid="no-access-email" className="break-all text-sm font-medium text-slate-800">{user?.email}</p>
        <button
          type="button"
          onClick={() => {
            void signOut();
            onSignOut?.();
          }}
          className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
        >
          {t("noAccess.signOut")}
        </button>
      </section>
    </div>
  );
}
