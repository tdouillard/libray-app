import { getLocale, type MessageKey } from "../../i18n";
import type { DecadeBar, MonthCount } from "../../services/libraryStats";
import { bookCount } from "./format";
import type { ColumnItem } from "./ColumnChart";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/* Decade bars: "1990" under the bar, "1990s: 3 books" for screen readers. */
export function decadeItems(bars: DecadeBar[], t: Translate): ColumnItem[] {
  return bars.map((bar) => {
    const label = bar.before ? t("stats.decades.before", { year: bar.decade }) : t("stats.decades.decade", { year: bar.decade });
    return {
      key: bar.before ? "before" : String(bar.decade),
      label: bar.before ? t("stats.decades.beforeShort", { year: bar.decade }) : String(bar.decade),
      srText: t("stats.decades.item", { label, books: bookCount(t, bar.count) }),
      count: bar.count,
    };
  });
}

/* Month bars: a narrow month letter under the bar (12 of them must fit a phone), the full month for screen readers. */
export function monthItems(months: MonthCount[], t: Translate): ColumnItem[] {
  const locale = getLocale();
  const narrow = new Intl.DateTimeFormat(locale, { month: "narrow" });
  const full = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
  return months.map((entry) => {
    const date = new Date(entry.year, entry.month, 1);
    return {
      key: `${entry.year}-${entry.month}`,
      label: narrow.format(date),
      srText: t("stats.months.item", { month: full.format(date), books: bookCount(t, entry.count) }),
      count: entry.count,
    };
  });
}
