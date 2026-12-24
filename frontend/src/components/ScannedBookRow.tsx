import { useState } from "react";
import type { ScannedBook } from "../hooks/useScanBatch";
import { useI18n } from "../i18n/I18nContext";
import { BOOK_KINDS, type BookKind } from "../types";
import { BookCover } from "./BookCover";
import { SpineImage } from "./SpineImage";

const kindStyles: Record<BookKind, string> = {
  Book: "bg-sky-700",
  BD: "bg-amber-700",
  Manga: "bg-pink-700",
};

interface ScannedBookRowProps {
  book: ScannedBook;
  variant: "main" | "rescan";
  onCycleKind: (id: string, kind: BookKind) => void;
  onConfirm: (id: string) => void;
  onRescan: (id: string) => void;
  onMoveBack: (id: string) => void;
  onRelookup: (id: string) => void;
  onRemove: (id: string) => void;
  /** Shelf photos: the user picks one of the possible books. */
  onChoose: (id: string, isbn: string) => void;
  /** Shelf photos: search again with a corrected text. */
  onSearchText: (id: string, text: string) => void;
  /** Admins see which catalogue answered what (the same data is saved in the scan log). */
  showDiagnostics?: boolean;
}

const iconButton =
  "flex h-9 w-9 shrink-0 items-center sm:h-10 sm:w-10 justify-center rounded-xl border border-slate-200 bg-white text-base transition hover:bg-slate-50 active:scale-95";

/** "Zheng Shi 1 · La rivière des perles": a volume with its own title also shows its series and number. */
const headline = (book: ScannedBook) => {
  const title = book.title || "Unknown book";
  const series = book.series?.trim();
  // A title that already names the series ("Zheng Shi - La rivière des perles") is shown as it is.
  if (!series || title.toLowerCase().includes(series.toLowerCase())) return title;
  return `${series}${book.volume ? ` ${book.volume}` : ""} · ${title}`;
};

export function ScannedBookRow({
  book,
  variant,
  onCycleKind,
  onConfirm,
  onRescan,
  onMoveBack,
  onRelookup,
  onRemove,
  onChoose,
  onSearchText,
  showDiagnostics = false,
}: ScannedBookRowProps) {
  const { t } = useI18n();
  const loading = book.status === "loading";
  const notFound = book.status === "notFound";
  const choosing = book.status === "choose";
  // These rows show the search field with the text read on the spine: the text is not repeated above it.
  const field = choosing || (notFound && book.source === "shelf" && !book.isbn);
  // The ISBN whose choice is being changed: picking another book closes the list by itself.
  const [changing, setChanging] = useState("");
  const canChange = !field && book.source === "shelf" && Boolean(book.isbn) && Boolean(book.candidates?.length);
  const reopened = canChange && changing === book.isbn;
  const [text, setText] = useState((book.isbn ? book.detected : book.title) ?? "");
  const nextKind = BOOK_KINDS[(BOOK_KINDS.indexOf(book.kind) + 1) % BOOK_KINDS.length];

  const tone = book.confirmed
    ? "border-emerald-200 bg-emerald-50"
    : notFound || choosing
      ? "border-amber-200 bg-amber-50"
      : "border-slate-100 bg-white";

  return (
    <li className={`flex min-w-0 flex-wrap items-center gap-2 rounded-2xl border p-2 sm:gap-3 ${tone}`} data-testid="scanned-row">
      {book.spineImage && (
        <div className="w-full">
          <SpineImage src={book.spineImage} />
        </div>
      )}
      {loading ? (
        <div className="h-[60px] w-[42px] shrink-0 animate-pulse rounded bg-slate-200" />
      ) : book.cover ? (
        <img src={book.cover} alt="" className="h-[60px] w-[42px] shrink-0 rounded object-cover" />
      ) : (
        <div className="flex h-[60px] w-[42px] shrink-0 items-center justify-center rounded bg-slate-300 text-lg text-white">
          ?
        </div>
      )}

      <div className="min-w-0 flex-1">
        {(!field || book.owned || notFound) && (
          <p className="line-clamp-2 break-words text-sm font-semibold text-slate-900">
            {!field && (loading && !book.fromCatalogue ? "Looking up…" : headline(book))}
            {book.owned && (
              <span className="ml-1.5 rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-800">
                Owned
              </span>
            )}
            {notFound && (
              <span className="ml-1.5 rounded-full bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                {t("scan.notFound")}
              </span>
            )}
          </p>
        )}
        <p className="truncate text-xs text-slate-500">{book.author || (book.isbn ? `ISBN ${book.isbn}` : "")}</p>
        {book.source === "shelf" && book.detected && !field && (
          <p className="truncate text-[11px] text-indigo-700" data-testid="scan-detected">
            📷 {t("scan.shelf.detected")}: “{book.detected}”
          </p>
        )}
        {notFound && (
          <p className="mt-0.5 text-xs text-amber-800" data-testid="scan-hint">
            {t(
              book.reason === "error"
                ? "scan.hint.error"
                : book.source === "shelf" && !book.isbn
                  ? book.detected || book.title
                    ? "scan.shelf.unmatched"
                    : "scan.shelf.unread"
                  : "scan.hint.not-found"
            )}
          </p>
        )}
        {notFound && showDiagnostics && (
          <details className="mt-1 text-xs text-slate-600" data-testid="scan-diagnostics">
            <summary className="cursor-pointer font-semibold text-indigo-700">{t("scan.diag.toggle")}</summary>
            <p className="mt-1 font-semibold">{t("scan.diag.sources")}</p>
            {book.trace && book.trace.length > 0 ? (
              <ul className="space-y-0.5">
                {book.trace.map((entry) => (
                  <li key={entry.name} className="flex justify-between gap-3">
                    <span>{entry.name}</span>
                    <span className={entry.status === "error" ? "font-bold text-red-600" : ""}>{t(`scan.diag.${entry.status}`)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t("scan.diag.none")}</p>
            )}
            <p className="mt-1 text-slate-400">{t("scan.diag.logged")}</p>
          </details>
        )}
        <button
          type="button"
          onClick={() => onCycleKind(book.id, nextKind)}
          title="Tap to change the type"
          aria-label={`Type: ${book.kind}. Change to ${nextKind}`}
          className={`mt-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold text-white ${kindStyles[book.kind]}`}
        >
          {book.kind} ▾
        </button>
        {canChange && (
          <button
            type="button"
            aria-expanded={reopened}
            onClick={() => setChanging(reopened ? "" : book.isbn)}
            className="ml-2 min-h-[32px] rounded-full border border-indigo-200 bg-white px-3 text-xs font-semibold text-indigo-700"
          >
            {t("scan.shelf.change")} <span aria-hidden="true">{reopened ? "▴" : "▾"}</span>
          </button>
        )}
      </div>

      <div className="flex shrink-0 gap-1">
        {variant === "main" ? (
          <>
            <button
              type="button"
              className={`${iconButton} text-emerald-600`}
              aria-label="Validate"
              aria-pressed={book.confirmed}
              onClick={() => onConfirm(book.id)}
            >
              ✓
            </button>
            <button
              type="button"
              className={`${iconButton} text-indigo-600`}
              aria-label="Rescan later"
              onClick={() => onRescan(book.id)}
            >
              ↻
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={`${iconButton} text-indigo-600`}
              aria-label="Look up again"
              disabled={loading}
              onClick={() => onRelookup(book.id)}
            >
              ⟳
            </button>
            <button
              type="button"
              className={`${iconButton} text-emerald-600`}
              aria-label="Move back to review"
              onClick={() => onMoveBack(book.id)}
            >
              ↩
            </button>
          </>
        )}
        <button
          type="button"
          className={`${iconButton} text-red-600`}
          aria-label="Remove"
          onClick={() => onRemove(book.id)}
        >
          ✕
        </button>
      </div>
      {(field || reopened) && (
        <div className="w-full">
          {(choosing || reopened) && (
            <>
              <p className="mt-0.5 text-xs text-amber-800">{t(reopened ? "scan.shelf.chooseAgain" : "scan.shelf.choose")}</p>
              <ul className="mt-1 space-y-1">
                {book.candidates?.map((candidate) => (
                  <li key={candidate.isbn}>
                    <button
                      type="button"
                      aria-pressed={reopened ? candidate.isbn === book.isbn : undefined}
                      onClick={() => (candidate.isbn === book.isbn ? setChanging("") : onChoose(book.id, candidate.isbn))}
                      className={`flex w-full min-h-[44px] items-center gap-2 rounded-lg border bg-white p-1.5 text-left text-xs hover:border-indigo-400 ${
                        candidate.isbn === book.isbn ? "border-indigo-500 ring-1 ring-indigo-500" : "border-slate-200"
                      }`}
                    >
                      <span aria-hidden="true" className="block h-20 w-14 shrink-0 overflow-hidden rounded">
                        <BookCover book={{ title: candidate.title, kind: book.kind, cover: "", isbn: candidate.isbn }} variant="compact" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-semibold text-slate-900">
                          {[
                            candidate.series && candidate.series !== candidate.title ? candidate.series : "",
                            candidate.volume ?? "",
                            candidate.title,
                          ]
                            .filter((part) => part !== "")
                            .join(" · ")}
                        </span>
                        <span className="block break-words text-slate-500">
                          {[candidate.author, candidate.publisher, candidate.year, candidate.isbn].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <form
            className="mt-1 flex gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (text.trim()) onSearchText(book.id, text.trim());
            }}
          >
            <input
              value={text}
              onChange={(event) => setText(event.target.value)}
              aria-label={t("scan.shelf.searchText")}
              className="w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs outline-none focus:border-indigo-400"
            />
            <button type="submit" className="shrink-0 rounded-lg bg-slate-900 px-2 py-1.5 text-xs font-semibold text-white">
              {t("scan.shelf.search")}
            </button>
          </form>
        </div>
      )}
    </li>
  );
}
