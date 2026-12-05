import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nContext";
import { OAuthError } from "../services/oauth";
import { supabase } from "../services/supabase";
import { NoAccessPage } from "./NoAccessPage";

type Phase = "working" | "denied" | "error";

const appRoot = () => import.meta.env.BASE_URL;

interface Props {
  /* Query string of the callback URL (default: the current one). */
  search?: string;
  /* Completes the sign-in and resolves with the in-app path to open (default: the shared client). */
  complete?: (search: string) => Promise<string>;
  /* Opens the signed-in app at that path (default: a full load, so the app starts from the stored session). */
  onDone?: (path: string) => void;
  /* Leaves this screen: "Back to sign-in" and the sign-out of the no-access page. */
  onLeave?: () => void;
}

/* Landing page of the hub sign-in (/auth/callback). Handles the three outcomes: signed in, hub denied access
   (the no-access page), anything else (an error screen). The one-time code is removed from the address bar first. */
export function OAuthCallbackPage({
  search = location.search,
  complete = (query) => supabase.completeOAuthSignIn(query),
  onDone = (path) => location.replace(appRoot().replace(/\/+$/, "") + path),
  onLeave = () => location.replace(appRoot()),
}: Props) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>("working");
  const started = useRef(false);

  useEffect(() => {
    // StrictMode runs effects twice in development; the code may only be exchanged once.
    if (started.current) return;
    started.current = true;
    history.replaceState(null, "", appRoot());
    complete(search).then(
      (path) => onDone(path),
      (error: unknown) => setPhase(error instanceof OAuthError && error.code === "access_denied" ? "denied" : "error")
    );
  }, []);

  if (phase === "denied") return <NoAccessPage onSignOut={onLeave} />;

  if (phase === "error") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
        <section role="alert" className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-xl font-bold tracking-tight text-slate-900">{t("oauth.errorTitle")}</h1>
          <p className="text-sm text-slate-600">{t("oauth.errorText")}</p>
          <button
            type="button"
            onClick={onLeave}
            className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
          >
            {t("oauth.back")}
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <p role="status" className="text-sm text-slate-600">
        {t("oauth.signingIn")}
      </p>
    </div>
  );
}
