import { act, render, screen } from "@testing-library/react";
import { setLang as setKitLang } from "hub/kit";
import { setLanguage } from "../i18n";
import { I18nProvider, useI18n } from "../i18n/I18nContext";
import { useLanguageSync } from "./useLanguage";

const session = vi.hoisted(() => ({ user: null as { id: string; user_metadata: { language?: string } } | null }));
vi.mock("./AuthContext", () => ({ useAuth: () => ({ user: session.user }) }));

function Probe() {
  useLanguageSync();
  return <p data-testid="lang">{useI18n().lang}</p>;
}

/* One page load by user `id` with `language` on the account. As in AuthProvider, the user is known after the first render. */
function load(id: string, language?: string) {
  session.user = null;
  const view = render(<I18nProvider><Probe /></I18nProvider>);
  session.user = { id, user_metadata: { language } };
  view.rerender(<I18nProvider><Probe /></I18nProvider>);
  return view;
}

const shown = () => screen.getByTestId("lang").textContent;

afterEach(() => {
  setLanguage("en");
  window.localStorage.clear();
  document.cookie = "hub_prefs=; Path=/; Max-Age=0";
});

describe("useLanguageSync", () => {
  it("applies the account's language on a new device", () => {
    load("u1", "fr");
    expect(shown()).toBe("fr");
  });

  it("keeps a language chosen in the app after a reload", () => {
    const { unmount } = load("u1", "fr");
    act(() => void setKitLang("de"));
    expect(shown()).toBe("de");
    unmount();

    load("u1", "fr");
    expect(shown()).toBe("de");
  });

  it("follows the account when its language changes", () => {
    const { unmount } = load("u1", "fr");
    act(() => void setKitLang("de"));
    unmount();

    load("u1", "en");
    expect(shown()).toBe("en");
  });

  it("applies the language of another user signing in on the device", () => {
    const { unmount } = load("u1", "fr");
    act(() => void setKitLang("de"));
    unmount();

    load("u2", "fr");
    expect(shown()).toBe("fr");
  });
});
