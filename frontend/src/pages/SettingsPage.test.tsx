import { version } from "../../package.json";
import changelog from "../../../CHANGELOG.md?raw";
import changelogFr from "../../../CHANGELOG.fr.md?raw";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { changelogSections, createDeviceStore, defineHubElements, parseChangelog, setLang as setKitLang, THEME_KEY } from "hub/kit";
import { ProfileMenu } from "../components/ProfileMenu";
import { SettingsPage } from "./SettingsPage";
import { I18nProvider } from "../i18n/I18nContext";
import { initAppSettings, SETTINGS_APP_ID } from "../appSettings";

// The kit's auth object, signed in as "me" (services/hub.ts exports it).
const { auth, user, access } = vi.hoisted(() => {
  const user = { id: "u1", email: "me@example.com", user_metadata: {} } as Record<string, unknown>;
  return {
    user,
    access: { isAdmin: false },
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
vi.mock("../services/hub", () => ({ auth, rest: vi.fn().mockResolvedValue([]) }));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ user, isAdmin: access.isAdmin }) }));
// The sources screen has its own tests (components/sources): here only its section is checked.
vi.mock("../components/sources/SourcesPanel", () => ({ SourcesPanel: () => "Sources panel" }));
// No library shares in these tests: the Sharing section shows its "off" state.
vi.mock("../services/sharing", () => ({
  getMyShare: vi.fn().mockResolvedValue(null),
  enableShare: vi.fn(),
  regenerateShare: vi.fn(),
  disableShare: vi.fn(),
  shareUrl: (token: string) => `https://library.tdouillard.fr/?share=${token}`,
}));

defineHubElements();

// Menu on the home page, settings page on /settings: the way a user reaches them.
const renderApp = () =>
  render(
    <MemoryRouter initialEntries={["/"]}>
      <I18nProvider>
        <Routes>
          <Route
            path="/"
            element={
              <>
                <ProfileMenu />
                <p>Books page</p>
              </>
            }
          />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </I18nProvider>
    </MemoryRouter>
  );

// The settings page alone, in the app's current language: the What's new panel is what these tests look at.
const renderSettingsPage = () =>
  render(
    <MemoryRouter initialEntries={["/settings"]}>
      <I18nProvider>
        <SettingsPage />
      </I18nProvider>
    </MemoryRouter>
  );

const openMenu = () => fireEvent.click(screen.getByRole("button", { name: "Account menu" }));

// The first item of a version's first list, read from a changelog file (never typed here).
const firstItemOf = (markdown: string) => changelogSections(parseChangelog(markdown)[0])[0].items[0];

describe("settings from the profile menu", () => {
  beforeAll(async () => {
    await initAppSettings();
  });

  afterEach(() => {
    access.isAdmin = false;
    window.localStorage.clear();
    document.cookie = "hub_prefs=; Path=/; Max-Age=0";
    document.documentElement.removeAttribute("data-theme");
    act(() => setKitLang("en"));
  });

  it("opens the settings page from the menu, with the Account, Preferences and the library's sections", async () => {
    renderApp();
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    expect(await screen.findByRole("button", { name: /Books/ })).not.toBeNull();
    expect(screen.getByRole("button", { name: /Sharing/ })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /AI reading/ })).toBeNull();
    expect(screen.getByText("Manage account on Hub")).not.toBeNull();
    expect(screen.getByText(`Version ${version} · What's new`)).not.toBeNull();
  });

  it("opens the What's new panel from the version line, with the top entry of the real CHANGELOG.md", async () => {
    renderApp();
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    const line = await screen.findByRole("button", { name: /What's new/ });
    expect(line.textContent).toContain(`Version ${version}`);
    fireEvent.click(line);

    const top = parseChangelog(changelog)[0];
    expect(top.version).toBe(version);
    const dialog = await screen.findByRole("dialog", { name: "What's new" });
    expect(await within(dialog).findByRole("heading", { name: new RegExp(`Version ${top.version}`) })).not.toBeNull();
    const firstItem = changelogSections(top)[0].items[0];
    expect(await within(dialog).findByText(firstItem)).not.toBeNull();

    // Escape closes the panel and the focus goes back to the line.
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(line).toHaveFocus();
  });

  it("shows the What's new panel in French: the translated top entry, its list marked lang=\"fr\"", async () => {
    act(() => setKitLang("fr"));
    renderSettingsPage();
    fireEvent.click(await screen.findByRole("button", { name: /Nouveautés/ }));

    const top = parseChangelog(changelogFr)[0];
    expect(top.version).toBe(version);
    const dialog = await screen.findByRole("dialog", { name: "Nouveautés" });
    expect(await within(dialog).findByRole("heading", { name: new RegExp(`Version ${top.version}`) })).not.toBeNull();
    const item = await within(dialog).findByText(firstItemOf(changelogFr));
    expect(item.closest("ul")).toHaveAttribute("lang", "fr");
    expect(within(dialog).queryByText(firstItemOf(changelog))).toBeNull();
  });

  it("follows the app's language when it changes: the open panel shows that translation", async () => {
    renderSettingsPage();
    fireEvent.click(await screen.findByRole("button", { name: /What's new/ }));
    const dialog = await screen.findByRole("dialog", { name: "What's new" });

    const english = await within(dialog).findByText(firstItemOf(changelog));
    expect(english.closest("ul")).toHaveAttribute("lang", "en");

    act(() => setKitLang("fr"));
    const french = await within(dialog).findByText(firstItemOf(changelogFr));
    expect(french.closest("ul")).toHaveAttribute("lang", "fr");
    expect(within(dialog).queryByText(firstItemOf(changelog))).toBeNull();
  });

  it("shows the error log to administrators only", async () => {
    const { unmount } = renderApp();
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByRole("button", { name: /Sharing/ });
    expect(screen.queryByRole("button", { name: /Errors/ })).toBeNull();
    unmount();

    access.isAdmin = true;
    renderApp();
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("button", { name: /Errors/ })).not.toBeNull();
    expect(await screen.findByText("No error recorded.")).not.toBeNull();
  });

  it("shows the sources to administrators only, before the errors", async () => {
    const { unmount } = renderApp();
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByRole("button", { name: /Sharing/ });
    expect(screen.queryByRole("button", { name: /Sources/ })).toBeNull();
    expect(screen.queryByText("Sources panel")).toBeNull();
    unmount();

    access.isAdmin = true;
    renderApp();
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByText("Sources panel")).not.toBeNull();
    const sections = screen.getAllByRole("button", { name: /Sources|Errors/ });
    expect(sections.map((section) => section.textContent)).toEqual([expect.stringMatching(/Sources/), expect.stringMatching(/Errors/)]);
  });

  it("switches the theme from the menu: the page and the saved choice follow", () => {
    renderApp();
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Dark" }));

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem(THEME_KEY)).toBe("dark");
  });

  it("switches the language from the menu: the menu and the app's text change", () => {
    renderApp();
    openMenu();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "fr" } });

    expect(document.documentElement.lang).toBe("fr");
    expect(screen.getByRole("button", { name: "Menu du compte" })).not.toBeNull();
    expect(window.localStorage.getItem("hub.lang")).toBe("fr");
  });

  it("keeps a library setting changed on the settings page on this device", async () => {
    renderApp();
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    fireEvent.click(await screen.findByRole("button", { name: "List" }));

    await waitFor(() => expect(createDeviceStore(SETTINGS_APP_ID).load()).toMatchObject({ defaultView: "list" }));
  });
});
