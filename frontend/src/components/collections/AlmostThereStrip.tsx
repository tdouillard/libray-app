import { Link } from "react-router-dom";
import { useI18n } from "../../i18n/I18nContext";
import type { AlmostCollection } from "../../collections/types";
import { GROUPING_LABEL } from "./indexHelpers";

export interface AlmostThereStripProps {
  items: AlmostCollection[];
}

/** Groups one book short of their threshold. The action goes to the books page. */
export function AlmostThereStrip({ items }: AlmostThereStripProps) {
  const { t } = useI18n();
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="collections-almost-title" className="space-y-3">
      <h3 id="collections-almost-title" className="text-sm font-semibold uppercase tracking-[0.16em] text-slate-500">
        {t("collections.index.almostTitle")}
      </h3>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items.slice(0, 6).map((item) => (
          <li
            key={item.id}
            className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-slate-300 bg-white/70 p-4"
          >
            <div className="min-w-0">
              <p className="truncate font-semibold text-slate-900">{item.name}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {t(GROUPING_LABEL[item.grouping])} · {t("collections.index.almostLine")}
              </p>
            </div>
            <Link
              to="/"
              className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
            >
              {t("collections.index.almostAction")}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
