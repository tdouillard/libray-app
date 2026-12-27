import { useRef, useState, type ChangeEvent } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { libraryApi } from "../../services/libraryApi";
import {
  MAX_IMPORT_BYTES,
  prepareBooks,
  readFileText,
  readImport,
  splitDuplicates,
  writeImportedBooks,
  type ImportResult,
  type SplitImport,
} from "../../services/libraryImport";
import type { Book } from "../../types";
import { ImportPreview, booksToAdd } from "./ImportPreview";
import { buttonClass, errorText, primaryClass } from "./shared";

type Preview = { step: "preview"; result: ImportResult; split: SplitImport; includeKnown: boolean };

/* Steps of an import. Nothing is written before the "preview" step is confirmed. */
type State =
  | { step: "idle" }
  | { step: "reading" }
  | Preview
  | { step: "writing"; books: Book[]; done: number }
  | { step: "failed"; books: Book[]; done: number; message: string }
  | { step: "finished"; books: Book[]; done: number }
  | { step: "error"; message: string };

/* Chooses a file, shows what it holds, then adds the books in groups. */
export function ImportPanel() {
  const { t } = useI18n();
  const [state, setState] = useState<State>({ step: "idle" });
  const input = useRef<HTMLInputElement>(null);
  const busy = state.step === "reading" || state.step === "writing";

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Cleared, so that choosing the same file again is a change too.
    event.target.value = "";
    if (!file) return;
    setState({ step: "reading" });
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error(t("data.import.error.tooLarge"));
      const result = readImport(await readText(file), file.name);
      const split = splitDuplicates(result.books, await libraryApi.getBooks());
      setState({ step: "preview", result, split, includeKnown: false });
    } catch (error) {
      setState({ step: "error", message: errorText(error) });
    }
  }

  /* A file the browser could not read is told apart from a file that is refused for its content. */
  async function readText(file: File): Promise<string> {
    try {
      return await readFileText(file);
    } catch (error) {
      throw new Error(t("data.import.error.read", { message: errorText(error) }));
    }
  }

  /* Writes the books from the index `from` on. A failed group stops the import; the others are not written. */
  async function writeFrom(books: Book[], from: number) {
    setState({ step: "writing", books, done: from });
    const outcome = await writeImportedBooks(books, from, (done) => setState({ step: "writing", books, done }));
    if (outcome.failure) {
      setState({ step: "failed", books, done: outcome.written, message: errorText(outcome.failure.error) });
    } else {
      setState({ step: "finished", books, done: outcome.written });
    }
  }

  function confirm(preview: Preview) {
    void writeFrom(prepareBooks(booksToAdd(preview.split, preview.includeKnown)), 0);
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-500">{t("data.import.hint")}</p>
      <label className={`${buttonClass} inline-flex cursor-pointer focus-within:bg-slate-100 ${busy ? "pointer-events-none" : ""}`}>
        <input
          ref={input}
          type="file"
          accept=".csv,.json,text/csv,application/json"
          disabled={busy}
          onChange={(event) => void onFile(event)}
          className="sr-only"
        />
        {t("data.import.choose")}
      </label>

      {state.step === "reading" && <p role="status" className="text-sm text-slate-600">{t("data.import.reading")}</p>}

      {state.step === "preview" && (
        <ImportPreview
          result={state.result}
          split={state.split}
          includeKnown={state.includeKnown}
          onIncludeKnown={(includeKnown) => setState({ ...state, includeKnown })}
          onConfirm={() => confirm(state)}
          onCancel={() => setState({ step: "idle" })}
        />
      )}

      {state.step === "writing" && (
        <p role="status" className="text-sm text-slate-600">
          {t("data.import.progress", { done: state.done, total: state.books.length })}
        </p>
      )}

      {state.step === "failed" && (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-red-600">
            {t("data.import.stopped", { added: state.done, total: state.books.length })} {t("data.import.failed", { message: state.message })}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void writeFrom(state.books, state.done)} className={primaryClass}>
              {state.books.length - state.done === 1
                ? t("data.import.continueOne")
                : t("data.import.continueMany", { n: state.books.length - state.done })}
            </button>
            <button type="button" onClick={() => setState({ step: "finished", books: state.books, done: state.done })} className={buttonClass}>
              {t("data.import.stop")}
            </button>
          </div>
        </div>
      )}

      {state.step === "finished" && (
        <p role="status" className="text-sm text-emerald-700">
          {state.done < state.books.length
            ? t("data.import.stopped", { added: state.done, total: state.books.length })
            : state.done === 1
              ? t("data.import.doneOne")
              : t("data.import.doneMany", { n: state.done })}
        </p>
      )}

      {state.step === "error" && (
        <p role="alert" className="text-sm text-red-600">
          {state.message}
        </p>
      )}
    </div>
  );
}
