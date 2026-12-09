import { useState, type CSSProperties } from "react";
import type { Book } from "../../types";
import { useI18n } from "../../i18n/I18nContext";
import { isPlaceholderSize } from "../../services/covers";
import { coverCandidates } from "../BookCover";
import { ACCENT_HUES, hashString } from "./accent";

export interface DesignedCoverProps {
  book: Pick<Book, "id" | "title" | "author" | "kind" | "volume" | "cover" | "isbn">;
  /** Tailwind gradient classes ("from-x to-y") to base the colour on (series volumes); default: hash of title + author. */
  accent?: string;
  /** "sm" = thumbnail (volume number only), "md" = card, "lg" = hero. Default "md". */
  size?: "sm" | "md" | "lg";
  className?: string;
}

/** Leading number of a volume label: "12", "T12", "Vol. 3". Null when there is none. */
function parseVolume(value: string | undefined): number | null {
  const match = /\d+/.exec(value ?? "");
  return match ? Number(match[0]) : null;
}

const norm = (hue: number) => ((hue % 360) + 360) % 360;

/** Gradient for the designed (fallback) cover. Built inline: Tailwind classes cannot be computed at runtime. */
function designedBackground(book: DesignedCoverProps["book"], accent: string | undefined, volume: number | null): string {
  if (accent) {
    const [hueFrom, hueTo] = ACCENT_HUES[accent] ?? [hashString(accent) % 360, (hashString(accent) + 30) % 360];
    const shift = volume !== null ? ((volume * 7) % 30) - 15 : 0; // -15..+14 degrees per volume
    return `linear-gradient(160deg, hsl(${norm(hueFrom + shift)} 80% 58%), hsl(${norm(hueTo + shift)} 75% 46%))`;
  }
  const hue = hashString(book.title + book.author) % 360;
  return `linear-gradient(160deg, hsl(${hue} 62% 52%), hsl(${(hue + 40) % 360} 70% 30%))`;
}

/** Fills its parent: a generated gradient cover, with the real cover fading in on top when it loads. */
export function DesignedCover({ book, accent, size = "md", className = "" }: DesignedCoverProps) {
  const { t } = useI18n();
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const src = coverCandidates(book).find((candidate) => !failedUrls.includes(candidate)) ?? null;
  const markFailed = (failed: string) => setFailedUrls((current) => [...current, failed]);

  const volume = parseVolume(book.volume);
  const volumeLabel = volume !== null ? t("collections.volumeShort", { n: volume }) : null;
  const label = volumeLabel ? `${book.title}, ${volumeLabel}` : book.title;
  const background = designedBackground(book, accent, volume);
  const kind = t(`collections.kind.${book.kind}` as "collections.kind.Book");

  const style: CSSProperties = { background };
  const highlight: CSSProperties = {
    background: "radial-gradient(circle at 85% 0%, rgba(255,255,255,.28), transparent 55%)",
  };

  const large = size === "lg";
  const shadow = "drop-shadow-[0_1px_2px_rgba(0,0,0,0.35)]";

  let body: JSX.Element;
  if (size === "sm") {
    const mark = volume !== null ? String(volume) : book.title.trim().charAt(0).toUpperCase();
    body = (
      <div className="absolute inset-0 flex items-end justify-end p-1.5">
        <span className={`text-lg font-black leading-none ${shadow}`}>{mark}</span>
      </div>
    );
  } else {
    body = (
      <div className={`absolute inset-0 flex flex-col justify-between text-white ${large ? "p-4" : "p-2.5"}`}>
        <div className="min-h-0">
          <p
            className={`font-semibold uppercase tracking-widest text-white/70 ${large ? "text-[11px]" : "text-[9px]"}`}
          >
            {kind}
          </p>
          <p
            className={`mt-1 line-clamp-3 font-serif font-bold leading-tight ${shadow} ${
              large ? "text-lg" : "text-[12px]"
            }`}
          >
            {book.title}
          </p>
          {book.author && (
            <p
              className={`mt-0.5 truncate uppercase tracking-wider text-white/80 ${
                large ? "text-xs" : "text-[9px]"
              }`}
            >
              {book.author}
            </p>
          )}
        </div>
        {volumeLabel && (
          <p className={`self-end font-black leading-none ${shadow} ${large ? "text-3xl" : "text-xl"}`}>
            {volumeLabel}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      role="img"
      aria-label={label}
      className={`relative h-full w-full overflow-hidden text-white ${className}`}
      style={style}
    >
      <div className="pointer-events-none absolute inset-0" style={highlight} />
      {body}
      {src && (
        <img
          key={src}
          src={src}
          alt={book.title}
          loading="lazy"
          onLoad={(event) => {
            if (isPlaceholderSize(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)) {
              markFailed(src);
            } else {
              setLoadedUrl(src);
            }
          }}
          onError={() => markFailed(src)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
            loadedUrl === src ? "opacity-100" : "opacity-0"
          }`}
        />
      )}
    </div>
  );
}
