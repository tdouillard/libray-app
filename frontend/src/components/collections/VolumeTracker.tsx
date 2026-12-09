import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { MessageKey } from "../../i18n";
import { useI18n } from "../../i18n/I18nContext";
import type { SeriesTotal } from "../../collections/types";
import { volumeNumber } from "../../services/autoCollections";
import type { Book, BookStatus } from "../../types";
import { DesignedCover } from "./DesignedCover";

/** Above this many volumes only the owned ones are drawn (plus a "+N more" note). */
const MAX_TILES = 60;

const BAR: Record<BookStatus, string> = {
  owned: "bg-emerald-500",
  reading: "bg-sky-500",
  borrowed: "bg-amber-500",
  wishlist: "bg-violet-500",
};

const key = (name: string) => name as MessageKey;

/** Every status but wishlist counts as "you have it" (same rule as the Collections page completion). */
const hasIt = (book: Book | undefined) => Boolean(book) && book?.status !== "wishlist";

export interface VolumeTrackerProps {
  /** The collection's books (only those with a volume number are drawn). */
  books: Book[];
  total: SeriesTotal | undefined;
  accent: string;
  /** null removes the typed override (back to the looked-up total). */
  onSetTotal: (n: number | null) => void;
  /** Saved collections: opens the add-books drawer for a missing volume. */
  onAddMissing?: (volume: number) => void;
  /** Auto collections: a missing volume links here instead (the books page). */
  missingHref?: string;
}

export function VolumeTracker({ books, total, accent, onSetTotal, onAddMissing, missingHref }: VolumeTrackerProps) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  // One book per volume number. A book you have wins over a wishlist entry for the same volume.
  const byVolume = new Map<number, Book>();
  for (const book of books) {
    const n = volumeNumber(book.volume);
    if (n === null) continue;
    const current = byVolume.get(n);
    if (!current || (current.status === "wishlist" && book.status !== "wishlist")) byVolume.set(n, book);
  }
  const volumeKeys = Array.from(byVolume.keys());

  const known = total?.total ?? null;
  const ongoing = total?.ongoing ?? false;
  const highest = Math.max(0, ...volumeKeys);
  // Known total, else the highest volume we have.
  const count = known ?? highest;
  const drawn = Math.min(count, MAX_TILES);

  // Volumes drawn as numbered tiles 1..drawn; any other owned volume (fraction, beyond the total) is appended.
  const extras = volumeKeys
    .filter((n) => !(Number.isInteger(n) && n >= 1 && n <= drawn))
    .sort((a, b) => a - b);
  const ownedBeyondCap = volumeKeys.filter((n) => Number.isInteger(n) && n > drawn && n <= count).length;
  const hiddenCount = count - drawn - ownedBeyondCap;

  let owned = 0;
  let nextToBuy: number | null = null;
  for (let n = 1; n <= count; n++) {
    const book = byVolume.get(n);
    if (hasIt(book)) owned++;
    if (!book && nextToBuy === null) nextToBuy = n;
  }
  const next = nextToBuy;
  const percent = known ? Math.round((owned / known) * 100) : 0;
  const unknown = known === null;
  const sourceLabel = t(key(`collections.detail.tracker.source.${total?.source ?? "unknown"}`));

  const headline =
    known === null
      ? t(key("collections.detail.tracker.ownedOnly"), { owned })
      : ongoing
        ? t(key("collections.detail.tracker.ownedOngoing"), { owned, total: known })
        : t(key("collections.detail.tracker.owned"), { owned, total: known });

  const showForm = editing || unknown;
  const parsed = Number(draft);
  const valid = Number.isInteger(parsed) && parsed > 0;

  const openForm = () => {
    setDraft(known === null ? "" : String(known));
    setEditing(true);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!valid) return;
    onSetTotal(parsed);
    setEditing(false);
    setDraft("");
  };

  return (
    <section aria-labelledby="volume-tracker-title" className="mt-6 rounded-3xl border border-slate-200 bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p id="volume-tracker-title" className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            {t(key("collections.detail.tracker.title"))}
          </p>
          <p className="mt-1 text-lg font-bold">{headline}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            {ongoing && (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-700">
                {t(key("collections.detail.tracker.ongoing"))}
              </span>
            )}
            {unknown ? (
              <span className="font-medium text-slate-600">{t(key("collections.detail.tracker.unknown"))}</span>
            ) : (
              <span>{t(key("collections.detail.tracker.source"), { source: sourceLabel })}</span>
            )}
            {!showForm && (
              <button
                type="button"
                onClick={openForm}
                className="rounded-full px-2 py-0.5 font-medium text-indigo-600 hover:bg-indigo-50"
              >
                {t(key("collections.detail.tracker.edit"))}
              </button>
            )}
            {!showForm && total?.source === "manual" && (
              <button
                type="button"
                onClick={() => onSetTotal(null)}
                className="rounded-full px-2 py-0.5 font-medium text-slate-500 hover:bg-slate-100"
              >
                {t(key("collections.detail.tracker.reset"))}
              </button>
            )}
          </div>
        </div>

        {known !== null && (
          <div className="flex min-w-[200px] flex-1 items-center gap-3 sm:max-w-sm">
            <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div className={`h-full rounded-full bg-gradient-to-r ${accent}`} style={{ width: `${percent}%` }} />
            </div>
            <span className="w-12 text-right text-sm font-semibold text-slate-600">{percent}%</span>
          </div>
        )}

        {next !== null ? (
          onAddMissing ? (
            <button
              type="button"
              onClick={() => onAddMissing(next)}
              className="rounded-full bg-amber-50 px-3.5 py-1.5 text-sm text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100"
            >
              🛒 {t(key("collections.detail.tracker.nextToBuy"), { volume: t(key("collections.volumeShort"), { n: next }) })} →
            </button>
          ) : (
            <span className="rounded-full bg-amber-50 px-3.5 py-1.5 text-sm text-amber-800 ring-1 ring-amber-200">
              🛒 {t(key("collections.detail.tracker.nextToBuy"), { volume: t(key("collections.volumeShort"), { n: next }) })}
            </span>
          )
        ) : known !== null && !ongoing ? (
          <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-700">
            {t(key("collections.detail.tracker.complete"))}
          </span>
        ) : null}
      </div>

      {showForm && (
        <form onSubmit={submit} className="mt-4 flex flex-wrap items-center gap-2">
          <input
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            aria-label={t(key("collections.detail.tracker.totalLabel"))}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="w-28 rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"
          />
          <button
            type="submit"
            disabled={!valid}
            className="rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {unknown ? t(key("collections.detail.tracker.setTotal")) : t(key("common.save"))}
          </button>
          {editing && (
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-full border border-slate-200 px-4 py-2 text-sm font-medium hover:bg-slate-50"
            >
              {t(key("common.cancel"))}
            </button>
          )}
        </form>
      )}

      {count > 0 && (
        <ul aria-label={t(key("collections.detail.tracker.list"))} className="flex gap-3 overflow-x-auto pb-2 pl-1 pt-3">
          {Array.from({ length: drawn }, (_, index) => index + 1).map((n) => (
            <VolumeTile key={`n${n}`} n={n} book={byVolume.get(n)} accent={accent} onAddMissing={onAddMissing} missingHref={missingHref} />
          ))}
          {extras.map((n) => (
            <VolumeTile key={`x${n}`} n={n} book={byVolume.get(n)} accent={accent} />
          ))}
          {hiddenCount > 0 && (
            <li className="flex shrink-0 items-center px-2 text-xs text-slate-500">
              {t(key("collections.detail.tracker.more"), { n: hiddenCount })}
            </li>
          )}
        </ul>
      )}

      <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-500">
        {(Object.keys(BAR) as BookStatus[]).map((status) => (
          <span key={status} className="flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${BAR[status]}`} />
            {t(key(`collections.detail.status.${status}`))}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full border border-dashed border-slate-400" />
          {t(key("collections.detail.tracker.legendMissing"))}
        </span>
      </div>
    </section>
  );
}

interface VolumeTileProps {
  n: number;
  book: Book | undefined;
  accent: string;
  onAddMissing?: (volume: number) => void;
  missingHref?: string;
}

/** One volume: its cover with a status bar when owned, a dashed "+" when missing. */
function VolumeTile({ n, book, accent, onAddMissing, missingHref }: VolumeTileProps) {
  const { t } = useI18n();
  const label = String(n);
  const badge = `absolute -left-1 -top-2 z-10 rounded-md px-1.5 text-[10px] font-bold ${
    book ? "bg-slate-900 text-white" : "bg-slate-200 text-slate-600"
  }`;

  if (book) {
    const status = t(key(`collections.detail.status.${book.status}`));
    return (
      <li className="relative w-16 shrink-0 sm:w-20" title={t(key("collections.detail.tracker.ownedTitle"), { n: label, status })}>
        <div className="relative aspect-[2/3] overflow-hidden rounded-lg shadow ring-1 ring-black/10">
          <DesignedCover book={book} accent={accent} size="sm" />
          <span aria-hidden="true" className={`absolute inset-x-0 bottom-0 h-1.5 ${BAR[book.status]}`} />
        </div>
        <span className={badge}>{label}</span>
        <span className="sr-only">{t(key("collections.detail.tracker.ownedTitle"), { n: label, status })}</span>
      </li>
    );
  }

  const missingLabel = t(key("collections.detail.tracker.missingTitle"), { n: label });
  const inner = (
    <>
      <span
        aria-hidden="true"
        className="flex aspect-[2/3] items-center justify-center rounded-lg border-2 border-dashed border-slate-300 text-xl text-slate-400 transition group-hover:border-indigo-400 group-hover:bg-indigo-50 group-hover:text-indigo-600"
      >
        +
      </span>
      <span className={badge}>{label}</span>
    </>
  );

  if (onAddMissing) {
    return (
      <li className="relative w-16 shrink-0 sm:w-20">
        <button
          type="button"
          aria-label={missingLabel}
          title={t(key("collections.detail.tracker.addMissing"), { n: label })}
          onClick={() => onAddMissing(n)}
          className="group block w-full"
        >
          {inner}
        </button>
      </li>
    );
  }

  if (missingHref) {
    return (
      <li className="relative w-16 shrink-0 sm:w-20">
        <Link to={missingHref} aria-label={missingLabel} title={missingLabel} className="group block">
          {inner}
        </Link>
      </li>
    );
  }

  return (
    <li className="relative w-16 shrink-0 sm:w-20" title={missingLabel}>
      {inner}
    </li>
  );
}
