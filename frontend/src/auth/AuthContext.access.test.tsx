import { act, render, screen, waitFor } from "@testing-library/react";

import { base64urlOfText } from "../services/base64url";
const b64url = (value: unknown) => base64urlOfText(JSON.stringify(value));
const tokenWith = (app_access: unknown) => `${b64url({ alg: "HS256" })}.${b64url({ sub: "u1", app_access })}.sig`;

/* The Hub kit's client reads its session from localStorage when the module loads, so each case seeds it first and
   loads AuthContext afresh. */
async function mountWith(access: unknown) {
  window.localStorage.setItem(
    "libray.session",
    JSON.stringify({
      access_token: tokenWith(access),
      refresh_token: "rt",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: "u1", email: "me@example.com" },
    })
  );
  vi.resetModules();
  const { AuthProvider, useAuth } = await import("./AuthContext");
  function Probe() {
    const { ready, hasAccess, isAdmin } = useAuth();
    return <p data-testid="probe">{ready ? `${hasAccess}/${isAdmin}` : "loading"}</p>;
  }
  render(<AuthProvider><Probe /></AuthProvider>);
  await waitFor(() => expect(screen.getByTestId("probe").textContent).not.toBe("loading"));
  return screen.getByTestId("probe").textContent;
}

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("AuthProvider keeps app_access current", () => {
  it("re-reads app_access when the Hub kit stores a refreshed token mid-session", async () => {
    window.localStorage.setItem(
      "libray.session",
      JSON.stringify({
        access_token: tokenWith({ library: "member" }),
        refresh_token: "rt",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "u1", email: "me@example.com" },
      })
    );
    vi.resetModules();
    const { AuthProvider, useAuth } = await import("./AuthContext");
    const { hub } = await import("../services/hub");
    function Probe() {
      const { ready, hasAccess, isAdmin } = useAuth();
      return <p data-testid="probe">{ready ? `${hasAccess}/${isAdmin}` : "loading"}</p>;
    }
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("probe").textContent).toBe("true/false"));

    // The token has expired; the next call refreshes it, which stores the new token (as the kit does).
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ access_token: tokenWith({ library: "admin" }), refresh_token: "rt2", expires_in: 3600, user: { id: "u1", email: "me@example.com" } }),
          { status: 200 }
        )
      )
    );
    hub.session!.expires_at = 0;
    await act(async () => {
      await hub.accessToken();
    });
    await waitFor(() => expect(screen.getByTestId("probe").textContent).toBe("true/true"));
  });
});

describe("AuthProvider and app_access", () => {
  it("a token with library = member has access and is not an admin", async () => {
    expect(await mountWith({ library: "member" })).toBe("true/false");
  });
  it("a token with library = admin is an admin", async () => {
    expect(await mountWith({ library: "admin", expenses: "member" })).toBe("true/true");
  });
  it("a token without library has no access, even if it lists another app as admin", async () => {
    expect(await mountWith({ expenses: "admin" })).toBe("false/false");
  });
  it("a token without app_access has no access", async () => {
    expect(await mountWith(undefined)).toBe("false/false");
  });
});
