import { act, fireEvent, render, screen } from "@testing-library/react";
import { LANG_KEY, setLang as setKitLang } from "hub/kit";
import en from "./en";
import fr from "./fr";
import de from "./de";
import { getLocale, setLanguage, t } from "./index";
import { I18nProvider, useI18n } from "./I18nContext";

afterEach(() => {
  setLanguage("en");
  window.localStorage.clear();
  // The kit also keeps the choice in the cookie hub_prefs.
  document.cookie = "hub_prefs=; Path=/; Max-Age=0";
});

describe("dictionaries", () => {
  it("define the same keys in every language, with no empty text", () => {
    for (const dict of [fr, de]) {
      expect(Object.keys(dict).sort()).toEqual(Object.keys(en).sort());
      for (const text of Object.values(dict)) expect(text.trim()).not.toBe("");
    }
  });

  it("use the same {placeholders} as English", () => {
    const names = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const dict of [fr, de]) {
      for (const key of Object.keys(en) as (keyof typeof en)[]) expect(names(dict[key])).toBe(names(en[key]));
    }
  });
});

describe("t()", () => {
  it("translates, fills placeholders and follows the current language", () => {
    expect(t("shared.count", { shown: 2, total: 5 })).toBe("2 / 5 books");
    setLanguage("fr");
    expect(t("shared.count", { shown: 2, total: 5 })).toBe("2 / 5 livres");
    expect(getLocale()).toBe("fr-FR");
    setLanguage("de");
    expect(t("nav.collections")).toBe("Sammlungen");
  });

  it("ignores unknown languages and leaves unknown placeholders alone", () => {
    setLanguage("xx");
    expect(t("nav.books")).toBe("Books");
    expect(t("shared.count")).toBe("{shown} / {total} books");
  });
});

describe("I18nProvider", () => {
  function Probe() {
    const { lang, setLang, t } = useI18n();
    return (
      <>
        <p data-testid="text">{t("nav.books")}</p>
        <p data-testid="lang">{lang}</p>
        <button onClick={() => setLang("fr")}>fr</button>
      </>
    );
  }

  it("applies a language at once and keeps it in the Hub kit's preference (shared with the other apps)", () => {
    const { unmount } = render(<I18nProvider><Probe /></I18nProvider>);
    expect(screen.getByTestId("text").textContent).toBe("Books");

    fireEvent.click(screen.getByText("fr"));
    expect(screen.getByTestId("text").textContent).toBe("Livres");
    expect(document.documentElement.lang).toBe("fr");
    expect(window.localStorage.getItem(LANG_KEY)).toBe("fr");
    unmount();

    render(<I18nProvider><Probe /></I18nProvider>);
    expect(screen.getByTestId("lang").textContent).toBe("fr");
  });

  it("follows a language changed on the kit (the profile menu or the settings page)", () => {
    render(<I18nProvider><Probe /></I18nProvider>);
    act(() => setKitLang("de"));
    expect(screen.getByTestId("text").textContent).toBe("Bücher");
    expect(screen.getByTestId("lang").textContent).toBe("de");
  });

  it("moves a language saved by an earlier build of the app to the kit's preference, once", () => {
    window.localStorage.setItem("libray.language", "de");
    render(<I18nProvider><Probe /></I18nProvider>);
    expect(screen.getByTestId("lang").textContent).toBe("de");
    expect(window.localStorage.getItem(LANG_KEY)).toBe("de");
    expect(window.localStorage.getItem("libray.language")).toBeNull();
  });
});
