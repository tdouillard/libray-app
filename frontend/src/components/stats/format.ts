import { getLocale, type MessageKey } from "../../i18n";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Counts and figures in the interface language ("1 234" in French). */
export const formatNumber = (value: number) => new Intl.NumberFormat(getLocale()).format(value);

/** "1 book" / "3 books", in the interface language. */
export function bookCount(t: Translate, count: number): string {
  const label = formatNumber(count);
  return count === 1 ? t("stats.book.one", { count: label }) : t("stats.book.many", { count: label });
}

/** Bar length in percent of the longest bar. A bar with a book is never thinner than 3%, so it stays visible. */
export function barPercent(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  return Math.max(3, Math.round((count / max) * 100));
}
