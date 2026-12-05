import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { OAuthCallbackPage } from "./OAuthCallbackPage";
import { I18nProvider } from "../i18n/I18nContext";
import { setLanguage } from "../i18n";
import { OAuthError } from "../services/oauth";

const auth = { user: null, signOut: vi.fn() };
vi.mock("../auth/AuthContext", () => ({ useAuth: () => auth }));

afterEach(() => {
  setLanguage("en");
  window.localStorage.clear();
  auth.signOut.mockReset();
  history.replaceState(null, "", "/");
});

const renderPage = (props: Parameters<typeof OAuthCallbackPage>[0], strict = false) => {
  const page = (
    <I18nProvider>
      <OAuthCallbackPage {...props} />
    </I18nProvider>
  );
  return render(strict ? <StrictMode>{page}</StrictMode> : page);
};

describe("OAuthCallbackPage", () => {
  it("exchanges the query string, takes the code out of the address bar and opens the app", async () => {
    history.replaceState(null, "", "/auth/callback?code=abc&state=xyz");
    const complete = vi.fn().mockResolvedValue("/collections");
    const onDone = vi.fn();
    renderPage({ search: "?code=abc&state=xyz", complete, onDone });

    await waitFor(() => expect(onDone).toHaveBeenCalledWith("/collections"));
    expect(complete).toHaveBeenCalledWith("?code=abc&state=xyz");
    expect(location.pathname).toBe("/");
    expect(location.search).toBe("");
  });

  it("exchanges the code only once, even when React runs the effects twice", async () => {
    const complete = vi.fn().mockResolvedValue("/");
    const onDone = vi.fn();
    renderPage({ search: "?code=abc&state=xyz", complete, onDone }, true);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("shows an error screen when the state does not match", async () => {
    const complete = vi.fn().mockRejectedValue(new OAuthError("state", "State mismatch."));
    const onLeave = vi.fn();
    renderPage({ search: "?code=abc&state=bad", complete, onDone: vi.fn(), onLeave });

    expect((await screen.findByRole("alert")).textContent).toContain("Sign-in could not be completed");
    fireEvent.click(screen.getByRole("button", { name: "Back to sign-in" }));
    expect(onLeave).toHaveBeenCalled();
  });

  it("shows the no-access page when the hub denied the sign-in", async () => {
    const complete = vi.fn().mockRejectedValue(new OAuthError("access_denied", "Access denied."));
    const onDone = vi.fn();
    const onLeave = vi.fn();
    renderPage({ search: "?error=access_denied&state=s", complete, onDone, onLeave });

    expect((await screen.findByRole("alert")).textContent).toContain("No access to Library");
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Sign out/ }));
    expect(onLeave).toHaveBeenCalled();
  });
});
