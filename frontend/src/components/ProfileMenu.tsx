import { useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { useI18n } from "../i18n/I18nContext";
import { auth } from "../services/hub";

/* The Hub kit's account menu (<hub-profile-menu>, the same in every app): who is signed in, the language and theme
   switches (shared by all apps), the Hub and account links, Settings (this app's settings page) and sign in or out.
   The kit draws and translates it; this wrapper gives it the kit's auth object and this app's labels, and turns its
   Settings item into a route change. */
export function ProfileMenu() {
  const ref = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t } = useI18n();

  const labels = useMemo(
    () => ({
      menu: t("menu.profile"),
      signedInAs: t("menu.signedInAs"),
      notSignedIn: t("menu.notSignedIn"),
      openHub: t("menu.openHub"),
      account: t("menu.account"),
      language: t("menu.language"),
      theme: t("menu.theme"),
      light: t("menu.light"),
      dark: t("menu.dark"),
      settings: t("menu.settings"),
      signIn: t("menu.signIn"),
      signOut: t("menu.signOut"),
    }),
    [t]
  );

  // `user` changes with the session (sign-in, sign-out): the menu then shows the current state.
  useEffect(() => {
    if (ref.current) Object.assign(ref.current, { auth, labels });
  }, [user, labels]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const openSettings = () => navigate("/settings");
    el.addEventListener("hub-settings", openSettings);
    return () => el.removeEventListener("hub-settings", openSettings);
  }, [navigate]);

  return <hub-profile-menu ref={ref} />;
}
