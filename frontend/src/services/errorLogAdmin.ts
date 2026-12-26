import type { ErrorSource } from "./errorLogs";
import { rest } from "./hub";

/** The error log as the administrators read it (the database refuses everyone else). It is written by errorLogs.ts. */
export interface ErrorLog {
  id: string;
  user_id: string;
  source: ErrorSource;
  name: string;
  message: string;
  stack: string;
  page: string;
  context: Record<string, unknown> & { steps?: { step: string; at: number }[] };
  app_version: string;
  user_agent: string;
  occurred_at: string;
  created_at: string;
}

export const ERROR_SOURCES: ErrorSource[] = ["shelf-photo", "shelf-models", "shelf-ai", "camera", "barcode-photo", "save-books", "window", "promise"];
export const ERRORS_PER_PAGE = 50;

/** One page of errors, newest first, older than `before` (the last one shown). */
export async function fetchErrorLogs(source: ErrorSource | "all", before?: ErrorLog): Promise<ErrorLog[]> {
  const only = source === "all" ? "" : `&source=eq.${source}`;
  // The id settles the errors received at the same moment, so that none is skipped between two pages.
  const at = before && encodeURIComponent(`"${before.created_at}"`);
  const older = before ? `&or=(created_at.lt.${at},and(created_at.eq.${at},id.lt.${before.id}))` : "";
  return (await rest<ErrorLog[]>(`/error_logs?select=*&order=created_at.desc,id.desc&limit=${ERRORS_PER_PAGE}${only}${older}`)) ?? [];
}

export async function deleteErrorLogs(id: string | "all"): Promise<void> {
  await rest(`/error_logs?${id === "all" ? "id=not.is.null" : `id=eq.${id}`}`, { method: "DELETE" });
}
