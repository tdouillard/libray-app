import { useRef, useState } from "react";
import { useI18n } from "../i18n/I18nContext";
import { lookupBookByIsbn, type LookupResult } from "../services/bookLookup";
import type { BookKind } from "../types";

interface IsbnLookupOptions {
  kind: BookKind;
  /** Runs as soon as a lookup starts: the ISBN goes into the form before the answer comes. */
  onStart: (isbn: string) => void;
  /** The catalogue has a book for it. Not called for a lookup that was superseded. */
  onFound: (metadata: LookupResult) => void;
}

/**
 * Looks a book up by a valid ISBN. Each lookup takes a number: an answer that is no longer the latest
 * is dropped, so a slow lookup for an old ISBN cannot overwrite the newer one.
 */
export function useIsbnLookup({ kind, onStart, onFound }: IsbnLookupOptions) {
  const { t } = useI18n();
  const [looking, setLooking] = useState(false);
  const [message, setMessage] = useState("");
  const latest = useRef(0);
  // The callbacks come from the latest render; the lookup can outlive the render that started it.
  const callbacks = useRef({ onStart, onFound });
  callbacks.current = { onStart, onFound };

  const lookup = async (isbn: string) => {
    const number = ++latest.current;
    const isLatest = () => number === latest.current;

    callbacks.current.onStart(isbn);
    setMessage(t("addBook.lookupInProgress"));
    setLooking(true);
    try {
      const metadata = await lookupBookByIsbn(isbn, { kind });
      if (!isLatest()) return;
      if (!metadata) {
        setMessage(t("addBook.lookupNotFound"));
        return;
      }
      callbacks.current.onFound(metadata);
      const sources = metadata.sources?.join(", ");
      setMessage(sources ? t("addBook.lookupImported", { sources }) : t("addBook.lookupImportedPlain"));
    } catch (error) {
      console.error(error);
      if (isLatest()) setMessage(t("addBook.lookupFailed"));
    } finally {
      if (isLatest()) setLooking(false);
    }
  };

  /** Forgets the lookup in progress: its answer would land in the form of the next book. */
  const reset = () => {
    latest.current += 1;
    setLooking(false);
    setMessage("");
  };

  return { looking, message, lookup, reset };
}
