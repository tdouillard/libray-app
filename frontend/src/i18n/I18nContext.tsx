import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getLang, onPrefsChange, setLang as setKitLang, validLang, LANG_KEY } from "hub/kit";
import { DEFAULT_LANGUAGE, LANGUAGES, isLanguage, setLanguage, t, type Language, type MessageKey } from "./index";

/* Language earlier builds of this app stored on the device. It moves to the Hub kit's preference once. */
const LEGACY_KEY = "libray.language";

interface I18nValue {
  lang: Language;
  languages: typeof LANGUAGES;
  /* Applies a language at once; the Hub kit remembers it on this device and for the other apps. */
  setLang: (code: Language) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
}

/* Without a provider (e.g. isolated component tests) everything is English. */
const I18nContext = createContext<I18nValue>({
  lang: DEFAULT_LANGUAGE,
  languages: LANGUAGES,
  setLang: () => undefined,
  t,
});

function migrateLegacyLanguage() {
  try {
    const legacy = validLang(window.localStorage.getItem(LEGACY_KEY));
    if (legacy && window.localStorage.getItem(LANG_KEY) === null) setKitLang(legacy);
    window.localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* storage blocked: nothing to move */
  }
}

/* Current interface language, from the Hub kit (getLang: the account's language when a user is given, else the saved
   choice, else the browser's). Changes made anywhere on the page (the profile menu, the settings page) reach here through
   onPrefsChange. */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Language>(() => {
    migrateLegacyLanguage();
    const initial: Language = getLang();
    setLanguage(initial); // module-level language used by t() outside React (e.g. API error messages)
    document.documentElement.lang = initial;
    return initial;
  });

  useEffect(
    () =>
      onPrefsChange(({ lang: next }) => {
        if (!isLanguage(next)) return;
        setLanguage(next);
        document.documentElement.lang = next;
        setLangState(next);
      }),
    []
  );

  const setLang = useCallback((code: Language) => {
    if (!isLanguage(code)) return;
    setKitLang(code); // notifies onPrefsChange
  }, []);

  // A new `t` identity per language makes every consumer re-render when the language changes.
  const value = useMemo<I18nValue>(
    () => ({ lang, languages: LANGUAGES, setLang, t: (key, vars) => t(key, vars) }),
    [lang, setLang]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export const useI18n = () => useContext(I18nContext);
