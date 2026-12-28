import { useState } from "react";
import { statusKey } from "../bookStatus";
import { canValidate, type ScannedBook } from "../hooks/useScanBatch";
import { useI18n } from "../i18n/I18nContext";
import type { PhotoRef } from "../services/scanStore";
import type { Candidate } from "../services/shelfSearch";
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
  /** Opens the dialog to replace the book, with its search, a barcode or a candidate. */
  onReplace: (id: string) => void;
  /** The search field of a row: opens the replace dialog, which searches the text at once. */
  onSearch: (id: string, text: string) => void;
  /** Admins see which catalogue answered what (the same data is saved in the scan log). */
  showDiagnostics?: boolean;
  /** Opens the photo the book comes from. Without it, the lot and number are only written. */
  onShowPhoto?: (photo: PhotoRef) => void;
}

const iconLayout =
  "flex h-9 w-9 shrink-0 items-center sm:h-10 sm:w-10 justify-center rounded-xl border text-base transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40";
const iconButton = `${iconLayout} border-slate-200 bg-white hover:bg-slate-50`;

/** "Zheng Shi 1 · La rivière des perles": a volume with its own title also shows its series and number. */
const headline = (book: ScannedBook, unknownTitle: string) => {
  const title = book.title || unknownTitle;
  const series = book.series?.trim();
  // "Vernon Subutex", volume 1: the number is all that tells the volumes apart.
  if (series && book.volume && title.toLowerCase() === series.toLowerCase()) return `${title} ${book.volume}`;
  // A title that already names the series ("Zheng Shi - La rivière des perles") is shown as it is.
  if (!series || title.toLowerCase().includes(series.toLowerCase())) return title;
  return `${series}${book.volume ? ` ${book.volume}` : ""} · ${title}`;
};

/** The volumes of a series by number; the ones without a number come last, by title. */
const byVolume = (a: Candidate, b: Candidate) => {
  if (a.volume !== undefined && b.volume !== undefined) return a.volume - b.volume;
  if (a.volume !== undefined || b.volume !== undefined) return a.volume === undefined ? 1 : -1;
  return a.title.localeCompare(b.title);
};

/** The style of a choice: the one picked is outlined. */
const choiceClass = (picked: boolean) =>
  `flex w-full min-h-[44px] min-w-0 items-center gap-2 rounded-lg border bg-white p-1.5 text-left text-xs hover:border-indigo-400 ${
    picked ? "border-indigo-500 ring-1 ring-indigo-500" : "border-slate-200"
  }`;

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
  onReplace,
  onSearch,
  showDiagnostics = false,
  onShowPhoto,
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
  // The other books and editions the list offers: the one picked is not counted.
  const offered = new Set((book.candidates ?? []).flatMap((c) => [c.isbn, ...(c.editions ?? []).map((e) => e.isbn)]));
  const suggestions = offered.size - (offered.has(book.isbn) ? 1 : 0);
  const [text, setText] = useState((book.isbn ? book.detected : book.title) ?? "");
  const nextKind = BOOK_KINDS[(BOOK_KINDS.indexOf(book.kind) + 1) % BOOK_KINDS.length];

  const tone = book.confirmed
    ? "border-emerald-200 bg-emerald-50"
    : notFound || choosing
      ? "border-amber-200 bg-amber-50"
      : "border-slate-100 bg-white";

  /** Tapping the book already picked closes the list; it also confirms it when the app picked it for the user. */
  const pick = (isbn: string) => {
    if (isbn !== book.isbn) {
      onChoose(book.id, isbn);
      return;
    }
    if (book.autoSelected || book.guessedVolume) onChoose(book.id, isbn);
    setChanging("");
  };

  return (
    <li
      className={`flex min-w-0 flex-wrap items-center gap-2 rounded-2xl border p-2 sm:gap-3 ${tone}`}
      data-testid="scanned-row"
      data-auto-selected={book.autoSelected ? "true" : undefined}
    >
      {book.spineImage && (
        <div className="w-full">
          <SpineImage src={book.spineImage} />
        </div>
      )}
      {/* The whole width, as the text column is narrow on an iPad: the photo of each book is found at a glance down the list, whatever the status. */}
      {book.photo && (
        <div className="flex w-full min-w-0">
          {onShowPhoto ? (
            <button
              type="button"
              onClick={() => onShowPhoto(book.photo!)}
              aria-label={t("scan.photos.show", { lot: book.photo.lot, n: book.photo.n })}
              className="inline-flex min-h-[32px] max-w-full items-center whitespace-nowrap rounded-full bg-slate-200 px-2.5 text-[11px] font-bold text-slate-800 transition hover:bg-slate-300 active:scale-95"
            >
              {t("scan.photos.ref", { lot: book.photo.lot, n: book.photo.n })}
            </button>
          ) : (
            <span className="inline-flex max-w-full items-center whitespace-nowrap rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-800">
              {t("scan.photos.ref", { lot: book.photo.lot, n: book.photo.n })}
            </span>
          )}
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
        {!field && (
          <p className="line-clamp-2 break-words text-sm font-semibold text-slate-900">
            {loading && !book.fromCatalogue ? t("scanPage.lookingUp") : headline(book, t("scanPage.unknownTitle"))}
          </p>
        )}
        {/* On their own line: a long title that is cut must not hide them. */}
        {(book.autoSelected || book.owned || book.ownedEdition || notFound) && (
          <p className="my-0.5 flex flex-wrap gap-1">
            {book.autoSelected && (
              <span className="rounded-full bg-teal-100 px-1.5 py-0.5 text-[10px] font-bold text-teal-800">
                <span aria-hidden="true">✨ </span>
                <span>{t("scan.shelf.autoSelected")}</span>
              </span>
            )}
            {book.owned && (
              <span className="rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-800">
                {t(statusKey("owned"))}
              </span>
            )}
            {book.ownedEdition && !book.owned && (
              <span className="rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold text-violet-800">
                {t("scan.shelf.ownedEdition")}
              </span>
            )}
            {notFound && (
              <span className="rounded-full bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                {t("scan.notFound")}
              </span>
            )}
          </p>
        )}
        <p className="truncate text-xs text-slate-500">{book.author || (book.isbn ? t("scanPage.isbn", { isbn: book.isbn }) : "")}</p>
        {book.guessedVolume && !field && <p className="text-[11px] text-teal-800">{t("scan.shelf.guessedVolume")}</p>}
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
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onCycleKind(book.id, nextKind)}
            title={t("scanPage.changeTypeTip")}
            aria-label={t("scanPage.changeType", { kind: book.kind, next: nextKind })}
            className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-extrabold text-white ${kindStyles[book.kind]}`}
          >
            {book.kind} ▾
          </button>
          <button
            type="button"
            onClick={() => onReplace(book.id)}
            className="min-h-[44px] whitespace-nowrap rounded-full border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            {t("scan.replace.button")}
          </button>
          {canChange && suggestions > 0 && (
            <button
              type="button"
              aria-expanded={reopened}
              onClick={() => setChanging(reopened ? "" : book.isbn)}
              className="min-h-[32px] whitespace-nowrap rounded-full border border-indigo-200 bg-white px-2.5 text-xs font-semibold text-indigo-700"
            >
              {t("scan.shelf.suggestions", { n: suggestions })} <span aria-hidden="true">{reopened ? "▴" : "▾"}</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex shrink-0 gap-1">
        {variant === "main" ? (
          <>
            <button
              type="button"
              className={
                book.confirmed
                  ? `${iconLayout} border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800`
                  : `${iconButton} text-emerald-600`
              }
              disabled={!canValidate(book)}
              aria-label={t("scanPage.validate")}
              aria-pressed={book.confirmed}
              onClick={() => onConfirm(book.id)}
            >
              ✓
            </button>
            <button
              type="button"
              className={`${iconButton} text-indigo-600`}
              aria-label={t("scanPage.rescanLater")}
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
              aria-label={t("scanPage.lookAgain")}
              disabled={loading}
              onClick={() => onRelookup(book.id)}
            >
              ⟳
            </button>
            <button
              type="button"
              className={`${iconButton} text-emerald-600`}
              aria-label={t("scanPage.moveBack")}
              onClick={() => onMoveBack(book.id)}
            >
              ↩
            </button>
          </>
        )}
        <button
          type="button"
          className={`${iconButton} text-red-600`}
          aria-label={t("scanPage.remove")}
          onClick={() => onRemove(book.id)}
        >
          ✕
        </button>
      </div>
      {(field || reopened) && (
        <div className="w-full min-w-0">
          {choosing && book.askVolume ? (
            // The series is known, not the number: the volumes are the choices, by number.
            <>
              <p className="mt-0.5 text-xs font-semibold text-amber-900">{t("scan.shelf.askVolume")}</p>
              <ul className="mt-1 grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                {[...(book.candidates ?? [])].sort(byVolume).map((candidate) => (
                  <li key={candidate.isbn} className="min-w-0">
                    <button
                      type="button"
                      aria-label={candidate.volume === undefined ? candidate.title : `${candidate.volume} · ${candidate.title}`}
                      onClick={() => pick(candidate.isbn)}
                      className="flex h-full min-h-[44px] w-full min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg border border-slate-200 bg-white p-1 text-center hover:border-indigo-400"
                    >
                      {candidate.volume !== undefined && <span className="text-base font-bold text-slate-900">{candidate.volume}</span>}
                      <span className="line-clamp-2 break-words text-[11px] leading-tight text-slate-600">{candidate.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            (choosing || reopened) && (
              <>
                <p className="mt-0.5 text-xs text-amber-800">{t(reopened ? "scan.shelf.chooseAgain" : "scan.shelf.choose")}</p>
                <ul className="mt-1 space-y-1.5">
                  {book.candidates?.map((candidate) => (
                    <li key={candidate.isbn} className="min-w-0">
                      <button
                        type="button"
                        aria-pressed={reopened ? candidate.isbn === book.isbn : undefined}
                        onClick={() => pick(candidate.isbn)}
                        className={choiceClass(reopened && candidate.isbn === book.isbn)}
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
                      {candidate.editions && candidate.editions.length > 0 && (
                        <div role="group" aria-label={t("scan.shelf.editions")} className="ml-4 mt-1 min-w-0 border-l-2 border-slate-200 pl-2">
                          <p className="text-[11px] font-semibold text-slate-500">{t("scan.shelf.editions")}</p>
                          <ul className="mt-1 space-y-1">
                            {candidate.editions.map((edition) => (
                              <li key={edition.isbn} className="min-w-0">
                                <button
                                  type="button"
                                  aria-pressed={reopened ? edition.isbn === book.isbn : undefined}
                                  onClick={() => pick(edition.isbn)}
                                  className={`${choiceClass(reopened && edition.isbn === book.isbn)} px-2`}
                                >
                                  <span className="break-words text-slate-700">
                                    {[edition.publisher, edition.year, edition.isbn].filter(Boolean).join(" · ")}
                                  </span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )
          )}
          <form
            className="mt-1 flex gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (text.trim()) onSearch(book.id, text.trim());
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
