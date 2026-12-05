/* Sign-in through the hub (OAuth 2.1 authorization code + PKCE, Supabase Auth as the OAuth server).
   Pure helpers only: the client methods that store the session live in supabase.ts.
   Feature flag: with no VITE_OAUTH_CLIENT_ID at build time the app keeps the password form only. */

import { base64url } from "./base64url";

export const OAUTH_CLIENT_ID = ((import.meta.env.VITE_OAUTH_CLIENT_ID as string | undefined) ?? "").trim();
export const isOAuthConfigured = OAUTH_CLIENT_ID !== "";

export const HUB_URL = (import.meta.env.VITE_HUB_URL as string | undefined) || "https://hub.tdouillard.fr/";

/* sessionStorage key for the verifier, state and return path of the sign-in in progress. */
export const OAUTH_STORAGE_KEY = "library.oauth";
export const CALLBACK_PATH = "/auth/callback";

export class OAuthError extends Error {
  code: "state" | "access_denied" | "failed";
  constructor(code: "state" | "access_denied" | "failed", message: string = code) {
    super(message);
    this.name = "OAuthError";
    this.code = code;
  }
}

export function randomBase64url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

/* 64 random bytes give an 86-character verifier (RFC 7636 allows 43 to 128). */
export const createVerifier = (): string => randomBase64url(64);

/* S256 code challenge: base64url(SHA-256(ascii verifier)). */
export async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export const callbackRedirectUri = (origin: string): string => origin + CALLBACK_PATH;

export function authorizeUrl(options: { supabaseUrl: string; clientId: string; redirectUri: string; state: string; challenge: string }): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    state: options.state,
    code_challenge: options.challenge,
    code_challenge_method: "S256",
  });
  return `${options.supabaseUrl.replace(/\/+$/, "")}/auth/v1/oauth/authorize?${params.toString()}`;
}

/* The path to open after sign-in. Only in-app absolute paths: anything else (another origin, protocol-relative,
   the callback itself) falls back to "/", so a crafted link cannot send the user elsewhere. */
export function safeReturnTo(path: unknown): string {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return "/";
  if (path === CALLBACK_PATH || path.startsWith(CALLBACK_PATH + "?") || path.startsWith(CALLBACK_PATH + "/")) return "/";
  return path;
}

/* In-app path (relative to the Vite base) of a location, for returning to after sign-in. */
export function currentReturnTo(loc: Pick<Location, "pathname" | "search"> = location, base: string = import.meta.env.BASE_URL): string {
  const root = base.replace(/\/+$/, "");
  const path = root && loc.pathname.startsWith(root) ? loc.pathname.slice(root.length) : loc.pathname;
  return safeReturnTo(path + loc.search);
}

export function isOAuthCallbackPath(pathname: string = location.pathname, base: string = import.meta.env.BASE_URL): boolean {
  const root = base.replace(/\/+$/, "");
  return pathname.replace(/\/+$/, "") === root + CALLBACK_PATH;
}
