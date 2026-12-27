import { useRef, useState, type PointerEvent } from "react";
import { useI18n } from "../i18n/I18nContext";
import type { Book } from "../types";
import { DesignedCover } from "./collections/DesignedCover";

/* A swipe must be this far (px) and mostly horizontal, so a scroll never turns the page. */
const SWIPE_MIN_PX = 60;
const SWIPE_RATIO = 2;

interface BookDetailCoverProps {
  book: Book;
  /** Given when the window can step through the books: a swipe left goes to the next one. */
  onNavigate?: (direction: -1 | 1) => void;
}

export function BookDetailCover({ book, onNavigate }: BookDetailCoverProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const start = useRef<{ id: number; x: number; y: number } | null>(null);

  // Mouse drags are not swipes: a drag on the cover must not change the book.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!onNavigate || event.pointerType === "mouse") return;
    start.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const began = start.current;
    start.current = null;
    if (!onNavigate || !began || began.id !== event.pointerId) return;
    const dx = event.clientX - began.x;
    const dy = event.clientY - began.y;
    if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy) * SWIPE_RATIO) {
      onNavigate(dx < 0 ? 1 : -1);
    }
  };

  const copyIsbn = async () => {
    try {
      await navigator.clipboard.writeText(book.isbn);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be unavailable (insecure context); the ISBN stays selectable.
    }
  };

  return (
    <div>
      {/* touch-pan-y: the browser keeps vertical scrolling; sideways drags come to the swipe handlers. */}
      <div
        data-testid="book-cover-swipe"
        className="mx-auto aspect-[2/3] w-full max-w-[150px] touch-pan-y overflow-hidden rounded-xl shadow-xl ring-1 ring-black/10 sm:mx-0 sm:max-w-[200px]"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          start.current = null;
        }}
      >
        <DesignedCover book={book} size="lg" />
      </div>
      {book.isbn && (
        <div className="mt-4 flex items-center justify-center gap-2 sm:justify-start text-xs text-slate-500">
          <span>{t("bookDetail.isbn")}</span>
          <span className="select-all font-mono text-slate-700">{book.isbn}</span>
          <button
            type="button"
            onClick={() => void copyIsbn()}
            className="flex h-9 items-center rounded-md border border-slate-200 px-2 hover:bg-slate-50"
          >
            {copied ? t("bookDetail.copied") : t("bookDetail.copy")}
          </button>
        </div>
      )}
    </div>
  );
}
