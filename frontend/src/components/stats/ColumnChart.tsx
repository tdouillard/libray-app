import { barPercent, formatNumber } from "./format";

export interface ColumnItem {
  key: string;
  /** Short text under the bar, shown to sighted readers. */
  label: string;
  /** Full text for screen readers, with the number. */
  srText: string;
  count: number;
}

const BAR_AREA = "h-32";

/* Vertical bars for a time or range axis. Each column is a list item with its number as text. */
export function ColumnChart({ items }: { items: ColumnItem[] }) {
  const max = Math.max(0, ...items.map((item) => item.count));
  return (
    <ol className="flex gap-1 sm:gap-2">
      {items.map((item) => (
        <li key={item.key} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
          <span aria-hidden="true" className="h-4 text-[11px] font-semibold leading-4 tabular-nums text-slate-600">
            {item.count > 0 ? formatNumber(item.count) : ""}
          </span>
          <span className={`relative block ${BAR_AREA} w-full`}>
            <span
              aria-hidden="true"
              className="absolute inset-x-0.5 bottom-0 rounded-t-md bg-indigo-500 sm:inset-x-1"
              style={{ height: `${barPercent(item.count, max)}%` }}
            />
          </span>
          <span aria-hidden="true" className="max-w-full truncate text-center text-[10px] leading-4 text-slate-500">
            {item.label}
          </span>
          <span className="sr-only">{item.srText}</span>
        </li>
      ))}
    </ol>
  );
}
