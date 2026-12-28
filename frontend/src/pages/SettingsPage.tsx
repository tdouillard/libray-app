import { version } from "../../package.json";
import { useEffect, useMemo, useRef, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { SettingsSection } from "hub/kit";
import { AI_READING_AVAILABLE } from "../aiSettings";
import { settingsConfig } from "../appSettings";
import { AiSettingsPanel } from "../components/AiSettingsPanel";
import { DataPanel } from "../components/DataPanel";
import { ErrorLogPanel } from "../components/ErrorLogPanel";
import { SharingPanel } from "../components/SharingPanel";
import { SourcesPanel } from "../components/sources/SourcesPanel";
import { useAuth } from "../auth/AuthContext";
import { I18nProvider, useI18n } from "../i18n/I18nContext";
import { isLanguage, type Language } from "../i18n";
import { auth } from "../services/hub";

/* The app's own sections are drawn into the section by a React root of their own (the settings page itself is the kit's
   <hub-settings>, which is not React). The root goes away when the section is removed. */
function renderSection(content: ReactElement) {
  return (container: HTMLElement) => {
    const mount = document.createElement("div");
    container.append(mount);
    const root = createRoot(mount);
    root.render(<I18nProvider>{content}</I18nProvider>);
    return () =>
      // Not inside the kit's own update: unmounting right away could run during a React commit.
      queueMicrotask(() => {
        root.unmount();
        mount.remove();
      });
  };
}

/* The changelogs are read only when the "What's new" panel opens. Each language is its own chunk: CHANGELOG.md is English, and
   CHANGELOG.<lang>.md is the translation of it (the same versions, dates and sections). */
const CHANGELOG_FILES: Record<Language, () => Promise<string>> = {
  en: () => import("../../../CHANGELOG.md?raw").then((module) => module.default),
  fr: () => import("../../../CHANGELOG.fr.md?raw").then((module) => module.default),
  de: () => import("../../../CHANGELOG.de.md?raw").then((module) => module.default),
};

/* The panel asks for the language of the page, and for English. An unknown language gets English. */
const loadChangelog = (lang: string) => (isLanguage(lang) ? CHANGELOG_FILES[lang] : CHANGELOG_FILES.en)();

/* The settings page: the kit's shared page (Account, Preferences) followed by this app's sections and the app version,
   which opens the "What's new" panel. */
export function SettingsPage() {
  const ref = useRef<HTMLElement>(null);
  const changelogRef = useRef<HTMLElement>(null);
  const { user, isAdmin } = useAuth();
  const { t, lang } = useI18n();

  const config = useMemo(() => {
    const base = settingsConfig(t);
    const sharing: SettingsSection = {
      id: "sharing",
      title: t("settings.sharing"),
      icon: "🔗",
      hint: t("settings.sharingHint"),
      render: renderSection(<SharingPanel />),
    };
    const data: SettingsSection = {
      id: "data",
      title: t("data.title"),
      icon: "💾",
      hint: t("data.hint"),
      render: renderSection(<DataPanel />),
    };
    const ai: SettingsSection = {
      id: "ai",
      title: t("ai.settings.title"),
      icon: "🤖",
      hint: t("ai.settings.hint"),
      render: renderSection(<AiSettingsPanel />),
    };
    // The database refuses the sources and the log to everyone else: this only hides the sections.
    const sources: SettingsSection = {
      id: "sources",
      title: t("sources.title"),
      icon: "📚",
      hint: t("sources.hint"),
      render: renderSection(<SourcesPanel />),
    };
    const errors: SettingsSection = {
      id: "errors",
      title: t("errors.title"),
      icon: "🐞",
      hint: t("errors.hint"),
      render: renderSection(<ErrorLogPanel />),
    };
    return {
      ...base,
      sections: [...base.sections, sharing, data, ...(AI_READING_AVAILABLE ? [ai] : []), ...(isAdmin ? [sources, errors] : [])],
    };
  }, [t, isAdmin]);

  // The kit's auth object follows the session; the config follows the language (the section titles are translated).
  useEffect(() => {
    if (ref.current) Object.assign(ref.current, { auth, config });
  }, [user, config]);

  // The loader is a property: React 18 does not set properties on custom elements.
  useEffect(() => {
    if (changelogRef.current) Object.assign(changelogRef.current, { load: loadChangelog });
  }, []);

  // lang is an attribute, so React sets it: a change of the app's language reaches the panel, which then shows that translation.
  return (
    <>
      <hub-settings ref={ref} />
      <hub-changelog
        ref={changelogRef}
        className="mt-6"
        version={version}
        app-id="libray-app"
        lang={lang}
        langs="fr de"
      />
    </>
  );
}
