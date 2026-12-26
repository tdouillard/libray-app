import { act, fireEvent, render, screen } from "@testing-library/react";
import { LoginPage } from "./LoginPage";
import { I18nProvider } from "../i18n/I18nContext";
import { setLanguage } from "../i18n";

const auth = {
  signInWithHub: vi.fn(),
  ssoEnabled: true,
};
vi.mock("../auth/AuthContext", () => ({ useAuth: () => auth }));

const renderLogin = () =>
  render(
    <I18nProvider>
      <LoginPage />
    </I18nProvider>
  );

beforeEach(() => {
  auth.ssoEnabled = true;
  auth.signInWithHub.mockReset().mockResolvedValue(undefined);
  history.replaceState(null, "", "/");
});

afterEach(() => setLanguage("en"));

describe("LoginPage", () => {
  it("offers the Hub sign-in and no password form", () => {
    renderLogin();
    expect(screen.getByRole("button", { name: "Sign in with your account" })).not.toBeNull();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  it("without single sign-on says so and offers no button", () => {
    auth.ssoEnabled = false;
    renderLogin();
    expect(screen.queryByRole("button", { name: "Sign in with your account" })).toBeNull();
    expect(screen.getByText(/not set up in this build/i)).not.toBeNull();
  });

  it("starts the Hub sign-in", () => {
    renderLogin();
    fireEvent.click(screen.getByRole("button", { name: "Sign in with your account" }));
    expect(auth.signInWithHub).toHaveBeenCalledTimes(1);
  });

  it("shows the sign-in error and lets the user try again", async () => {
    auth.signInWithHub.mockRejectedValue(new Error("Single sign-on is not configured."));
    renderLogin();
    fireEvent.click(screen.getByRole("button", { name: "Sign in with your account" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Single sign-on is not configured.");
    expect((screen.getByRole("button", { name: "Sign in with your account" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("can be used again when Safari restores the page after going back from the Hub", async () => {
    renderLogin();
    const button = screen.getByRole("button", { name: "Sign in with your account" }) as HTMLButtonElement;
    fireEvent.click(button);
    await act(async () => {});
    expect(button.disabled).toBe(true);
    fireEvent(window, Object.assign(new Event("pageshow"), { persisted: true }));
    expect(button.disabled).toBe(false);
  });

  it("is translated, including the Hub button", () => {
    setLanguage("fr");
    window.localStorage.setItem("libray.language", "fr");
    renderLogin();
    expect(screen.getByRole("button", { name: "Se connecter avec votre compte" })).not.toBeNull();
    window.localStorage.clear();
  });
});
