import { supabase } from "./supabase";
import type { BookStatus, BookKind } from "../types";

/* One book as the public viewer receives it. Nothing else of the owner's data is ever sent. */
export interface SharedBook {
  title: string;
  author: string;
  isbn: string;
  kind: BookKind;
  volume: string;
  status: BookStatus;
}

export interface SharedLibrary {
  /** Username of the owner, or "" when none is set (the viewer then sees "Shared library"). */
  owner: string;
  books: SharedBook[];
}

/* Owner side: the signed-in user's link, or null when sharing is off. Row Level Security limits this to their row. */
export async function getMyShare(): Promise<string | null> {
  const rows = await supabase.rest<{ token: string }[]>("/library_shares?select=token");
  return rows[0]?.token ?? null;
}

/* Turns sharing on (keeps the current link when it already exists). */
export function enableShare(): Promise<string> {
  return supabase.rest<string>("/rpc/set_library_share", { method: "POST", body: { regenerate: false } });
}

/* Replaces the link: the previous one stops working immediately. */
export function regenerateShare(): Promise<string> {
  return supabase.rest<string>("/rpc/set_library_share", { method: "POST", body: { regenerate: true } });
}

/* Turns sharing off by deleting the owner's row (the filter matches only that row for the signed-in user). */
export async function disableShare(): Promise<void> {
  await supabase.rest("/library_shares?user_id=not.is.null", { method: "DELETE" });
}

/* Full URL of the viewer page for a token. */
export function shareUrl(token: string): string {
  return `${location.origin}${import.meta.env.BASE_URL}?share=${encodeURIComponent(token)}`;
}

/* Visitor side: no session, publishable key only. Resolves to null for an unknown or disabled token. */
export async function fetchSharedLibrary(token: string): Promise<SharedLibrary | null> {
  const result = await supabase.publicRpc<SharedLibrary | null>("shared_library", { share_token: token });
  return result ?? null;
}
