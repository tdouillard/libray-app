import { createElement } from "react";
import { act, render, screen } from "@testing-library/react";
import { AI_STORAGE_KEY, DEFAULT_AI_SETTINGS, forgetAiKey, getAiSettings, normaliseAiSettings, updateAiSettings, useAiSettings } from "./aiSettings";

// The Hub's session: the test moves it and fires the listeners the way the Hub does after a sign-in or sign-out.
const { hub, sessionListeners } = vi.hoisted(() => ({
  hub: { session: null as { access_token: string } | null },
  sessionListeners: new Set<() => void>(),
}));
vi.mock("./services/hub", () => ({
  hub,
  onSessionChange: (listener: () => void) => {
    sessionListeners.add(listener);
    return () => sessionListeners.delete(listener);
  },
}));

const stored = () => JSON.parse(window.localStorage.getItem(AI_STORAGE_KEY) ?? "null");

beforeEach(() => {
  window.localStorage.clear();
  updateAiSettings(DEFAULT_AI_SETTINGS);
  hub.session = null;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("settings", () => {
  it("is off by default, shared key, haiku", () => {
    expect(getAiSettings()).toEqual({ enabled: false, consent: false, source: "shared", ownKey: "", model: "haiku" });
  });

  it("cannot be on without consent", () => {
    updateAiSettings({ enabled: true });
    expect(getAiSettings().enabled).toBe(false);

    updateAiSettings({ consent: true, enabled: true });
    expect(getAiSettings().enabled).toBe(true);

    updateAiSettings({ consent: false });
    expect(getAiSettings()).toMatchObject({ enabled: false, consent: false });
  });

  it("saves in this browser's localStorage, trimming the key", () => {
    updateAiSettings({ consent: true, enabled: true, source: "own", ownKey: "  sk-ant-abc  ", model: "sonnet" });

    expect(stored()).toEqual({ enabled: true, consent: true, source: "own", ownKey: "sk-ant-abc", model: "sonnet" });
    expect(getAiSettings().ownKey).toBe("sk-ant-abc");
  });

  it("keeps the same snapshot until something changes", () => {
    const before = getAiSettings();
    expect(getAiSettings()).toBe(before);

    updateAiSettings({ model: "haiku" });
    expect(getAiSettings()).toBe(before);

    updateAiSettings({ model: "sonnet" });
    expect(getAiSettings()).not.toBe(before);
  });

  it("reads unknown or broken values as the defaults", () => {
    expect(normaliseAiSettings(null)).toEqual(DEFAULT_AI_SETTINGS);
    expect(normaliseAiSettings("nope")).toEqual(DEFAULT_AI_SETTINGS);
    expect(
      normaliseAiSettings({ enabled: "yes", consent: 1, source: "cloud", ownKey: 42, model: "opus" })
    ).toEqual(DEFAULT_AI_SETTINGS);
    expect(normaliseAiSettings({ enabled: true, consent: true, ownKey: 42 })).toMatchObject({ enabled: true, ownKey: "" });
  });

  it("validates what is stored when the page loads", async () => {
    vi.resetModules();
    window.localStorage.setItem(AI_STORAGE_KEY, JSON.stringify({ enabled: true, consent: false, source: "x", model: "opus" }));

    const fresh = await import("./aiSettings");
    expect(fresh.getAiSettings()).toEqual(DEFAULT_AI_SETTINGS);
  });

  it("uses the defaults when the storage is blocked", async () => {
    vi.resetModules();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });

    const fresh = await import("./aiSettings");
    expect(fresh.getAiSettings()).toEqual(DEFAULT_AI_SETTINGS);

    // Writes fail, but the choice still holds for this page.
    fresh.updateAiSettings({ consent: true, enabled: true });
    expect(fresh.getAiSettings()).toMatchObject({ consent: true, enabled: true });
  });

  it("follows changes made in another tab", () => {
    function Probe() {
      const settings = useAiSettings();
      return createElement("p", null, settings.enabled ? "on" : "off");
    }
    render(createElement(Probe));
    expect(screen.getByText("off")).not.toBeNull();

    window.localStorage.setItem(AI_STORAGE_KEY, JSON.stringify({ enabled: true, consent: true, source: "shared", ownKey: "", model: "haiku" }));
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: AI_STORAGE_KEY }));
    });

    expect(screen.getByText("on")).not.toBeNull();
    expect(getAiSettings().enabled).toBe(true);
  });

  it("ignores storage events for other keys", () => {
    updateAiSettings({ consent: true });
    const before = getAiSettings();
    window.localStorage.setItem("other", "1");
    window.dispatchEvent(new StorageEvent("storage", { key: "other" }));
    expect(getAiSettings()).toBe(before);
  });

  it("re-renders the subscribers on each change", () => {
    function Probe() {
      const settings = useAiSettings();
      return createElement("p", null, settings.model);
    }
    render(createElement(Probe));
    act(() => updateAiSettings({ model: "sonnet" }));
    expect(screen.getByText("sonnet")).not.toBeNull();
  });
});

describe("forgetting the key", () => {
  it("removes the own key with forgetAiKey, keeping the rest", () => {
    updateAiSettings({ consent: true, enabled: true, source: "own", ownKey: "sk-ant-abc" });
    forgetAiKey();
    expect(getAiSettings()).toMatchObject({ ownKey: "", source: "own", enabled: true });
  });

  it("removes the own key when the user signs out", () => {
    // Signing in tells the listeners first, so the sign-out is seen as one.
    hub.session = { access_token: "t" };
    sessionListeners.forEach((listener) => listener());
    updateAiSettings({ consent: true, enabled: true, source: "own", ownKey: "sk-ant-abc" });

    // The Hub drops the session and tells the listeners.
    hub.session = null;
    sessionListeners.forEach((listener) => listener());

    expect(getAiSettings()).toMatchObject({ ownKey: "", enabled: true, consent: true });
    expect(stored().ownKey).toBe("");
  });

  it("keeps the key when the session is only refreshed", () => {
    hub.session = { access_token: "t" };
    updateAiSettings({ ownKey: "sk-ant-abc" });
    hub.session = { access_token: "t2" };
    sessionListeners.forEach((listener) => listener());
    expect(getAiSettings().ownKey).toBe("sk-ant-abc");
  });
});
