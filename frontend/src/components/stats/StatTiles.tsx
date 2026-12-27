import { Link } from "react-router-dom";

export interface StatTileData {
  key: string;
  label: string;
  value: string;
  hint?: string;
  /** Colour dot, for the status tiles (same colour as the status everywhere else). */
  dot?: string;
  /** Where the tile leads. Tiles without it are plain figures. */
  to?: string;
}

const TILE = "block h-full rounded-2xl border border-slate-200 bg-white p-4 shadow-sm";

/* The headline figures. Two per row on a phone, four per row on a desktop. */
export function StatTiles({ tiles }: { tiles: StatTileData[] }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
      {tiles.map((tile) => {
        const content = (
          <>
            <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              {tile.dot && <span aria-hidden="true" className={`h-2 w-2 rounded-full ${tile.dot}`} />}
              {tile.label}
            </span>
            <span className="mt-1 block text-2xl font-bold tabular-nums text-slate-900">{tile.value}</span>
            {tile.hint && <span className="mt-0.5 block text-xs text-slate-500">{tile.hint}</span>}
          </>
        );
        return (
          <li key={tile.key}>
            {tile.to ? (
              <Link
                to={tile.to}
                className={`${TILE} transition hover:bg-slate-50 hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500`}
              >
                {content}
              </Link>
            ) : (
              <div className={TILE}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
