import { SupabaseClient } from "./supabase";
import { OAuthError, challengeFor } from "./oauth";
import { base64urlOfText } from "./base64url";

const PENDING_KEY = "library.oauth";
const SESSION_KEY = "libray.session";

function memoryStorage(seed: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(seed));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const user = { id: "u1", email: "me@example.com" };
const b64url = (value: unknown) => base64urlOfText(JSON.stringify(value));
const tokenWith = (app_access: unknown) => `${b64url({ alg: "HS256" })}.${b64url({ sub: "u1", app_access })}.sig`;

/* `now` is fixed at 1000 s, so a session with expires_at 1000 is expired and one with 4600 is fresh. */
function setup(handler: (url: string, init: RequestInit) => Response | Promise<Response>, { oauthClientId = "library", session }: { oauthClientId?: string; session?: object } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  }) as unknown as typeof fetch;
  const storage = memoryStorage(session ? { [SESSION_KEY]: JSON.stringify(session) } : {});
  const oauthStorage = memoryStorage();
  const redirected: string[] = [];
  const client = new SupabaseClient({
    url: "https://x.supabase.co/",
    key: "pub",
    storage,
    oauthStorage,
    fetchFn,
    now: () => 1_000_000,
    oauthClientId,
    origin: "https://library.tdouillard.fr",
    redirect: (target) => void redirected.push(target),
  });
  return { client, calls, storage, oauthStorage, redirected };
}

const headersOf = (call: { init: RequestInit }) => call.init.headers as Record<string, string>;
const formOf = (call: { init: RequestInit }) => Object.fromEntries(new URLSearchParams(call.init.body as string));

describe("hub sign-in: start", () => {
  it("keeps the verifier, state and return path, then leaves for the authorize URL", async () => {
    const { client, oauthStorage, redirected } = setup(() => json({}));
    await client.signInWithHub("/collections");

    const pending = JSON.parse(oauthStorage.getItem(PENDING_KEY)!);
    expect(pending.returnTo).toBe("/collections");
    expect(pending.verifier).toMatch(/^[A-Za-z0-9_-]{86}$/);

    const url = new URL(redirected[0]);
    expect(url.origin + url.pathname).toBe("https://x.supabase.co/auth/v1/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("library");
    expect(url.searchParams.get("redirect_uri")).toBe("https://library.tdouillard.fr/auth/callback");
    expect(url.searchParams.get("state")).toBe(pending.state);
    expect(url.searchParams.get("code_challenge")).toBe(await challengeFor(pending.verifier));
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("does not start without a client id", async () => {
    const { client, redirected } = setup(() => json({}), { oauthClientId: "" });
    await expect(client.signInWithHub("/")).rejects.toBeInstanceOf(OAuthError);
    expect(redirected).toHaveLength(0);
  });
});

describe("hub sign-in: callback", () => {
  const pending = { verifier: "VERIFIER", state: "st", returnTo: "/scan" };

  it("refuses a state that does not match and forgets the saved sign-in", async () => {
    const { client, oauthStorage, calls } = setup(() => json({}));
    oauthStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    await expect(client.completeOAuthSignIn("?code=c&state=other")).rejects.toMatchObject({ code: "state" });
    expect(oauthStorage.getItem(PENDING_KEY)).toBeNull();
    expect(calls).toHaveLength(0);
    expect(client.user).toBeNull();
  });

  it("refuses a callback with no saved sign-in", async () => {
    const { client, calls } = setup(() => json({}));
    await expect(client.completeOAuthSignIn("?code=c&state=st")).rejects.toMatchObject({ code: "state" });
    expect(calls).toHaveLength(0);
  });

  it("reports access_denied with the state intact, without any token request", async () => {
    const { client, oauthStorage, calls } = setup(() => json({}));
    oauthStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    await expect(client.completeOAuthSignIn("?error=access_denied&state=st")).rejects.toMatchObject({ code: "access_denied" });
    expect(calls).toHaveLength(0);
    expect(client.user).toBeNull();
    expect(oauthStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("exchanges the code with the verifier and stores an OAuth session", async () => {
    const { client, oauthStorage, calls, storage } = setup((url) =>
      url.includes("/oauth/token") ? json({ access_token: tokenWith({ library: "member" }), refresh_token: "rt", expires_in: 3600, user }) : json(user)
    );
    oauthStorage.setItem(PENDING_KEY, JSON.stringify(pending));

    expect(await client.completeOAuthSignIn("?code=the-code&state=st")).toBe("/scan");

    const exchange = calls[0];
    expect(exchange.url).toBe("https://x.supabase.co/auth/v1/oauth/token");
    expect(exchange.init.method).toBe("POST");
    expect(headersOf(exchange)["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(headersOf(exchange).apikey).toBe("pub");
    expect(formOf(exchange)).toEqual({
      grant_type: "authorization_code",
      code: "the-code",
      client_id: "library",
      redirect_uri: "https://library.tdouillard.fr/auth/callback",
      code_verifier: "VERIFIER",
    });
    expect(client.user?.id).toBe("u1");
    expect(client.appAccess).toEqual({ library: "member" });
    expect(JSON.parse(storage.getItem(SESSION_KEY)!)).toMatchObject({ via: "oauth", refresh_token: "rt" });
    expect(oauthStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("loads the user when the token response has none", async () => {
    const { client, oauthStorage, calls } = setup((url) =>
      url.includes("/oauth/token") ? json({ access_token: "at", refresh_token: "rt", expires_in: 3600 }) : json(user)
    );
    oauthStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    await client.completeOAuthSignIn("?code=c&state=st");
    expect(calls[1].url).toBe("https://x.supabase.co/auth/v1/user");
    expect(headersOf(calls[1]).Authorization).toBe("Bearer at");
    expect(client.user?.id).toBe("u1");
  });

  it("does not replay a used callback", async () => {
    const { client, oauthStorage } = setup((url) =>
      url.includes("/oauth/token") ? json({ access_token: "at", refresh_token: "rt", expires_in: 3600, user }) : json(user)
    );
    oauthStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    await client.completeOAuthSignIn("?code=c&state=st");
    await expect(client.completeOAuthSignIn("?code=c&state=st")).rejects.toMatchObject({ code: "state" });
  });

  it("passes a token endpoint failure through", async () => {
    const { client, oauthStorage } = setup(() => json({ error: "invalid_grant", error_description: "Code expired" }, 400));
    oauthStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    await expect(client.completeOAuthSignIn("?code=c&state=st")).rejects.toThrow("Code expired");
    expect(client.user).toBeNull();
  });
});

describe("refresh", () => {
  const expired = { access_token: "old", refresh_token: "rt", expires_at: 1000, user };

  it("refreshes an OAuth session at the OAuth token endpoint with the client id", async () => {
    const { client, calls, storage } = setup(
      () => json({ access_token: tokenWith({ library: "member" }), refresh_token: "rt2", expires_in: 3600 }),
      { session: { ...expired, via: "oauth" } }
    );
    await client.accessToken();
    expect(calls[0].url).toBe("https://x.supabase.co/auth/v1/oauth/token");
    expect(formOf(calls[0])).toEqual({ grant_type: "refresh_token", refresh_token: "rt", client_id: "library" });
    expect(JSON.parse(storage.getItem(SESSION_KEY)!)).toMatchObject({ via: "oauth", refresh_token: "rt2" });
    expect(client.user?.id).toBe("u1");
  });

  it("refreshes a password session at the password endpoint, and keeps it out of the OAuth flow", async () => {
    const { client, calls, storage } = setup(() => json({ access_token: "new", refresh_token: "rt2", expires_in: 3600, user }), {
      session: expired,
    });
    await client.accessToken();
    expect(calls[0].url).toBe("https://x.supabase.co/auth/v1/token?grant_type=refresh_token");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ refresh_token: "rt" });
    expect(JSON.parse(storage.getItem(SESSION_KEY)!).via).toBeUndefined();
  });

  it("drops an OAuth session the server refuses to refresh", async () => {
    const { client } = setup(() => json({ error: "invalid_grant" }, 400), { session: { ...expired, via: "oauth" } });
    await expect(client.accessToken()).rejects.toThrow();
    expect(client.user).toBeNull();
  });

  it("tells listeners when the stored session changes, and reads the new app_access", async () => {
    const { client } = setup(() => json({ access_token: tokenWith({ library: "admin" }), refresh_token: "rt2", expires_in: 3600, user }), {
      session: { ...expired, via: "oauth", access_token: tokenWith({ library: "member" }) },
    });
    expect(client.appAccess).toEqual({ library: "member" });
    const listener = vi.fn();
    const stop = client.onSessionChange(listener);
    await client.accessToken();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(client.appAccess).toEqual({ library: "admin" });
    stop();
    client.forgetSession();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
