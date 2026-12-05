import { fireEvent, render, screen } from "@testing-library/react";
import { NoAccessPage } from "./NoAccessPage";
import { I18nProvider } from "../i18n/I18nContext";
import { setLanguage } from "../i18n";

const auth = { user: { id: "u1", email: "me@example.com" }, signOut: vi.fn() };
vi.mock("../auth/AuthContext", () => ({ useAuth: () => auth }));

afterEach(() => {
  setLanguage("en");
  window.localStorage.clear();
  auth.signOut.mockReset();
});

describe("NoAccessPage", () => {
  it("tells the user they have no access to Library, shows the account and signs out", () => {
    render(<I18nProvider><NoAccessPage /></I18nProvider>);
    expect(screen.getByRole("alert").textContent).toContain("No access to Library");
    expect(screen.getByTestId("no-access-email").textContent).toBe("me@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Sign out/ }));
    expect(auth.signOut).toHaveBeenCalled();
  });

  it("is translated", () => {
    window.localStorage.setItem("libray.language", "fr");
    render(<I18nProvider><NoAccessPage /></I18nProvider>);
    expect(screen.getByRole("alert").textContent).toContain("Aucun accès à la Bibliothèque");
  });
});
