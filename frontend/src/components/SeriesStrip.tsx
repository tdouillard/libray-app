import { useEffect, useId, useMemo, useRef } from "react";
import { useI18n } from "../i18n/I18nContext";
import { bookVolume, detectSeries } from "../services/autoCollections";
import type { Book } from "../types";
import { DesignedCover } from "./collections/DesignedCover";

/* More missing numbers than this are cut off with "…", so a long gap cannot flood the window. */
const MAX_MISSING = 10;

interface MissingVolumes {
  numbers: number[];
  more: boolean;
}

/** Whole volume numbers absent between the first and the last volume of the series in the library. */
function missingVolumes(volumes: Book[]): MissingVolumes {
  const present = new Set<number>();
  for (const volume of volumes) {
    const number = bookVolume(volume);
    if (number !== null && Number.isInteger(number)) present.add(number);
  }
  if (present.size === 0) return { numbers: [], more: false };

  const numbers: number[] = [];
  const last = Math.max(...Array.from(present));
  for (let number = Math.min(...Array.from(present)); number <= last; number += 1) {
    if (present.has(number)) continue;
    if (numbers.length === MAX_MISSING) return { numbers, more: true };
    numbers.push(number);
  }
  return { numbers, more: false };
}

interface SeriesStripProps {
  book: Book;
  library: Book[];
  onSelectBook?: (bookId: string) => void;
}

/** The volumes of the book's series, in order, to step between them. Shown only when the book is in a series. */
export function SeriesStrip({ book, library, onSelectBook }: SeriesStripProps) {
  const { t } = useI18n();
  const headingId = useId();
  const stripRef = useRef<HTMLDivElement>(null);

  const series = useMemo(() => {
    const found = detectSeries(library).find((entry) => entry.bookIds.includes(book.id));
    if (!found) return null;
    const byId = new Map(library.map((item) => [item.id, item]));
    const volumes = found.bookIds.map((id) => byId.get(id)).filter((item): item is Book => item !== undefined);
    return { key: found.key, volumes, missing: missingVolumes(volumes) };
  }, [library, book.id]);

  // Centre the current volume in the strip. Only the strip scrolls: the page must not move.
  useEffect(() => {
    const strip = stripRef.current;
    const current = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!strip || !current) return;
    const offset = current.getBoundingClientRect().left - strip.getBoundingClientRect().left;
    strip.scrollLeft += offset - (strip.clientWidth - current.offsetWidth) / 2;
  }, [series, book.id]);

  if (!series) return null;

  const { missing } = series;
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h3 id={headingId} className="text-xs font-semibold uppercase tracking-wider text-slate-400">
        {t("bookDetail.inSeries", { n: series.volumes.length })}
      </h3>
      {/* Padding keeps the ring of the current volume inside the scrolling box. */}
      <div ref={stripRef} className="flex gap-3 overflow-x-auto px-1 py-1">
        {series.volumes.map((volume) => {
          const current = volume.id === book.id;
          const number = bookVolume(volume);
          const label = number !== null ? t("bookDetail.seriesVolume", { title: volume.title, n: number }) : volume.title;
          return (
            <button
              key={volume.id}
              type="button"
              aria-label={label}
              aria-current={current ? "true" : undefined}
              onClick={() => onSelectBook?.(volume.id)}
              className="w-16 shrink-0 text-center text-xs text-slate-600"
            >
              <span
                aria-hidden="true"
                className={`block aspect-[2/3] w-full overflow-hidden rounded-md shadow ${
                  current ? "ring-2 ring-slate-900" : "ring-1 ring-black/10"
                }`}
              >
                <DesignedCover
                  book={{ ...volume, volume: number !== null ? String(number) : volume.volume }}
                  size="sm"
                />
              </span>
              <span aria-hidden="true" className="mt-1 block">
                {number !== null ? t("collections.volumeShort", { n: number }) : ""}
              </span>
            </button>
          );
        })}
      </div>
      {missing.numbers.length > 0 && (
        <p className="text-xs text-slate-500">
          {t("bookDetail.missing", { numbers: `${missing.numbers.join(", ")}${missing.more ? "…" : ""}` })}
        </p>
      )}
    </section>
  );
}
