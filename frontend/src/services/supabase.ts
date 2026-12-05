/* Minimal Supabase client (GoTrue email/password auth + PostgREST over fetch) with a persisted session.
   Same approach as the expense-split project (but against libray-app's own Supabase project). */

import { t, type MessageKey } from "../i18n";
import { appAccessOf, type AppAccess } from "./appAccess";
import { base64urlDecode } from "./base64url";
import {
  OAUTH_CLIENT_ID,
  OAUTH_STORAGE_KEY,
  OAuthError,
  authorizeUrl,
  callbackRedirectUri,
  challengeFor,
  createVerifier,
  randomBase64url,
  safeReturnTo,
} from "./oauth";

const SESSION_KEY = "libray.session";

/* True when the token's issuer is this project's Auth server (iss = "<project url>/auth/v1").
   A token that can't be decoded is kept (the server stays the judge). */
export function issuedBy(accessToken: string | undefined, projectUrl: string): boolean {
  if (!accessToken) return false;
  try {
    const iss = JSON.parse(new TextDecoder().decode(base64urlDecode(accessToken.split(".")[1])))?.iss;
    return typeof iss !== "string" || iss.replace(/\/+$/, "").startsWith(projectUrl.replace(/\/+$/, ""));
  } catch {
    return true;
  }
}
const EXPIRY_SKEW_SECONDS = 60;

export interface SupabaseUser {
  id: string;
  email?: string;
  new_email?: string;
  user_metadata?: { username?: string; language?: string } & Record<string, unknown>;
}

interface Session {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: SupabaseUser;
  /* "oauth" when the session came from the hub: refreshed at the OAuth token endpoint with the client id. */
  via?: "oauth";
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/* Schema of this app's tables in the shared Supabase project. */
export const APP_SCHEMA = "library";

/* PostgREST picks the schema from Accept-Profile (reads) or Content-Profile (writes and RPC calls).
   No schema = no header (auth and storage calls have none). */
export function profileHeaders(method: string, schema?: string | null): Record<string, string> {
  if (!schema) return {};
  return method === "GET" || method === "HEAD" ? { "Accept-Profile": schema } : { "Content-Profile": schema };
}

/* Maps Supabase error codes to message keys (see the i18n dictionaries). */
const KNOWN_ERRORS: Record<string, MessageKey> = {
  invalid_credentials: "error.invalid_credentials",
  email_not_confirmed: "error.email_not_confirmed",
  over_email_send_rate_limit: "error.over_email_send_rate_limit",
  weak_password: "error.weak_password",
  same_password: "error.same_password",
  reauthentication_needed: "error.reauthentication_needed",
  reauthentication_not_valid: "error.reauthentication_not_valid",
  email_exists: "error.email_exists",
  email_address_invalid: "error.email_address_invalid",
  recent_login_required: "error.recent_login_required",
};

function messageOf(data: any, status: number): string {
  for (const code of [data?.error_code, data?.code, data?.message]) {
    if (code && Object.prototype.hasOwnProperty.call(KNOWN_ERRORS, code)) return t(KNOWN_ERRORS[code]);
  }
  if (/invalid login credentials/i.test(data?.msg || data?.message || "")) return t("error.invalid_credentials");
  return data?.msg || data?.message || data?.error_description || data?.error || `Error ${status}`;
}

export interface SupabaseOptions {
  url: string;
  key: string;
  /* Database schema of this app's tables (default "library"). PostgREST calls only. */
  schema?: string;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  fetchFn?: typeof fetch;
  now?: () => number;
  /* Public client id of this app's OAuth client on the hub. Empty = no single sign-on. */
  oauthClientId?: string;
  /* Holds the sign-in in progress (verifier, state, return path) until the callback. */
  oauthStorage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /* Origin of this app (redirect_uri = origin + /auth/callback). */
  origin?: string;
  /* Leaves the page for the authorize URL (default: a full navigation). */
  redirect?: (url: string) => void;
}

interface CallOptions {
  method?: string;
  body?: unknown;
  token?: string;
  headers?: Record<string, string>;
  /* Sent as an application/x-www-form-urlencoded body (OAuth token endpoint) instead of JSON. */
  form?: Record<string, string>;
}

export class SupabaseClient {
  private url: string;
  private key: string;
  private schema: string;
  private storage: SupabaseOptions["storage"];
  private fetchFn: typeof fetch;
  private now: () => number;
  private session: Session | null;
  private oauthClientId: string;
  private oauthStorage: SupabaseOptions["oauthStorage"];
  private origin: string;
  private redirect: (url: string) => void;
  private listeners = new Set<() => void>();

  constructor({
    url,
    key,
    schema = APP_SCHEMA,
    storage = globalThis.localStorage,
    fetchFn = (...a) => globalThis.fetch(...a),
    now = Date.now,
    oauthClientId = "",
    oauthStorage = globalThis.sessionStorage,
    origin = globalThis.location?.origin ?? "",
    redirect = (target) => globalThis.location.assign(target),
  }: SupabaseOptions) {
    this.url = url.replace(/\/$/, "");
    this.key = key;
    this.schema = schema;
    this.storage = storage;
    this.fetchFn = fetchFn;
    this.now = now;
    this.oauthClientId = oauthClientId;
    this.oauthStorage = oauthStorage;
    this.origin = origin;
    this.redirect = redirect;
    this.session = this.readSession();
  }

  /* Calls `listener` after every change of the stored session: sign-in, token refresh, sign-out. */
  onSessionChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  get user(): SupabaseUser | null {
    return this.session?.user ?? null;
  }

  /* Roles per app from the access token ({} when signed out). Read from the token, so it follows each refresh. */
  get appAccess(): AppAccess {
    return appAccessOf(this.session?.access_token);
  }

  private readSession(): Session | null {
    let session: Session | null;
    try {
      session = JSON.parse(this.storage?.getItem(SESSION_KEY) ?? "null") || null;
    } catch {
      return null;
    }
    // A session saved for another Supabase project (e.g. before the move to the shared project) can never
    // work here: its token is rejected and its refresh token is unknown. Drop it so the user signs in again.
    if (session && !issuedBy(session.access_token, this.url)) {
      this.storage?.removeItem(SESSION_KEY);
      return null;
    }
    return session;
  }

  private writeSession(session: Session | null) {
    this.session = session;
    if (this.storage) {
      if (session) this.storage.setItem(SESSION_KEY, JSON.stringify(session));
      else this.storage.removeItem(SESSION_KEY);
    }
    for (const listener of this.listeners) listener();
  }

  private async call(path: string, { method = "GET", body, token, headers = {}, form }: CallOptions = {}) {
    let res: Response;
    const raw = body instanceof Blob;
    try {
      res = await this.fetchFn(this.url + path, {
        method,
        headers: {
          apikey: this.key,
          "Content-Type": form ? "application/x-www-form-urlencoded" : raw ? (body as Blob).type : "application/json",
          Authorization: "Bearer " + (token || this.key),
          ...headers,
        },
        body: form ? new URLSearchParams(form).toString() : body === undefined ? undefined : raw ? (body as Blob) : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(t("error.network"));
    }
    const text = await res.text();
    let data: any = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { message: text };
      }
    }
    if (!res.ok) throw new ApiError(messageOf(data, res.status), res.status);
    return data;
  }

  private storeTokens(data: any, { via, user }: { via?: "oauth"; user?: SupabaseUser } = {}) {
    this.writeSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: data.expires_at || Math.floor(this.now() / 1000) + (data.expires_in || 3600),
      user: (data.user ?? user) as SupabaseUser,
      ...(via ? { via } : {}),
    });
  }

  async signIn(email: string, password: string): Promise<SupabaseUser | null> {
    this.storeTokens(await this.call("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } }));
    return this.user;
  }

  /* Starts the hub sign-in: keeps a PKCE verifier and a state in sessionStorage, then leaves for the authorize URL.
     `returnTo` is the in-app path to open once signed in. */
  async signInWithHub(returnTo = "/"): Promise<void> {
    if (!this.oauthClientId) throw new OAuthError("failed", "Single sign-on is not configured.");
    const verifier = createVerifier();
    const state = randomBase64url(32);
    const challenge = await challengeFor(verifier);
    this.oauthStorage?.setItem(OAUTH_STORAGE_KEY, JSON.stringify({ verifier, state, returnTo: safeReturnTo(returnTo) }));
    this.redirect(
      authorizeUrl({
        supabaseUrl: this.url,
        clientId: this.oauthClientId,
        redirectUri: callbackRedirectUri(this.origin),
        state,
        challenge,
      })
    );
  }

  /* Second half of the hub sign-in, on /auth/callback. Checks `state`, then exchanges the one-time code with the
     verifier and stores the session (marked "oauth"). Returns the in-app path to open. The saved sign-in is
     removed first, so a callback can be used once. */
  async completeOAuthSignIn(search: string): Promise<string> {
    const pending = this.takePendingOAuth();
    const params = new URLSearchParams(String(search || "").replace(/^\?/, ""));
    const state = params.get("state");
    if (!pending || !state || state !== pending.state) throw new OAuthError("state", "State mismatch.");
    const error = params.get("error");
    if (error === "access_denied") throw new OAuthError("access_denied", "Access denied.");
    const code = params.get("code");
    if (error || !code) throw new OAuthError("failed", params.get("error_description") || error || "No code returned.");

    const data = await this.call("/auth/v1/oauth/token", {
      method: "POST",
      form: {
        grant_type: "authorization_code",
        code,
        client_id: this.oauthClientId,
        redirect_uri: callbackRedirectUri(this.origin),
        code_verifier: pending.verifier,
      },
    });
    const user: SupabaseUser = data.user ?? (await this.call("/auth/v1/user", { token: data.access_token }));
    this.storeTokens(data, { via: "oauth", user });
    return pending.returnTo;
  }

  private takePendingOAuth(): { verifier: string; state: string; returnTo: string } | null {
    const raw = this.oauthStorage?.getItem(OAUTH_STORAGE_KEY) ?? null;
    this.oauthStorage?.removeItem(OAUTH_STORAGE_KEY);
    if (!raw) return null;
    try {
      const saved = JSON.parse(raw);
      if (typeof saved?.verifier === "string" && typeof saved?.state === "string") {
        return { verifier: saved.verifier, state: saved.state, returnTo: safeReturnTo(saved.returnTo) };
      }
    } catch {
      /* unreadable: treated as no sign-in in progress */
    }
    return null;
  }

  async signOut() {
    const token = this.session?.access_token;
    this.writeSession(null);
    if (token) await this.call("/auth/v1/logout", { method: "POST", token }).catch(() => {});
  }

  async resetPasswordForEmail(email: string, redirectTo?: string) {
    // GoTrue reads redirect_to from the query string only (a body field is ignored and the Site URL is used).
    const query = redirectTo ? "?redirect_to=" + encodeURIComponent(redirectTo) : "";
    await this.call("/auth/v1/recover" + query, { method: "POST", body: { email } });
  }

  private async refresh() {
    const session = this.session;
    const refreshToken = session?.refresh_token;
    if (!session || !refreshToken) throw new ApiError(t("error.sessionExpired"), 401);
    const viaOAuth = session.via === "oauth";
    try {
      const data = viaOAuth
        ? await this.call("/auth/v1/oauth/token", {
            method: "POST",
            form: { grant_type: "refresh_token", refresh_token: refreshToken, client_id: this.oauthClientId },
          })
        : await this.call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: refreshToken } });
      this.storeTokens(data, { via: viaOAuth ? "oauth" : undefined, user: session.user });
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) this.writeSession(null);
      throw e;
    }
  }

  async accessToken(): Promise<string> {
    if (!this.session) throw new ApiError(t("error.notSignedIn"), 401);
    if (this.session.expires_at - EXPIRY_SKEW_SECONDS <= this.now() / 1000) await this.refresh();
    return this.session!.access_token;
  }

  /* Drops the local session without calling the server (used once the account no longer exists). */
  forgetSession() {
    this.writeSession(null);
  }

  /* Ends every other session of the signed-in user; this browser stays signed in. */
  async signOutOthers() {
    await this.call("/auth/v1/logout?scope=others", { method: "POST", token: await this.accessToken() });
  }

  /* Session handed over in the URL hash after an email link. Returns the link type ("recovery" for a password
     reset link, "session" for any other) or false when the hash holds no session. */
  async consumeHashSession(hash: string): Promise<false | "recovery" | "session"> {
    const params = new URLSearchParams(String(hash || "").replace(/^#/, ""));
    const token = params.get("access_token");
    const refreshToken = params.get("refresh_token");
    if (!token || !refreshToken) return false;
    const user = await this.call("/auth/v1/user", { token });
    this.storeTokens({
      access_token: token,
      refresh_token: refreshToken,
      expires_in: Number(params.get("expires_in")) || 3600,
      user,
    });
    return params.get("type") === "recovery" ? "recovery" : "session";
  }

  /* Updates the signed-in user (email, password, user_metadata). An email change only applies once the
     confirmation link is opened; until then the returned user carries `new_email`. */
  async updateUser(attributes: Record<string, unknown>, redirectTo?: string): Promise<SupabaseUser> {
    const token = await this.accessToken();
    const query = redirectTo ? "?redirect_to=" + encodeURIComponent(redirectTo) : "";
    const user = await this.call("/auth/v1/user" + query, { method: "PUT", token, body: attributes });
    this.writeSession({ ...this.session!, user });
    return user;
  }

  /* Emails a one-time code (nonce) that confirms a sensitive change such as an email update. */
  async reauthenticate() {
    await this.call("/auth/v1/reauthenticate", { token: await this.accessToken() });
  }

  /* PostgREST call authenticated as the signed-in user, in this client's schema unless `schema` is given
     (`profiles` and the platform RPCs live in "public"); refreshes the token once on a 401. */
  rest<T = any>(path: string, { schema = this.schema, ...options }: Omit<CallOptions, "token"> & { schema?: string | null } = {}): Promise<T> {
    const method = options.method ?? "GET";
    return this.authorized(`/rest/v1${path}`, { ...options, headers: { ...profileHeaders(method, schema), ...options.headers } });
  }

  /* PostgREST function call with the publishable key only (no user session). Used for the public shared library. */
  publicRpc<T = any>(fn: string, args: Record<string, unknown>, schema: string | null = this.schema): Promise<T> {
    return this.call(`/rest/v1/rpc/${fn}`, { method: "POST", body: args, headers: profileHeaders("POST", schema) });
  }

  /* Private objects of the signed-in user: upload (replaces an existing file), short-lived link, removal. */
  async uploadObject(bucket: string, objectPath: string, blob: Blob) {
    await this.authorized(`/storage/v1/object/${bucket}/${objectPath}`, { method: "POST", body: blob, headers: { "x-upsert": "true" } });
  }

  async signedUrl(bucket: string, objectPath: string, expiresIn: number): Promise<string> {
    const { signedURL } = await this.authorized(`/storage/v1/object/sign/${bucket}/${objectPath}`, { method: "POST", body: { expiresIn } });
    return `${this.url}/storage/v1${signedURL}`;
  }

  async removeObject(bucket: string, objectPath: string) {
    await this.authorized(`/storage/v1/object/${bucket}`, { method: "DELETE", body: { prefixes: [objectPath] } });
  }

  private async authorized(path: string, options: Omit<CallOptions, "token">) {
    try {
      return await this.call(path, { ...options, token: await this.accessToken() });
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401 || !this.session) throw e;
      await this.refresh();
      return this.call(path, { ...options, token: this.session!.access_token });
    }
  }
}

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(url && key);

/* Shared instance. Without configuration it points nowhere and every call fails with a network error. */
export const supabase = new SupabaseClient({ url: url || "http://localhost:0", key: key || "", oauthClientId: OAUTH_CLIENT_ID });
