import type { MessageKey } from "../../i18n";
import { SourceSavedWithoutKeyError } from "../../services/sources/admin";

/* The codes the database puts in its error messages, and what they say to the administrator. */
const ERROR_CODES = ["no_access", "source_off", "source_limit", "bad_query", "bad_address", "bad_source", "key_needed", "bad_secret", "unknown_source"] as const;

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** The text shown for a failed change: the known codes translated, any other message as it is. */
export function describeError(error: unknown, t: Translate): string {
  if (error instanceof SourceSavedWithoutKeyError) return t("sources.keyNotSaved");
  const message = error instanceof Error ? error.message : String(error);
  const code = ERROR_CODES.find((known) => message.includes(known));
  return code ? t(`sources.error.${code}`) : t("sources.failed", { message });
}
