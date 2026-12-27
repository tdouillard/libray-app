import { useState } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { libraryApi } from "../../services/libraryApi";
import { CSV_MIME, JSON_MIME, backupToJson, booksToCsv, downloadText, exportFileName } from "../../services/libraryExport";
import { buttonClass, errorText } from "./shared";

type Format = "csv" | "json";

/* The two downloads of the library. Both are made in the browser from the books and collections of the signed-in user. */
export function ExportPanel() {
  const { t } = useI18n();
  const [busy, setBusy] = useState<Format | null>(null);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");

  async function exportAs(format: Format) {
    setBusy(format);
    setDone("");
    setError("");
    try {
      const [books, collections] = await Promise.all([libraryApi.getBooks(), libraryApi.getCollections()]);
      const now = new Date();
      if (format === "csv") downloadText(exportFileName("csv", now), booksToCsv(books, collections), CSV_MIME);
      else downloadText(exportFileName("json", now), backupToJson(books, collections, now), JSON_MIME);
      setDone(books.length === 1 ? t("data.export.doneOne") : t("data.export.doneMany", { n: books.length }));
    } catch (e) {
      setError(t("data.export.failed", { message: errorText(e) }));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <button type="button" onClick={() => void exportAs("csv")} disabled={busy !== null} className={buttonClass}>
            {t("data.export.csv")}
          </button>
          <p className="text-xs text-slate-500">{t("data.export.csvHint")}</p>
        </div>
        <div className="space-y-2">
          <button type="button" onClick={() => void exportAs("json")} disabled={busy !== null} className={buttonClass}>
            {t("data.export.json")}
          </button>
          <p className="text-xs text-slate-500">{t("data.export.jsonHint")}</p>
        </div>
      </div>
      <p role="status" className="text-sm text-slate-600">
        {busy ? t("data.export.busy") : done}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
