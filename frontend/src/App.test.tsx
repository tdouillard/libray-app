import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthGate, NotFoundPage } from "./App";
import { I18nProvider } from "./i18n/I18nContext";

const auth = {
  user: { id: "u1", email: "me@example.com" } as unknown,
  ready: true,
  recovering: false,
  hasAccess: false,
  signOut: vi.fn(),
};
vi.mock("./auth/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("./auth/useLanguage", () => ({ useLanguageSync: () => {} }));
vi.mock("./pages/LoginPage", () => ({ LoginPage: () => <p>login page</p> }));
vi.mock("./pages/ResetPasswordPage", () => ({ ResetPasswordPage: () => <p>reset page</p> }));

const renderGate = () => render(<I18nProvider><AuthGate /></I18nProvider>);

afterEach(() => {
  Object.assign(auth, { user: { id: "u1", email: "me@example.com" }, ready: true, recovering: false, hasAccess: false });
});

describe("AuthGate", () => {
  it("shows the no-access page to a signed-in user without the library app", () => {
    renderGate();
    expect(screen.getByRole("alert").textContent).toContain("No access to Library");
  });

  it("shows the login form when signed out (not the no-access page)", () => {
    auth.user = null;
    renderGate();
    expect(screen.getByText("login page")).not.toBeNull();
    expect(screen.queryByText(/No access to Library/)).toBeNull();
  });

  it("lets a user without access finish a password reset", () => {
    auth.recovering = true;
    renderGate();
    expect(screen.getByText("reset page")).not.toBeNull();
  });
});

describe("NotFoundPage", () => {
  it("leads back to the books", () => {
    render(<I18nProvider><MemoryRouter><NotFoundPage /></MemoryRouter></I18nProvider>);
    expect(screen.getByRole("heading", { name: "Page not found" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "Back to the books" }).getAttribute("href")).toBe("/");
  });
});
