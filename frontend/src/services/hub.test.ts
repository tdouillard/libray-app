import { SupabaseClient } from "hub/kit";
import { base64urlOfText } from "./base64url";

const PROJECT = "https://x.supabase.co";
const APP_ORIGIN = "https://library.tdouillard.fr";
const SESSION_KEY = "libray.session";
const PENDING_KEY = "library.oauth";

// Read by hub.ts when it loads (vi.resetModules + import below); the Vite env is not set in tests.
vi.stubEnv("VITE_SUPABASE_URL", PROJECT);
vi.stubEnv("VITE_SUPABASE_KEY", "anon");
vi.stubEnv("VITE_OAUTH_CLIENT_ID", "library-client");

const b64url = (value: unknown) => base64urlOfText(JSON.stringify(value));
/* A token of this project with the app_access claim, as the platform token hook writes it. */
const tokenFor = (app_access: unknown, iss = `${PROJECT}/auth/v1`) =>
  `${b64url({ alg: "HS256" })}.${b64url({ iss, sub: "u1", exp: 9999999999, app_access })}.sig`;
const user = { id: "u1", email: "me@example.com", user_metadata: {} };
const session = (access_token = tokenFor({ library: "member" })) => ({
  access_token,
  refresh_token: "rt",
  expires_at: 9999999999,
  user,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const headersOf = (init: RequestInit) => init.headers as Record<string, string>;

/* Loads hub.ts afresh, with `stored` as the saved session (read when the module loads). */
async function loadHub(stored?: object) {
  if (stored) localStorage.setItem(SESSION_KEY, JSON.stringify(stored));
  vi.resetModules();
  return import("./hub");
}

function fetchMock(handler: (url: string, init: RequestInit) => Response | Promise<Response> = () => json([])) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("sign-in and sign-out through the Hub", () => {
  const fakeLocation = (pathname = "/collections") => ({
    origin: APP_ORIGIN,
    pathname,
    search: "",
    hash: "",
    assign: vi.fn(),
  });

  it("signs in by leaving for the authorize URL, with the app's callback page and PKCE", async () => {
    const { appAuth } = await loadHub();
    const location = fakeLocation("/collections");
    const client = new SupabaseClient({ url: PROJECT, key: "anon", oauthClientId: "library-client", storage: localStorage });
    await appAuth(client, location).signIn();

    expect(location.assign).toHaveBeenCalledTimes(1);
    const url = new URL(location.assign.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe(`${PROJECT}/auth/v1/oauth/authorize`);
    expect(url.searchParams.get("client_id")).toBe("library-client");
    expect(url.searchParams.get("redirect_uri")).toBe(`${APP_ORIGIN}/auth/callback.html`);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");

    const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY)!);
    expect(pending.state).toBe(url.searchParams.get("state"));
    expect(pending.returnTo).toBe("/collections");
    expect(pending.verifier).toMatch(/^[A-Za-z0-9_-]{86}$/);
  });

  it("signs out here, then goes to the Hub's sign-out page and never to the Hub's home", async () => {
    const calls = fetchMock(() => new Response(null, { status: 204 }));
    const { appAuth } = await loadHub();
    const location = fakeLocation("/collections");
    const client = new SupabaseClient({
      url: PROJECT,
      key: "anon",
      oauthClientId: "library-client",
      storage: localStorage,
      storageKey: SESSION_KEY,
    });
    client.session = session();
    localStorage.setItem(SESSION_KEY, JSON.stringify(client.session));

    await appAuth(client, location).signOut();

    // The session is ended on the server (this browser), then the browser is sent to the Hub.
    expect(calls[0].url).toBe(`${PROJECT}/auth/v1/logout`);
    expect(client.user).toBeNull();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();

    expect(location.assign).toHaveBeenCalledTimes(1);
    const target = location.assign.mock.calls[0][0] as string;
    expect(target).not.toBe("https://hub.tdouillard.fr/");
    expect(target.startsWith("https://hub.tdouillard.fr/signout/?return=")).toBe(true);

    // After the Hub's sign-in card, the user comes back to the app's start page, through a fresh sign-in.
    const next = new URL(new URL(target).searchParams.get("return")!);
    expect(next.origin + next.pathname).toBe(`${PROJECT}/auth/v1/oauth/authorize`);
    expect(next.searchParams.get("redirect_uri")).toBe(`${APP_ORIGIN}/auth/callback.html`);
    expect(JSON.parse(sessionStorage.getItem(PENDING_KEY)!).returnTo).toBe("/");
  });

  it("does not leave the page when single sign-on is not set up", async () => {
    const { appAuth } = await loadHub();
    const location = fakeLocation();
    fetchMock(() => new Response(null, { status: 204 }));
    const client = new SupabaseClient({ url: PROJECT, key: "anon", oauthClientId: "", storage: localStorage });
    await appAuth(client, location).signOut();
    expect(location.assign).not.toHaveBeenCalled();
  });
});

describe("app access comes from the token", () => {
  async function authFor(app_access: unknown) {
    const { appAuth } = await loadHub();
    const client = new SupabaseClient({ url: PROJECT, key: "anon", oauthClientId: "library-client", storage: localStorage });
    client.session = session(tokenFor(app_access));
    return appAuth(client, { origin: APP_ORIGIN, pathname: "/", search: "", hash: "", assign: vi.fn() });
  }

  it("a member of library has access and is not an admin", async () => {
    const auth = await authFor({ library: "member" });
    expect(auth.hasAccess).toBe(true);
    expect(auth.role).toBe("member");
  });

  it("an admin of library has access and the admin role", async () => {
    const auth = await authFor({ library: "admin", expenses: "member" });
    expect(auth.hasAccess).toBe(true);
    expect(auth.role).toBe("admin");
  });

  it("a token that lists only another app has no access", async () => {
    expect((await authFor({ expenses: "admin" })).hasAccess).toBe(false);
  });

  it("a token without app_access has no access", async () => {
    expect((await authFor(undefined)).hasAccess).toBe(false);
  });
});

describe("calls as the signed-in user", () => {
  it("reads library tables with Accept-Profile and writes with Content-Profile", async () => {
    const hub = await loadHub(session());
    const calls = fetchMock();
    await hub.rest("/books?select=*");
    expect(headersOf(calls.at(-1)!.init)["Accept-Profile"]).toBe("library");
    expect(headersOf(calls.at(-1)!.init)["Content-Profile"]).toBeUndefined();
    expect(headersOf(calls.at(-1)!.init).Authorization).toBe("Bearer " + tokenFor({ library: "member" }));

    for (const method of ["POST", "PATCH", "DELETE"]) {
      await hub.rest("/books", { method, body: {} });
      expect(headersOf(calls.at(-1)!.init)["Content-Profile"]).toBe("library");
    }
  });

  it("sends objects of the public schema (profiles, platform RPCs) to public, per call", async () => {
    const hub = await loadHub(session());
    const calls = fetchMock();
    await hub.rest("/rpc/delete_my_account", { method: "POST", body: {}, schema: "public" });
    expect(headersOf(calls.at(-1)!.init)["Content-Profile"]).toBe("public");
  });

  it("calls the public shared-library RPC with the publishable key, in the library schema", async () => {
    const hub = await loadHub();
    const calls = fetchMock(() => json(null));
    await hub.publicRpc("shared_library", { share_token: "t" });
    expect(calls[0].url).toBe(`${PROJECT}/rest/v1/rpc/shared_library`);
    expect(headersOf(calls[0].init)["Content-Profile"]).toBe("library");
    expect(headersOf(calls[0].init).Authorization).toBe("Bearer anon");
  });

  it("updates the user and keeps the new user in the stored session", async () => {
    const hub = await loadHub(session());
    const calls = fetchMock(() => json({ ...user, new_email: "new@example.com" }));
    const listener = vi.fn();
    const stop = hub.onSessionChange(listener);

    const updated = await hub.updateUser({ email: "new@example.com", nonce: "123456" }, "https://app/");

    expect(calls[0].url).toBe(`${PROJECT}/auth/v1/user?redirect_to=${encodeURIComponent("https://app/")}`);
    expect(calls[0].init.method).toBe("PUT");
    expect(updated.new_email).toBe("new@example.com");
    expect(hub.hub.user?.new_email).toBe("new@example.com");
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!).user.new_email).toBe("new@example.com");
    expect(listener).toHaveBeenCalled();
    stop();
  });

  it("uploads a photo untouched and builds a signed URL", async () => {
    const hub = await loadHub(session());
    const calls = fetchMock((url) =>
      url.includes("/object/sign/") ? json({ signedURL: "/object/sign/avatars/u1/avatar.jpg?token=t" }) : json({})
    );
    const blob = new Blob(["x"], { type: "image/jpeg" });
    await hub.uploadObject("avatars", "u1/avatar.jpg", blob);
    expect(calls[0].init.body).toBe(blob);
    expect(headersOf(calls[0].init)["Content-Type"]).toBe("image/jpeg");
    expect(headersOf(calls[0].init)["x-upsert"]).toBe("true");
    expect(headersOf(calls[0].init)["Accept-Profile"]).toBeUndefined();

    expect(await hub.signedUrl("avatars", "u1/avatar.jpg", 3600)).toBe(
      `${PROJECT}/storage/v1/object/sign/avatars/u1/avatar.jpg?token=t`
    );
  });

  it("asks for a reset email with the redirect URL, with the publishable key", async () => {
    const hub = await loadHub();
    const calls = fetchMock(() => new Response(null, { status: 200 }));
    await hub.resetPasswordForEmail("me@example.com", "https://app/");
    expect(calls[0].url).toBe(`${PROJECT}/auth/v1/recover?redirect_to=${encodeURIComponent("https://app/")}`);
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ email: "me@example.com" });
    expect(headersOf(calls[0].init).Authorization).toBe("Bearer anon");
  });

  it("signs out other sessions only", async () => {
    const hub = await loadHub(session());
    const calls = fetchMock(() => new Response(null, { status: 204 }));
    await hub.signOutOthers();
    expect(calls[0].url).toBe(`${PROJECT}/auth/v1/logout?scope=others`);
    expect(hub.hub.user).not.toBeNull();
  });

  it("consumes the session handed over in the URL hash, and recognises a password reset link", async () => {
    const hub = await loadHub();
    fetchMock(() => json(user));
    expect(await hub.consumeHashSession("#foo=bar")).toBe(false);
    expect(await hub.consumeHashSession("#access_token=at2&refresh_token=rt2&expires_in=100&type=signup")).toBe("session");
    expect(hub.hub.user?.id).toBe("u1");
    expect(await hub.consumeHashSession("#access_token=at3&refresh_token=rt3&type=recovery")).toBe("recovery");
  });

  it("forgets the session without calling the server", async () => {
    const hub = await loadHub(session());
    const calls = fetchMock();
    hub.forgetSession();
    expect(hub.hub.user).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("a saved session from another project", () => {
  it("is recognised by the token's issuer", async () => {
    const hub = await loadHub();
    expect(hub.issuedBy(tokenFor({}), PROJECT)).toBe(true);
    expect(hub.issuedBy(tokenFor({}, "https://bbb.supabase.co/auth/v1"), PROJECT)).toBe(false);
    expect(hub.issuedBy("at", PROJECT)).toBe(true);
    expect(hub.issuedBy(undefined, PROJECT)).toBe(false);
  });

  it("is dropped at start-up, so the user signs in again; this project's session is kept", async () => {
    await loadHub(session(tokenFor({ library: "member" }, "https://old.supabase.co/auth/v1")));
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();

    await loadHub(session());
    expect(localStorage.getItem(SESSION_KEY)).not.toBeNull();
  });
});
