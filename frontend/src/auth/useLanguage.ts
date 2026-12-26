import { useEffect } from "react";
import { languageFromUser } from "hub/kit";
import { useI18n } from "../i18n/I18nContext";
import { useAuth } from "./AuthContext";

/* The account language last applied on this device, as "<user id>:<language>". */
export const APPLIED_KEY = "library.accountLanguage";

function lastApplied() {
  try {
    return window.localStorage.getItem(APPLIED_KEY);
  } catch {
    return null;
  }
}

function rememberApplied(value: string) {
  try {
    window.localStorage.setItem(APPLIED_KEY, value);
  } catch {
    /* storage blocked: the account's language is applied again on the next load */
  }
}

/* A signed-in user's language on the Hub account (user_metadata.language) is applied once per device, then again only
   when the account's value or the user changes. A choice made in the profile menu or the settings page is kept on the
   device, not on the account, so applying the account's language on every load would undo it. */
export function useLanguageSync() {
  const { user } = useAuth();
  const { setLang } = useI18n();
  const userId = user?.id;
  const saved = languageFromUser(user);

  useEffect(() => {
    if (!userId || !saved) return;
    const current = `${userId}:${saved}`;
    if (lastApplied() === current) return;
    setLang(saved);
    rememberApplied(current);
  }, [userId, saved, setLang]);
}
