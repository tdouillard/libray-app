/* App access from the Supabase access token. The platform token hook writes `app_access` into the claims:
   {"library":"member"} or {"library":"admin"}, one key per app the user may use. No key = no access.
   Reading the payload here is not a security check: RLS in the database enforces access. This only decides what to show. */

import { base64urlDecode } from "./base64url";

export const APP_ID = "library";

export type AppAccess = Record<string, string>;

/* Payload (second segment) of a JWT, or null when the token is missing or malformed. Base64url, no library. */
export function decodeJwtPayload(token: string | null | undefined): Record<string, unknown> | null {
  const part = String(token ?? "").split(".")[1];
  if (!part) return null;
  try {
    return JSON.parse(new TextDecoder().decode(base64urlDecode(part)));
  } catch {
    return null;
  }
}

/* The `app_access` claim as an object ({} when absent or not an object). */
export function appAccessOf(token: string | null | undefined): AppAccess {
  const access = decodeJwtPayload(token)?.app_access;
  return access && typeof access === "object" && !Array.isArray(access) ? (access as AppAccess) : {};
}

export const hasApp = (access: AppAccess, app = APP_ID): boolean => Object.prototype.hasOwnProperty.call(access, app);
export const isAppAdmin = (access: AppAccess, app = APP_ID): boolean => access[app] === "admin";
