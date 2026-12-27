import { Link } from "react-router-dom";
import { barPercent, formatNumber } from "./format";

export interface RankRow {
  key: string;
  label: string;
  count: number;
  /** Where the row leads. Rows without it are plain text. */
  to?: string;
}

/* Horizontal bars. The list carries the numbers as text; the bar is decoration for sighted readers. */
export function RankingList({ rows }: { rows: RankRow[] }) {
  const max = Math.max(0, ...rows.map((row) => row.count));
  return (
    <ol className="space-y-1">
      {rows.map((row) => {
        const content = (
          <>
            <span className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-sm font-medium text-slate-800">{row.label}</span>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-600">{formatNumber(row.count)}</span>
            </span>
            <span aria-hidden="true" className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-slate-100">
              <span className="block h-full rounded-full bg-indigo-500" style={{ width: `${barPercent(row.count, max)}%` }} />
            </span>
          </>
        );
        return (
          <li key={row.key}>
            {row.to ? (
              <Link
                to={row.to}
                className="block rounded-lg px-2 py-1.5 -mx-2 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                {content}
              </Link>
            ) : (
              <div className="py-1.5">{content}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
