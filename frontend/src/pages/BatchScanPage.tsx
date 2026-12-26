import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ScannedBookRow } from "../components/ScannedBookRow";
import { isSavable, toBooks, useScanBatch } from "../hooks/useScanBatch";
import { useBarcodeScanner } from "../hooks/useBarcodeScanner";
import { useWakeLock } from "../hooks/useWakeLock";
import { useLibraryData } from "../hooks/useLibraryData";
import { useAuth } from "../auth/AuthContext";
import { useI18n } from "../i18n/I18nContext";
import { normalizeIsbn } from "../services/isbn";
import { prepareShelfReader } from "../services/shelfDeviceReader";
import { titledCount, useShelfQueue } from "../hooks/useShelfQueue";
import { AI_READING_AVAILABLE, useAiSettings } from "../aiSettings";
import { ShelfProgress } from "../components/ShelfProgress";
import { logError } from "../services/errorLogs";
import { logScanFailure } from "../services/scanLogs";
import { BOOK_KINDS, type BookKind } from "../types";

const kindLabels: Record<BookKind, string> = { Book: "📖 Book", BD: "🎨 BD", Manga: "🈶 Manga" };
const kindActive: Record<BookKind, string> = {
  Book: "bg-sky-700 text-white",
  BD: "bg-amber-700 text-white",
  Manga: "bg-pink-700 text-white",
};
const TOAST_MS = 5000;

function beep() {
  try {
    const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.08);
    osc.onended = () => void ctx.close();
  } catch {
    /* audio feedback is a nicety */
  }
}

interface Toast {
  message: string;
  undo?: () => void;
}

export function BatchScanPage() {
  const { books, addBooks } = useLibraryData();
  // The library books: a book in another edition of one already owned is flagged.
  const batch = useScanBatch(books);
  const { isAdmin } = useAuth();
  const { t } = useI18n();

  const videoRef = useRef<HTMLVideoElement>(null);
  const [kind, setKind] = useState<BookKind>("Book");
  const kindRef = useRef(kind);
  kindRef.current = kind;

  const [tab, setTab] = useState<"main" | "rescan">("main");
  const [flash, setFlash] = useState(false);
  const [manualIsbn, setManualIsbn] = useState("");
  const [showManual, setShowManual] = useState(false);
  const [message, setMessage] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const toastTimer = useRef<number>();
  const shelfInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const ai = useAiSettings();
  const aiOn = AI_READING_AVAILABLE && ai.enabled && ai.consent;

  const showToast = useCallback((next: Toast) => {
    window.clearTimeout(toastTimer.current);
    setToast(next);
    toastTimer.current = window.setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const shelf = useShelfQueue({
    addDetected: (spine, shelfKind, match) => batch.addDetected(spine, shelfKind, match),
    onIdle: (totals, count) => {
      // On a phone the list to validate is the one to look at once the photos are done.
      setTab("main");
      if (totals.added + totals.likely + totals.choose + totals.unmatched + totals.duplicate === 0) return;
      beep();
      // One photo: the panel above the list already says it.
      if (count > 1) showToast({ message: t("scan.shelf.done", totals) });
    },
  });
  const busy = shelf.busy;
  const panelsOpen = shelf.photos.length > 0;
  // On a phone the camera column is hidden while the panels are shown: bring them to the top when they first open.
  useEffect(() => {
    if (panelsOpen) progressRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [panelsOpen]);
  useWakeLock(busy);

  const handleIsbn = useCallback(
    (isbn: string) => {
      const result = batch.add(isbn, kindRef.current);
      if (result === "added") {
        setMessage("");
        setFlash(true);
        window.setTimeout(() => setFlash(false), 300);
        navigator.vibrate?.(50);
        beep();
      } else if (result === "duplicate") {
        setMessage(`Already in this batch (${isbn})`);
      }
    },
    [batch]
  );

  // Paused until the shelf photos are done: looking for barcodes takes the processor time the reading needs.
  const scanner = useBarcodeScanner({ videoRef, active: !busy, continuous: true, onIsbn: handleIsbn });

  const handleManual = (event: React.FormEvent) => {
    event.preventDefault();
    if (!normalizeIsbn(manualIsbn)) {
      setMessage("This is not a valid ISBN (check the digits printed under the barcode).");
      logScanFailure({ isbn: manualIsbn.trim(), kind: kindRef.current, reason: "invalid" });
      return;
    }
    handleIsbn(manualIsbn);
    setManualIsbn("");
  };

  /** The reader is downloaded while the user takes the photo: less to wait for afterwards. */
  const pickPhoto = (input: HTMLInputElement | null) => {
    if (!aiOn) prepareShelfReader();
    input?.click();
  };

  const takePhotos = (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    // Cleared at once, so that the same file can be picked again.
    input.value = "";
    if (files.length === 0) return;
    setMessage("");
    shelf.enqueue(files, { kind: kindRef.current, useAi: aiOn });
  };

  // The shown photo is the one being read, or else the last one that is searching.
  const focus = shelf.photos.find((photo) => photo.reading) ?? [...shelf.photos].reverse().find((photo) => !photo.over && !photo.queued);

  const handleRemove = (id: string) => {
    const undo = batch.remove(id);
    showToast({ message: "Book removed", undo });
  };

  const savableMain = batch.main.filter(isSavable);
  const savableRescan = batch.rescan.filter(isSavable);
  // The books the app picked for the user, among those to save: they are checked before saving.
  const autoMain = savableMain.filter((b) => b.autoSelected);
  const mainRef = useRef<HTMLElement>(null);
  const pendingLookups = [...batch.main, ...batch.rescan].filter((b) => b.status === "loading").length;

  const save = async (items: typeof savableMain) => {
    if (items.length === 0 || saving) return;
    setSaving(true);
    setSaveError("");
    try {
      await addBooks(toBooks(items));
      batch.removeMany(items.map((b) => b.id));
      const counts = items.reduce<Record<string, number>>((acc, b) => {
        acc[b.kind] = (acc[b.kind] ?? 0) + 1;
        return acc;
      }, {});
      const detail = Object.entries(counts)
        .map(([k, n]) => `${n} ${k}`)
        .join(", ");
      showToast({ message: `✔ ${items.length} added to your library (${detail})` });
    } catch (error) {
      console.error(error);
      logError("save-books", error, { books: items.length });
      setSaveError(error instanceof Error ? error.message : "Could not save the books. Your list is kept, try again.");
    } finally {
      setSaving(false);
    }
  };

  /** Shows the list to review, and goes to the first book the app picked for the user. */
  const showAuto = () => {
    setTab("main");
    // On a phone the list is hidden while the rescan tab is open: it is shown first, then scrolled to.
    window.setTimeout(() => {
      mainRef.current?.querySelector<HTMLElement>('[data-auto-selected="true"]')?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    }, 0);
  };

  const message_ = message || scanner.error;
  const rowProps = {
    onCycleKind: batch.setKind,
    onConfirm: batch.toggleConfirmed,
    onRescan: batch.moveToRescan,
    onMoveBack: batch.moveBack,
    onRelookup: batch.relookup,
    onRemove: handleRemove,
    onChoose: (id: string, isbn: string) => {
      setMessage(batch.chooseCandidate(id, isbn) ? "" : t("scan.shelf.alreadyInBatch"));
    },
    onSearchText: (id: string, text: string) => void batch.searchText(id, text),
  };

  const renderList = (variant: "main" | "rescan") => {
    const list = variant === "main" ? batch.main : batch.rescan;
    if (list.length === 0) {
      return (
        <p className="p-6 text-center text-sm text-slate-400">
          {variant === "main"
            ? "Scan a barcode: books appear here instantly."
            : "Books you flag with ↻ wait here for a second look."}
        </p>
      );
    }
    return (
      <ul className="space-y-2">
        {list.map((book) => (
          <ScannedBookRow key={book.id} book={book} variant={variant} showDiagnostics={isAdmin} {...rowProps} />
        ))}
      </ul>
    );
  };

  const tabClass = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2 text-sm font-semibold transition ${
      active ? "bg-indigo-600 text-white" : "text-slate-600"
    }`;

  return (
    <div className="w-full max-w-full overflow-x-hidden pb-24 lg:overflow-x-visible">
      {/* Outside the camera column: on a phone that column is hidden while the panels are shown, and the pickers must stay usable. */}
      <input
        ref={shelfInput}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        hidden
        data-testid="shelf-file-input"
        onChange={(e) => takePhotos(e.currentTarget)}
      />
      <input
        ref={galleryInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-testid="shelf-gallery-input"
        onChange={(e) => takePhotos(e.currentTarget)}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start">
        {/* On a phone the camera would push the progress of a shelf photo off the screen: the column is hidden, the video stays mounted. */}
        <div
          className={`sticky top-0 z-10 -mx-4 min-w-0 bg-slate-100 px-4 pb-2 pt-1 sm:mx-0 sm:px-0 lg:top-4 ${panelsOpen ? "hidden lg:block" : ""}`}
        >
          <div className="relative h-56 overflow-hidden rounded-3xl bg-slate-900 sm:h-64">
            <video ref={videoRef} className="h-full w-full object-cover" playsInline muted autoPlay />
            <div
              className={`pointer-events-none absolute inset-x-[8%] top-1/2 h-24 -translate-y-1/2 rounded-xl border-2 transition ${
                flash ? "border-emerald-400 shadow-[0_0_0_999px_rgba(34,197,94,0.2)]" : "border-white/70"
              }`}
            />
            {scanner.isStarting && (
              <p className="absolute inset-0 flex items-center justify-center text-sm text-white/80">Starting camera…</p>
            )}
            <span className="absolute left-3 top-3 rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold text-white">
              ● LIVE
            </span>
            <span className="absolute right-3 top-3 rounded-full bg-white px-2.5 py-0.5 text-xs font-bold text-slate-900">
              {batch.main.length + batch.rescan.length} scanned
            </span>
            <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-t from-black/70 to-transparent p-2 sm:p-3">
              {scanner.torchAvailable ? (
                <button
                  type="button"
                  onClick={() => void scanner.toggleTorch()}
                  className="rounded-full border border-white/40 bg-white/10 px-3 py-1.5 text-xs text-white sm:text-sm"
                >
                  {scanner.torchOn ? "🔦 Off" : "🔦 Light"}
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={scanner.restart}
                  className="whitespace-nowrap rounded-full border border-white/40 bg-white/10 px-3 py-1.5 text-xs text-white sm:text-sm"
                >
                  Restart
                </button>
                <button
                  type="button"
                  onClick={() => setShowManual((v) => !v)}
                  className="whitespace-nowrap rounded-full border border-white/40 bg-white/10 px-3 py-1.5 text-xs text-white sm:text-sm"
                >
                  ⌨ Type ISBN
                </button>
              </div>
            </div>
          </div>

          {showManual && (
            <form className="mt-2 flex gap-2" onSubmit={handleManual}>
              <input
                value={manualIsbn}
                onChange={(e) => setManualIsbn(e.target.value)}
                inputMode="numeric"
                placeholder="978 2 344 05948 7"
                aria-label="ISBN typed manually"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-400"
              />
              <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
                Add
              </button>
            </form>
          )}

          <div className="mt-2">
            <div className="flex gap-2">
              <button
                type="button"
                title={t("scan.shelf.hint")}
                onClick={() => pickPhoto(shelfInput.current)}
                className="min-w-0 flex-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-3 text-sm font-semibold text-indigo-800"
              >
                📷 {t("scan.shelf.button")}
              </button>
              <button
                type="button"
                onClick={() => pickPhoto(galleryInput.current)}
                className="shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-semibold text-slate-700"
              >
                🖼 {t("scan.shelf.gallery")}
              </button>
            </div>
            <p className="mt-1 px-1 text-xs text-slate-500">{t("scan.shelf.tip")}</p>
            {/* AI reading is turned on in the settings only; when it is on, say that the photo leaves the device. */}
            {aiOn && (
              <p className="mt-1 px-1 text-xs text-slate-600">
                {t("ai.sent")}{" "}
                <Link to="/settings" className="font-semibold text-indigo-700 underline">
                  {t("ai.settingsLink")}
                </Link>
              </p>
            )}
          </div>

          {/* While the panels are shown, the message is shown above them instead (this column is hidden on a phone). */}
          {!panelsOpen && (message_ || scanner.hint) && (
            <p className={`mt-2 text-sm ${message_ ? "text-red-600" : "text-slate-500"}`}>{message_ || scanner.hint}</p>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-white p-1">
            <span className="basis-full px-2 text-xs font-semibold text-slate-500 sm:basis-auto lg:basis-full">New scans:</span>
            {BOOK_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={`min-w-0 flex-1 whitespace-nowrap rounded-xl px-1 py-2 text-xs font-bold transition sm:px-2 sm:text-sm ${
                  kind === k ? kindActive[k] : "text-slate-600"
                }`}
              >
                {kindLabels[k]}
              </button>
            ))}
            <button
              type="button"
              title="Set every book in both lists to the selected type"
              onClick={() => {
                batch.setAllKinds(kind);
                showToast({ message: `All set to ${kind}` });
              }}
              className="whitespace-nowrap rounded-xl border border-dashed border-slate-400 bg-slate-50 px-2 py-2 text-xs text-slate-700"
            >
              Apply to all
            </button>
          </div>
        </div>

        <div className="min-w-0">
          {panelsOpen && (
            <div ref={progressRef} className="mb-3 scroll-mt-20">
              {/* On a phone the camera column is hidden now: the same pickers are here, above the panels. */}
              <div className="mb-2 flex gap-2 lg:hidden">
                <button
                  type="button"
                  onClick={() => pickPhoto(shelfInput.current)}
                  className="min-w-0 flex-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-800"
                >
                  📷 {t("scan.progress.addPhoto")}
                </button>
                <button
                  type="button"
                  onClick={() => pickPhoto(galleryInput.current)}
                  className="shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700"
                >
                  🖼 {t("scan.shelf.gallery")}
                </button>
              </div>
              {message_ && <p className="mb-2 break-words text-sm text-red-600">{message_}</p>}
              {shelf.photos.map((photo) => (
                <div key={photo.id} className="mb-3 min-w-0">
                  {/* Said once, with its panel: when the panel is closed, its message goes with it. */}
                  {photo.notice && <p className="mb-2 break-words text-sm text-red-600">{photo.notice}</p>}
                  {/* A hint, not an error: amber. Under the notice, so both can be said. */}
                  {photo.advice && (
                    <p className="mb-2 break-words text-sm text-amber-700">
                      {t(photo.advice === "blurry" ? "scan.quality.blurry" : "scan.quality.tooMany", { read: titledCount(photo.state), total: photo.state.total })}
                    </p>
                  )}
                  {photo.error && <p className="mb-2 break-words text-sm text-red-600">{photo.error}</p>}
                  <ShelfProgress
                    state={photo.state}
                    reader={photo.reader}
                    photo={shelf.total > 1 ? t("scan.progress.photo", { n: photo.n, total: shelf.total }) : undefined}
                    queued={photo.queued}
                    folded={photo.id !== focus?.id}
                    onStop={() => shelf.stop(photo.id)}
                    onClose={() => shelf.close(photo.id)}
                  />
                </div>
              ))}
            </div>
          )}
          <div className="flex rounded-full border border-slate-200 bg-white p-1 lg:hidden" role="tablist">
            <button type="button" role="tab" aria-selected={tab === "main"} className={tabClass(tab === "main")} onClick={() => setTab("main")}>
              To review ({batch.main.length})
            </button>
            <button type="button" role="tab" aria-selected={tab === "rescan"} className={tabClass(tab === "rescan")} onClick={() => setTab("rescan")}>
              Rescan ({batch.rescan.length})
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 lg:mt-0 lg:grid-cols-2">
            <section ref={mainRef} className={`rounded-3xl border border-slate-200 bg-white p-3 ${tab === "main" ? "" : "hidden lg:block"}`}>
              <h2 className="mb-2 px-2 text-xs font-bold uppercase tracking-widest text-slate-500">
                To review ({batch.main.length})
              </h2>
              {renderList("main")}
            </section>

            <section className={`rounded-3xl border border-slate-200 bg-white p-3 ${tab === "rescan" ? "" : "hidden lg:block"}`}>
              <h2 className="mb-2 px-2 text-xs font-bold uppercase tracking-widest text-slate-500">
                Rescan ({batch.rescan.length})
              </h2>
              {renderList("rescan")}
              {savableRescan.length > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void save(savableRescan)}
                  className="mt-3 w-full rounded-xl border border-slate-300 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  Add these {savableRescan.length} to library
                </button>
              )}
            </section>
          </div>
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white px-4 py-3">
        <div className="mx-auto flex max-w-xl flex-col items-center gap-1">
          {saveError && (
            <p className="text-sm text-red-600" role="alert">
              {saveError}
            </p>
          )}
          {autoMain.length > 0 && (
            <button type="button" onClick={showAuto} className="text-xs font-semibold text-teal-800 underline">
              {t("scan.shelf.autoNotice", { n: autoMain.length })}
            </button>
          )}
          <button
            type="button"
            disabled={savableMain.length === 0 || saving}
            onClick={() => void save(savableMain)}
            className="w-full rounded-2xl bg-slate-900 py-3 text-base font-bold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving
              ? "Saving…"
              : saveError
                ? `Retry: add ${savableMain.length} book${savableMain.length === 1 ? "" : "s"} to library`
                : `Add ${savableMain.length} book${savableMain.length === 1 ? "" : "s"} to library`}
          </button>
          {pendingLookups > 0 && <p className="text-xs text-slate-500">{pendingLookups} lookup(s) in progress…</p>}
        </div>
      </div>

      {toast && (
        <div
          className="fixed bottom-24 left-1/2 z-30 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl bg-slate-900 px-4 py-2.5 text-sm text-white shadow-lg"
          role="status"
        >
          <span>{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              className="font-semibold text-indigo-300"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
            >
              Undo
            </button>
          )}
          {toast.message.startsWith("✔") && (
            <Link to="/" className="font-semibold text-indigo-300">
              View library
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
