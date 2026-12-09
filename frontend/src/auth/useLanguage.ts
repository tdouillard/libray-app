import { useEffect } from "react";
import { languageFromUser } from "hub/kit";
import { useI18n } from "../i18n/I18nContext";
import { useAuth } from "./AuthContext";

/* A signed-in user's language on the Hub account (user_metadata.language) is applied when the user is known. Later
   choices in the profile menu or the settings page are not overridden: the effect only runs when the account's value
   changes. */
export function useLanguageSync() {
  const { user } = useAuth();
  const { setLang } = useI18n();
  const saved = languageFromUser(user);

  useEffect(() => {
    if (saved) setLang(saved);
  }, [saved, setLang]);
}
