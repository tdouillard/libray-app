import { LENT_META, STATUS_META, statusKey } from "../../bookStatus";
import { getLocale } from "../../i18n";
import { useI18n } from "../../i18n/I18nContext";
import { BOOK_KINDS } from "../../types";
import type { LibraryStats, RankedName } from "../../services/libraryStats";
import { ColumnChart } from "./ColumnChart";
import { ImproveList } from "./ImproveList";
import { RankingList, type RankRow } from "./RankingList";
import { SeriesGaps } from "./SeriesGaps";
import { StatCard } from "./StatCard";
import { StatTiles, type StatTileData } from "./StatTiles";
import { decadeItems, monthItems } from "./chartItems";
import { formatNumber } from "./format";

const namedRows = (names: RankedName[], href: (name: string) => string): RankRow[] =>
  names.map((entry) => ({ key: entry.name, label: entry.name, count: entry.count, to: href(entry.name) }));

/* Every figure of the page: the headline tiles, then the cards. A card with no data to show is left out. */
export function StatsGrid({ stats }: { stats: LibraryStats }) {
  const { t } = useI18n();
  const { totals, ratingCounts, unrated, improve } = stats;
  const decade = decadeItems(stats.decades, t);
  const month = monthItems(stats.months, t);

  const average =
    totals.averageRating === null
      ? "—"
      : new Intl.NumberFormat(getLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(totals.averageRating);

  const tiles: StatTileData[] = [
    { key: "library", label: t("stats.tile.inLibrary"), value: formatNumber(totals.inLibrary), to: "/" },
    { key: "owned", label: t(statusKey("owned")), value: formatNumber(totals.owned), dot: STATUS_META.owned.dot, to: "/?status=owned" },
    { key: "reading", label: t(statusKey("reading")), value: formatNumber(totals.reading), dot: STATUS_META.reading.dot, to: "/?status=reading" },
    { key: "borrowed", label: t(statusKey("borrowed")), value: formatNumber(totals.borrowed), dot: STATUS_META.borrowed.dot, to: "/?status=borrowed" },
    { key: "wishlist", label: t(statusKey("wishlist")), value: formatNumber(totals.wishlist), dot: STATUS_META.wishlist.dot, to: "/?status=wishlist" },
    { key: "lent", label: t("stats.tile.lent"), value: formatNumber(totals.lent), dot: LENT_META.dot, to: "/?status=lent" },
    { key: "authors", label: t("stats.tile.authors"), value: formatNumber(totals.authors) },
    { key: "series", label: t("stats.tile.series"), value: formatNumber(totals.series), to: "/collections" },
    {
      key: "rating",
      label: t("stats.tile.averageRating"),
      value: average,
      hint: totals.rated > 0 ? t("stats.tile.rated", { count: formatNumber(totals.rated) }) : t("stats.tile.noRating"),
    },
  ];

  const kindRows: RankRow[] = BOOK_KINDS.map((kind) => ({
    key: kind,
    label: t(`collections.kind.${kind}` as const),
    count: stats.kinds[kind],
    to: `/?kind=${kind}`,
  })).sort((a, b) => b.count - a.count);

  const ratingRows: RankRow[] = [5, 4, 3, 2, 1].map((stars) => ({
    key: String(stars),
    label: stars === 1 ? t("stats.ratings.one") : t("stats.ratings.many", { count: stars }),
    count: ratingCounts[stars - 1],
  }));

  const monthTotal = stats.months.reduce((sum, entry) => sum + entry.count, 0);

  return (
    <div className="space-y-6">
      <StatTiles tiles={tiles} />

      <div className="gap-5 md:columns-2">
        {totals.inLibrary > 0 && (
          <StatCard title={t("stats.card.kinds")}>
            <RankingList rows={kindRows} />
          </StatCard>
        )}

        {stats.authors.length > 0 && (
          <StatCard title={t("stats.card.authors")}>
            <RankingList rows={namedRows(stats.authors, (name) => `/?q=${encodeURIComponent(name)}`)} />
          </StatCard>
        )}

        {stats.publishers.length > 0 && (
          <StatCard title={t("stats.card.publishers")}>
            <RankingList rows={namedRows(stats.publishers, (name) => `/?q=${encodeURIComponent(name)}`)} />
          </StatCard>
        )}

        {stats.tags.length > 0 && (
          <StatCard title={t("stats.card.tags")}>
            <RankingList rows={namedRows(stats.tags, (name) => `/?q=${encodeURIComponent(name)}`)} />
          </StatCard>
        )}

        {stats.decades.length > 0 && (
          <StatCard title={t("stats.card.decades")}>
            <ColumnChart items={decade} />
          </StatCard>
        )}

        {totals.rated > 0 && (
          <StatCard title={t("stats.card.ratings")}>
            <RankingList rows={ratingRows} />
            <p className="mt-3 flex items-baseline justify-between gap-3 border-t border-slate-100 pt-3 text-sm text-slate-500">
              <span>{t("stats.ratings.unrated")}</span>
              <span className="font-semibold tabular-nums text-slate-600">{formatNumber(unrated)}</span>
            </p>
          </StatCard>
        )}

        {monthTotal > 0 && (
          <StatCard title={t("stats.card.months")}>
            <ColumnChart items={month} />
          </StatCard>
        )}

        {stats.seriesGaps.length > 0 && (
          <StatCard title={t("stats.card.gaps")} hint={t("stats.gaps.hint")}>
            <SeriesGaps gaps={stats.seriesGaps} />
          </StatCard>
        )}

        {totals.inLibrary > 0 && (
          <StatCard title={t("stats.card.improve")}>
            <ImproveList withoutCover={improve.withoutCover} withoutIsbn={improve.withoutIsbn} withoutRating={improve.withoutRating} />
          </StatCard>
        )}
      </div>
    </div>
  );
}
