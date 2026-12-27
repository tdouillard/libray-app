import { useI18n } from "../../i18n/I18nContext";
import { formatNumber } from "./format";

/* Books missing data the library could use. Plain counts: fixing them happens book by book. */
export function ImproveList({ withoutCover, withoutIsbn, withoutRating }: { withoutCover: number; withoutIsbn: number; withoutRating: number }) {
  const { t } = useI18n();
  const rows = [
    { key: "cover", label: t("stats.improve.cover"), count: withoutCover },
    { key: "isbn", label: t("stats.improve.isbn"), count: withoutIsbn },
    { key: "rating", label: t("stats.improve.rating"), count: withoutRating },
  ];
  return (
    <dl className="divide-y divide-slate-100">
      {rows.map((row) => (
        <div key={row.key} className="flex items-baseline justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
          <dt className="text-sm text-slate-700">{row.label}</dt>
          <dd className="text-lg font-bold tabular-nums text-slate-900">{formatNumber(row.count)}</dd>
        </div>
      ))}
    </dl>
  );
}
