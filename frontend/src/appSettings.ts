import { useSyncExternalStore } from "react";
import { createDeviceStore, loadAppSettings, mergeDefaults, normalizeSchema, type SettingsConfig } from "hub/kit";
import type { MessageKey } from "./i18n";

/* The library's own settings, shown on the settings page (<hub-settings>, see pages/SettingsPage.tsx). They are stored on
   the device by the kit (localStorage `library.settings`). The books page reads them and writes the view it was switched
   to, so the two stay the same. */

export type ViewMode = "grid" | "list" | "shelf";
export type SortKey = "recent" | "title" | "author" | "rating" | "year" | "series";
/* Every sort the books page knows: the URL's `sort` value is checked against it. */
export const SORT_KEYS: readonly SortKey[] = ["recent", "title", "author", "rating", "year", "series"];

export interface AppSettings {
  /* The view the books page opens in. */
  defaultView: ViewMode;
  /* The sort the books page starts with (not used by the shelf view, which is always ordered by series). */
  defaultSort: SortKey;
}

/* Must match the app id in the Hub registry. */
export const SETTINGS_APP_ID = "library";

export const DEFAULT_SETTINGS: AppSettings = { defaultView: "grid", defaultSort: "recent" };

/* The schema of the settings page. Labels are translation keys, resolved by the page (see SettingsPage). */
export function settingsConfig(t: (key: MessageKey) => string): SettingsConfig {
  return {
    appId: SETTINGS_APP_ID,
    title: t("settings.title"),
    account: "link",
    preferences: true,
    store: "device",
    sections: [
      {
        id: "books",
        title: t("settings.books"),
        icon: "📚",
        hint: t("settings.booksHint"),
        fields: [
          {
            key: "defaultView",
            type: "segmented",
            label: t("settings.defaultView"),
            default: DEFAULT_SETTINGS.defaultView,
            options: [
              { value: "grid", label: t("settings.viewGrid") },
              { value: "list", label: t("settings.viewList") },
              { value: "shelf", label: t("settings.viewShelf") },
            ],
          },
          {
            key: "defaultSort",
            type: "select",
            label: t("settings.defaultSort"),
            default: DEFAULT_SETTINGS.defaultSort,
            options: [
              { value: "recent", label: t("settings.sortRecent") },
              { value: "title", label: t("settings.sortTitle") },
              { value: "author", label: t("settings.sortAuthor") },
              { value: "rating", label: t("settings.sortRating") },
              { value: "year", label: t("books.sortYear") },
              { value: "series", label: t("books.sortSeries") },
            ],
          },
        ],
      },
    ],
  };
}

/* The schema without translations: only what the kit needs to read the saved values (keys and defaults). */
const STORE_CONFIG: SettingsConfig = settingsConfig((key) => key);

let current: AppSettings = readNow();
const listeners = new Set<() => void>();

/* The view earlier builds of the books page saved on the device. Used as the default view until a view is saved here. */
const LEGACY_VIEW_KEY = "library.books.view";

/* The values as saved on the device, at once (the device store reads synchronously). */
function readNow(): AppSettings {
  const schema = normalizeSchema(STORE_CONFIG);
  const stored: Record<string, unknown> = { ...createDeviceStore(SETTINGS_APP_ID).load() };
  if (stored.defaultView === undefined) {
    try {
      const legacy = window.localStorage.getItem(LEGACY_VIEW_KEY);
      if (legacy === "grid" || legacy === "list" || legacy === "shelf") stored.defaultView = legacy;
    } catch {
      /* storage blocked: the default view applies */
    }
  }
  return mergeDefaults(schema, stored) as unknown as AppSettings;
}

function publish(next: AppSettings) {
  current = next;
  listeners.forEach((listener) => listener());
}

/* Start-up: reads the saved values through the kit (loadAppSettings) and listens for changes made on the settings page. */
export async function initAppSettings(): Promise<void> {
  publish((await loadAppSettings(STORE_CONFIG)) as unknown as AppSettings);
  // hub-settings-change bubbles from <hub-settings> up to the window.
  window.addEventListener("hub-settings-change", (event) => {
    const values = (event as CustomEvent<{ values: AppSettings }>).detail?.values;
    if (values) publish({ ...DEFAULT_SETTINGS, ...values });
  });
}

/* Saves one value (the books page's view switch uses this). */
export function updateAppSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
  const next = { ...current, [key]: value };
  try {
    createDeviceStore(SETTINGS_APP_ID).save(next);
  } catch {
    /* storage blocked: the choice still applies for this visit */
  }
  publish(next);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useAppSettings(): AppSettings {
  return useSyncExternalStore(subscribe, () => current, () => DEFAULT_SETTINGS);
}
