import type { Book } from "../../types";
import { useI18n } from "../../i18n/I18nContext";
import { DesignedCover } from "./DesignedCover";

export interface CoverMosaicProps {
  /** First 4 are shown, fanned. Empty -> dashed "no books yet" area. */
  books: Book[];
  /** Tailwind gradient classes for the background ("from-x to-y"). */
  accent: string;
  /** Pass the accent to the covers too (series volumes). */
  tintCovers?: boolean;
  className?: string;
}

/** Rotation and horizontal offset of each fanned cover, back to front. */
const FAN: { rotate: number; offset: number }[] = [
  { rotate: -12, offset: -44 },
  { rotate: -4, offset: -15 },
  { rotate: 4, offset: 15 },
  { rotate: 12, offset: 44 },
];

/**
 * Card header: up to four covers fanned over the accent gradient. The fan opens a little on hover
 * (the parent must be a `group`, which the card is).
 */
export function CoverMosaic({ books, accent, tintCovers = false, className = "" }: CoverMosaicProps) {
  const { t } = useI18n();
  const shown = books.slice(0, FAN.length);

  return (
    <div className={`group relative h-40 overflow-hidden bg-gradient-to-br ${accent} ${className}`}>
      {shown.length === 0 ? (
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <div className="flex flex-col items-center gap-1.5 rounded-xl border-2 border-dashed border-white/60 px-5 py-3 text-white">
            <svg
              className="h-7 w-7"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M6 4h10a2 2 0 0 1 2 2v14H8a2 2 0 0 1-2-2V4Z" />
              <path d="M6 18a2 2 0 0 1 2-2h10" />
              <path d="M10 8h5" />
            </svg>
            <span className="text-xs font-semibold">{t("collections.mosaic.empty")}</span>
          </div>
        </div>
      ) : (
        shown.map((book, index) => {
          const { rotate, offset } = FAN[index];
          return (
            <div
              key={book.id}
              className="absolute left-1/2 top-1/2 aspect-[2/3] w-20 overflow-hidden rounded-lg shadow-xl ring-1 ring-black/10 transition-transform duration-300 [--spread:1] group-hover:[--spread:1.35]"
              style={{
                transform: `translate(-50%, -46%) rotate(${rotate}deg) translateX(calc(${offset}px * var(--spread)))`,
                zIndex: index + 1,
              }}
            >
              <DesignedCover book={book} accent={tintCovers ? accent : undefined} size="sm" />
            </div>
          );
        })
      )}
    </div>
  );
}
