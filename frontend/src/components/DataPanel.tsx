import { useI18n } from "../i18n/I18nContext";
import { ExportPanel } from "./data/ExportPanel";
import { ImportPanel } from "./data/ImportPanel";

/* Import and export of the library, shown in the settings page. It is drawn in a React root of its own: only the
   I18nProvider is around it (no router, no toasts), so errors are shown in the panel itself. */
export function DataPanel() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <section aria-labelledby="data-export-heading" className="space-y-3">
        <h3 id="data-export-heading" className="text-sm font-semibold text-slate-900">
          {t("data.export.title")}
        </h3>
        <ExportPanel />
      </section>
      <section aria-labelledby="data-import-heading" className="space-y-3">
        <h3 id="data-import-heading" className="text-sm font-semibold text-slate-900">
          {t("data.import.title")}
        </h3>
        <ImportPanel />
      </section>
    </div>
  );
}
