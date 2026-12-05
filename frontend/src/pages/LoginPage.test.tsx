import { fireEvent, render, screen } from "@testing-library/react";
import { LoginPage } from "./LoginPage";
import { I18nProvider } from "../i18n/I18nContext";
import { setLanguage } from "../i18n";

const auth = {
  signIn: vi.fn(),
  signInWithHub: vi.fn(),
  ssoEnabled: false,
};
vi.mock("../auth/AuthContext", () => ({ useAuth: () => auth }));

const renderLogin = () =>
  render(
    <I18nProvider>
      <LoginPage />
    </I18nProvider>
  );

beforeEach(() => {
  auth.ssoEnabled = false;
  auth.signIn.mockReset().mockResolvedValue(undefined);
  auth.signInWithHub.mockReset().mockResolvedValue(undefined);
  history.replaceState(null, "", "/");
});

afterEach(() => setLanguage("en"));

describe("LoginPage", () => {
  it("without single sign-on shows only the password form", () => {
    renderLogin();
    expect(screen.queryByRole("button", { name: "Sign in with your account" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Use password here" })).toBeNull();
    expect(screen.getByLabelText("Email")).not.toBeNull();
  });

  it("with single sign-on shows the hub button first and folds the password form behind a link", () => {
    auth.ssoEnabled = true;
    renderLogin();
    expect(screen.getByRole("button", { name: "Sign in with your account" })).not.toBeNull();
    expect(screen.queryByLabelText("Email")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Use password here" }));
    expect(screen.getByLabelText("Email")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Use password here" })).toBeNull();
  });

  it("starts the hub sign-in with the page the user asked for", () => {
    auth.ssoEnabled = true;
    history.replaceState(null, "", "/collections?sort=title");
    renderLogin();
    fireEvent.click(screen.getByRole("button", { name: "Sign in with your account" }));
    expect(auth.signInWithHub).toHaveBeenCalledWith("/collections?sort=title");
  });

  it("shows the hub sign-in error and lets the user try again", async () => {
    auth.ssoEnabled = true;
    auth.signInWithHub.mockRejectedValue(new Error("Single sign-on is not configured."));
    renderLogin();
    fireEvent.click(screen.getByRole("button", { name: "Sign in with your account" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Single sign-on is not configured.");
    expect((screen.getByRole("button", { name: "Sign in with your account" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("signs in with the password form when it is shown", () => {
    auth.ssoEnabled = true;
    renderLogin();
    fireEvent.click(screen.getByRole("button", { name: "Use password here" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "me@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(auth.signIn).toHaveBeenCalledWith("me@example.com", "secret");
  });

  it("is translated, including the hub button", () => {
    auth.ssoEnabled = true;
    setLanguage("fr");
    window.localStorage.setItem("libray.language", "fr");
    renderLogin();
    expect(screen.getByRole("button", { name: "Se connecter avec votre compte" })).not.toBeNull();
    window.localStorage.clear();
  });
});
