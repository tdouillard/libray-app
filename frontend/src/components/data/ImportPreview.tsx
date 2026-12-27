import { useI18n } from "../../i18n/I18nContext";
import type { MessageKey } from "../../i18n";
import type { ImportResult, ImportedBook, SplitImport } from "../../services/libraryImport";
import { buttonClass, primaryClass } from "./shared";

const SHOWN_PROBLEMS = 5;
const SHOWN_TITLES = 5;

const SOURCE_KEYS = {
  json: "data.import.source.json",
  "libray-csv": "data.import.source.librayCsv",
  goodreads: "data.import.source.goodreads",
  csv: "data.import.source.csv",
} as const satisfies Record<ImportResult["source"], MessageKey>;

/* The books that will be added: the new ones, and those already in the library when the user asks for them. */
export const booksToAdd = (split: SplitImport, includeKnown: boolean): ImportedBook[] =>
  includeKnown ? [...split.fresh, ...split.known] : split.fresh;

interface Props {
  result: ImportResult;
  split: SplitImport;
  includeKnown: boolean;
  onIncludeKnown: (value: boolean) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

/* What an import file holds, before anything is written. */
export function ImportPreview({ result, split, includeKnown, onIncludeKnown, onConfirm, onCancel }: Props) {
  const { t } = useI18n();
  const toAdd = booksToAdd(split, includeKnown);
  const shownProblems = result.problems.slice(0, SHOWN_PROBLEMS);
  const moreProblems = result.problems.length - shownProblems.length;
  // Plural forms: one key for 1, one for the rest.
  const count = (n: number, one: MessageKey, many: MessageKey) => t(n === 1 ? one : many, { n });

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-600">{t("data.import.read", { source: t(SOURCE_KEYS[result.source]) })}</p>
      <ul className="space-y-1 text-sm text-slate-900">
        <li>{count(split.fresh.length, "data.import.newOne", "data.import.newMany")}</li>
        {split.known.length > 0 && <li className="text-slate-600">{count(split.known.length, "data.import.knownOne", "data.import.knownMany")}</li>}
        {split.repeated.length > 0 && <li className="text-slate-600">{count(split.repeated.length, "data.import.repeatedOne", "data.import.repeatedMany")}</li>}
      </ul>
      {split.known.length > 0 && (
        <label className="flex items-center gap-2 text-sm text-slate-900">
          <input type="checkbox" checked={includeKnown} onChange={(e) => onIncludeKnown(e.target.checked)} className="h-5 w-5" />
          {t("data.import.includeKnown")}
        </label>
      )}
      {result.problems.length > 0 && (
        <div className="space-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">{t("data.import.problems", { n: result.problems.length })}</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {shownProblems.map((problem, index) => (
              <li key={index}>{t("data.import.problemLine", { line: problem.line, reason: problem.reason })}</li>
            ))}
          </ul>
          {moreProblems > 0 && <p>{t("data.import.moreProblems", { n: moreProblems })}</p>}
        </div>
      )}
      {toAdd.length > 0 && (
        <div className="space-y-1">
          <p className="text-sm font-medium text-slate-900">{t("data.import.firstTitles")}</p>
          <ul className="list-disc space-y-0.5 pl-5 text-sm text-slate-700">
            {toAdd.slice(0, SHOWN_TITLES).map((book, index) => (
              <li key={index}>
                {/* The truncation is on the text, not the item: overflow on the item would hide its bullet. */}
                <span className="block truncate">{book.title}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-slate-500">{t("data.import.noCollections")}</p>
      {toAdd.length === 0 && <p className="text-sm text-slate-600">{t("data.import.nothingNew")}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onConfirm} disabled={toAdd.length === 0} className={primaryClass}>
          {count(toAdd.length, "data.import.addOne", "data.import.addMany")}
        </button>
        <button type="button" onClick={onCancel} className={buttonClass}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}
