import { applyTheme, getTheme, setTheme, THEME_KEY, THEMES, type HubTheme } from "hub/kit";

/* Light/dark theme: the Hub kit's preference (shared by every app, see the kit's prefs.js). The kit sets data-theme on
   <html>; Tailwind's `dark:` variant and the remapped colours in index.css follow that attribute. The first paint is
   set by the kit's theme-boot.js (see index.html). */
export type Theme = HubTheme;

/* The key earlier builds of this app stored the theme under. It is moved to the kit's preference once. */
const LEGACY_KEY = "theme";

/* Moves a theme saved under the old key to the kit's preference, then removes the old key. index.html copies it before
   the first paint; this writes it through the kit too, so the cookie the other apps read is set. */
export function migrateLegacyTheme(): void {
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    // The kit's own value wins when it differs (another app chose it since); equal or missing, the old one is written.
    const kit = localStorage.getItem(THEME_KEY) ?? legacy;
    if (legacy && legacy === kit && (THEMES as readonly string[]).includes(legacy)) setTheme(legacy);
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* storage blocked: nothing to move */
  }
}

/* Start-up: the old key is moved, then the saved theme is applied to <html>. */
export function initTheme(): Theme {
  migrateLegacyTheme();
  return applyTheme();
}

export { getTheme, setTheme, applyTheme };
