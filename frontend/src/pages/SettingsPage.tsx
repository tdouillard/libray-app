import { useEffect, useMemo, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { SettingsSection } from "hub/kit";
import { settingsConfig } from "../appSettings";
import { SharingPanel } from "../components/SharingPanel";
import { useAuth } from "../auth/AuthContext";
import { I18nProvider, useI18n } from "../i18n/I18nContext";
import { auth } from "../services/hub";

/* The Sharing section is the library's own: it is drawn into the section by a React root of its own (the settings page
   itself is the kit's <hub-settings>, which is not React). The root goes away when the section is removed. */
function renderSharing(container: HTMLElement) {
  const mount = document.createElement("div");
  container.append(mount);
  const root = createRoot(mount);
  root.render(
    <I18nProvider>
      <SharingPanel />
    </I18nProvider>
  );
  return () =>
    // Not inside the kit's own update: unmounting right away could run during a React commit.
    queueMicrotask(() => {
      root.unmount();
      mount.remove();
    });
}

/* The settings page: the kit's shared page (Account, Preferences) followed by this app's sections. */
export function SettingsPage() {
  const ref = useRef<HTMLElement>(null);
  const { user } = useAuth();
  const { t } = useI18n();

  const config = useMemo(() => {
    const base = settingsConfig(t);
    const sharing: SettingsSection = {
      id: "sharing",
      title: t("settings.sharing"),
      icon: "🔗",
      hint: t("settings.sharingHint"),
      render: renderSharing,
    };
    return { ...base, sections: [...base.sections, sharing] };
  }, [t]);

  // The kit's auth object follows the session; the config follows the language (the section titles are translated).
  useEffect(() => {
    if (ref.current) Object.assign(ref.current, { auth, config });
  }, [user, config]);

  return <hub-settings ref={ref} />;
}
