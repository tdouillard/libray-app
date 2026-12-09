import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { defineHubElements, setLang } from "hub/kit";
import { ProfileMenu } from "./ProfileMenu";
import { I18nProvider } from "../i18n/I18nContext";

// The kit's auth object (what services/hub.ts exports), signed in as "me".
const { auth, user } = vi.hoisted(() => {
  const user = { id: "u1", email: "me@example.com", user_metadata: {} } as Record<string, unknown>;
  return {
    user,
    auth: {
      signedIn: true,
      user,
      displayName: "me",
      email: "me@example.com",
      hubUrl: "https://hub.tdouillard.fr/",
      ssoEnabled: true,
      signIn: vi.fn(),
      signOut: vi.fn(),
      accountUrl: () => "https://hub.tdouillard.fr/account?return=%2F",
    },
  };
});
vi.mock("../services/hub", () => ({ auth }));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ user }) }));

defineHubElements();

const renderMenu = () =>
  render(
    <MemoryRouter initialEntries={["/"]}>
      <I18nProvider>
        <Routes>
          <Route path="/" element={<ProfileMenu />} />
          <Route path="/settings" element={<p>The settings page</p>} />
        </Routes>
      </I18nProvider>
    </MemoryRouter>
  );

const open = () => fireEvent.click(screen.getByRole("button", { name: "Account menu" }));

describe("ProfileMenu (the Hub kit's <hub-profile-menu>)", () => {
  afterEach(() => {
    setLang("en");
    auth.signOut.mockReset();
  });

  it("is the kit's element, with the app's labels, the Hub link and the account link", () => {
    const { container } = renderMenu();
    expect(container.querySelector("hub-profile-menu")).not.toBeNull();

    open();
    expect(screen.getByText("me@example.com")).not.toBeNull();
    expect(screen.getByRole("link", { name: "Open Hub" }).getAttribute("href")).toBe("https://hub.tdouillard.fr/");
    expect(screen.getByRole("link", { name: "Account" }).getAttribute("href")).toBe(
      "https://hub.tdouillard.fr/account?return=%2F"
    );
  });

  it("opens the settings page from the Settings item", () => {
    renderMenu();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByText("The settings page")).not.toBeNull();
  });

  it("signs out through the kit's auth object", () => {
    renderMenu();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });

  it("follows the language chosen on the Hub prefs (the menu and the app's text change together)", () => {
    renderMenu();
    act(() => setLang("de"));
    fireEvent.click(screen.getByRole("button", { name: "Kontomenü" }));
    expect(screen.getByRole("button", { name: "Einstellungen" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Abmelden" })).not.toBeNull();
  });
});
