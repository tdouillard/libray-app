import { Link } from "react-router-dom";
import { useI18n } from "../../i18n/I18nContext";
import type { SeriesGap } from "../../services/libraryStats";

/* Long gap lists are cut: the card stays readable, the series page has the full list. */
const MAX_NUMBERS_SHOWN = 12;

/* Series whose owned volumes have holes, each linking to its series collection. */
export function SeriesGaps({ gaps }: { gaps: SeriesGap[] }) {
  const { t } = useI18n();
  return (
    <ol className="space-y-1">
      {gaps.map((gap) => {
        const shown = gap.missing.slice(0, MAX_NUMBERS_SHOWN).join(", ");
        const numbers = gap.missing.length > MAX_NUMBERS_SHOWN ? `${shown}, …` : shown;
        return (
          <li key={gap.key}>
            <Link
              to={`/collections/${encodeURIComponent(`series:${gap.key}`)}`}
              className="block rounded-lg px-2 py-1.5 -mx-2 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <span className="block truncate text-sm font-medium text-slate-800">{gap.name}</span>
              <span className="block text-xs tabular-nums text-slate-500">{t("stats.gaps.missing", { numbers })}</span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
