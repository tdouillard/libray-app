/* Sign-in and data of the app through the Hub (the Hub kit, `hub/kit`).

   - `hub`: the kit's SupabaseClient: the session (PKCE sign-in, refresh, sign-out) and PostgREST calls as the user.
   - `auth`: the kit's sign-in state: signIn, signOut (through the Hub's sign-out page), hasAccess and role from the token.
   - The account calls below (profile, photo, email, password, other sessions, deleting the account) are the app's own
     and stay as they were; the kit has no helper for them, so they use the same Supabase Auth and Storage endpoints with
     the session's token. */
import {
  ApiError,
  DEFAULT_HUB_URL,
  SupabaseClient,
  createAuth,
  decodeJwtPayload,
  profileHeaders,
  type AuthOptions,
  type HubSession,
  type HubUser,
  type KitStorage,
  type RestInit,
} from "hub/kit";
import { t, type MessageKey } from "../i18n";

export { ApiError };
export type SupabaseUser = HubUser;

/* Schema of this app's tables in the shared Supabase project. */
export const APP_SCHEMA = "library";
/* The app id in the Hub registry: the key of the app in the token's `app_access` claim. */
export const APP_ID = "library";
/* Where the session is kept. Same key as before the Hub kit, so a session stored earlier is still found. */
export const SESSION_STORAGE_KEY = "libray.session";
/* sessionStorage key of a sign-in in progress; auth/callback.html reads it. */
export const OAUTH_STORAGE_KEY = "library.oauth";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_KEY as string | undefined;
export const isSupabaseConfigured = Boolean(url && key);
/* Public client id of this app's OAuth client on the Hub. Empty = sign-in through the Hub is off. */
export const OAUTH_CLIENT_ID = ((import.meta.env.VITE_OAUTH_CLIENT_ID as string | undefined) ?? "").trim();
export const HUB_URL = (import.meta.env.VITE_HUB_URL as string | undefined) || DEFAULT_HUB_URL;

const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

/* The browser's localStorage, telling listeners each time the session is stored or dropped (the kit writes it on
   sign-in, on every token refresh and on sign-out). */
const sessionStore: KitStorage = {
  getItem: (k) => globalThis.localStorage.getItem(k),
  setItem: (k, v) => {
    globalThis.localStorage.setItem(k, v);
    changed();
  },
  removeItem: (k) => {
    globalThis.localStorage.removeItem(k);
    changed();
  },
};

/* True when the token's issuer is this project's Auth server (iss = "<project url>/auth/v1"). A token that can't be
   read is kept: the server stays the judge. */
export function issuedBy(accessToken: string | undefined, projectUrl: string): boolean {
  if (!accessToken) return false;
  const iss = decodeJwtPayload(accessToken)?.iss;
  if (typeof iss !== "string") return true;
  return iss.replace(/\/+$/, "").startsWith(projectUrl.replace(/\/+$/, ""));
}

/* A session saved for another Supabase project can never work here: drop it so the user signs in again. */
export function dropForeignSession(projectUrl: string, store: KitStorage): void {
  let session: HubSession | null;
  try {
    session = JSON.parse(store.getItem(SESSION_STORAGE_KEY) ?? "null") || null;
  } catch {
    return;
  }
  if (session && !issuedBy(session.access_token, projectUrl)) store.removeItem(SESSION_STORAGE_KEY);
}

if (isSupabaseConfigured) dropForeignSession(url!, sessionStore);

export const hub = new SupabaseClient({
  url: url || "http://localhost:0",
  key: key || "",
  schema: APP_SCHEMA,
  oauthClientId: OAUTH_CLIENT_ID,
  storageKey: SESSION_STORAGE_KEY,
  storage: sessionStore,
});

/* This app's sign-in state over `client`. `signIn()` leaves for the Hub and comes back to the page the user was on;
   `signOut()` ends the session here and then goes to the Hub's sign-out page (never to the Hub's home). */
export function appAuth(client: SupabaseClient, location?: AuthOptions["location"]) {
  return createAuth(client, {
    hubUrl: HUB_URL,
    appId: APP_ID,
    base: import.meta.env.BASE_URL,
    oauthStorageKey: OAUTH_STORAGE_KEY,
    location,
  });
}

export const auth = appAuth(hub);

/* Calls `listener` after every change of the stored session: sign-in, token refresh, sign-out. */
export function onSessionChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/* PostgREST call as the signed-in user, in this app's schema unless `schema` is given (`profiles` and the platform RPCs
   live in "public"). */
export function rest<T = any>(path: string, init: RestInit = {}): Promise<T> {
  return hub.rest(path, init) as Promise<T>;
}

/* Stores a session (the kit's own state and the stored copy). */
function writeSession(session: HubSession | null) {
  hub.session = session;
  if (session) sessionStore.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  else sessionStore.removeItem(SESSION_STORAGE_KEY);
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

interface CallInit {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  /* Bearer token to use instead of the session's (email links, sign-in responses). */
  token?: string;
  /* Sends the publishable key as the bearer, with no user (a password reset email, the public shared library). */
  anonymous?: boolean;
}

/* A call to the Supabase Auth, Storage or PostgREST API. The session's token is refreshed first when it is close to expiry. */
async function call(path: string, { method = "GET", body, headers = {}, token, anonymous = false }: CallInit = {}): Promise<any> {
  const bearer = anonymous ? hub.key : (token ?? (await hub.accessToken()));
  const blob = body instanceof Blob ? body : null;
  let res: Response;
  try {
    res = await globalThis.fetch(hub.url + path, {
      method,
      headers: {
        apikey: hub.key,
        Authorization: "Bearer " + bearer,
        "Content-Type": blob ? blob.type : "application/json",
        ...headers,
      },
      body: body === undefined ? undefined : blob ?? JSON.stringify(body),
    });
  } catch {
    throw new ApiError(t("error.network"), 0, "network");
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
  if (!res.ok) throw new ApiError(messageOf(data, res.status), res.status, data?.error_code ?? data?.code ?? "");
  return data;
}

const withRedirect = (path: string, redirectTo?: string) =>
  redirectTo ? `${path}?redirect_to=${encodeURIComponent(redirectTo)}` : path;

/* Updates the signed-in user (name, language, email, password). An email change only applies once the confirmation link
   is opened; until then the returned user carries `new_email`. */
export async function updateUser(attributes: Record<string, unknown>, redirectTo?: string): Promise<HubUser> {
  const user: HubUser = await call(withRedirect("/auth/v1/user", redirectTo), { method: "PUT", body: attributes });
  if (hub.session) writeSession({ ...hub.session, user });
  return user;
}

/* Emails a one-time code (nonce) that confirms a sensitive change such as an email update. */
export async function reauthenticate(): Promise<void> {
  await call("/auth/v1/reauthenticate");
}

/* Emails a link that leads to the "new password" screen of the app. */
export async function resetPasswordForEmail(email: string, redirectTo?: string): Promise<void> {
  // GoTrue reads redirect_to from the query string only.
  await call(withRedirect("/auth/v1/recover", redirectTo), { method: "POST", body: { email }, anonymous: true });
}

/* Ends every other session of the signed-in user; this browser stays signed in. */
export async function signOutOthers(): Promise<void> {
  await call("/auth/v1/logout?scope=others", { method: "POST" });
}

/* Session handed over in the URL hash after an email link. Returns the link type ("recovery" for a password reset link,
   "session" for any other) or false when the hash holds no session. */
export async function consumeHashSession(hash: string): Promise<false | "recovery" | "session"> {
  const params = new URLSearchParams(String(hash || "").replace(/^#/, ""));
  const token = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  if (!token || !refreshToken) return false;
  const user: HubUser = await call("/auth/v1/user", { token });
  writeSession({
    access_token: token,
    refresh_token: refreshToken,
    expires_at: Math.floor(Date.now() / 1000) + (Number(params.get("expires_in")) || 3600),
    user,
  });
  return params.get("type") === "recovery" ? "recovery" : "session";
}

/* Private objects of the signed-in user (the photo). */
export async function uploadObject(bucket: string, objectPath: string, blob: Blob): Promise<void> {
  await call(`/storage/v1/object/${bucket}/${objectPath}`, { method: "POST", body: blob, headers: { "x-upsert": "true" } });
}

export async function signedUrl(bucket: string, objectPath: string, expiresIn: number): Promise<string> {
  const { signedURL } = await call(`/storage/v1/object/sign/${bucket}/${objectPath}`, { method: "POST", body: { expiresIn } });
  return `${hub.url}/storage/v1${signedURL}`;
}

export async function removeObject(bucket: string, objectPath: string): Promise<void> {
  await call(`/storage/v1/object/${bucket}`, { method: "DELETE", body: { prefixes: [objectPath] } });
}

/* PostgREST function call with the publishable key only (no user session). Used for the public shared library. */
export function publicRpc<T = any>(fn: string, args: Record<string, unknown>, schema: string | null = APP_SCHEMA): Promise<T> {
  return call(`/rest/v1/rpc/${fn}`, { method: "POST", body: args, headers: profileHeaders("POST", schema), anonymous: true });
}

/* Drops the session without calling the server (used once the account no longer exists). */
export function forgetSession(): void {
  hub.forgetSession();
}
