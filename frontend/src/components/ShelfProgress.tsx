import { useEffect, useRef } from "react";
import { useI18n } from "../i18n/I18nContext";
import type { ShelfItemStatus, ShelfScanState } from "../services/shelfScan";
import { SpineImage } from "./SpineImage";

/* After the user touches the spine list, it stops following the reader for this long. */
const USER_PAUSE_MS = 5000;

interface ShelfProgressProps {
  state: ShelfScanState;
  /** Which reader works on the photo: it decides what the "preparing" state says. */
  reader: "ai" | "device";
  /** Which photo of several is being read ("Photo 2/3"), when there are several. */
  photo?: string;
  /** Waiting for its turn to be read: compact, nothing is known about its spines yet. */
  queued?: boolean;
  /** The spine list is folded even while running (another photo is being read). */
  folded?: boolean;
  onStop: () => void;
  onClose: () => void;
}

/** Colour and icon, but the status is also written: colour alone must not carry the meaning. */
const STATUS_STYLE: Record<ShelfItemStatus, { icon: string; tone: string }> = {
  waiting: { icon: "…", tone: "bg-slate-100 text-slate-700" },
  reading: { icon: "📖", tone: "bg-sky-100 text-sky-800" },
  unclear: { icon: "?", tone: "bg-slate-100 text-slate-700" },
  searching: { icon: "🔎", tone: "bg-indigo-100 text-indigo-800" },
  found: { icon: "✔", tone: "bg-emerald-100 text-emerald-800" },
  likely: { icon: "✨", tone: "bg-teal-100 text-teal-800" },
  choose: { icon: "?", tone: "bg-amber-100 text-amber-900" },
  notFound: { icon: "✖", tone: "bg-rose-100 text-rose-800" },
  error: { icon: "⟳", tone: "bg-orange-100 text-orange-900" },
  duplicate: { icon: "=", tone: "bg-violet-100 text-violet-800" },
  stopped: { icon: "⏹", tone: "bg-zinc-200 text-zinc-700" },
};

/** Panel of a shelf photo scan: what is read and searched, spine by spine. It stays until the user closes it. */
export function ShelfProgress({ state, reader, photo, queued = false, folded = false, onStop, onClose }: ShelfProgressProps) {
  const { t } = useI18n();
  const over = state.phase === "done" || state.phase === "stopped";
  const preparing = state.phase === "preparing";
  // A queued photo has nothing to show yet: no bar, no spine list.
  const waiting = queued && !over;
  // With several photos, the name of the panel says which one it is.
  const named = (label: string) => (photo ? `${label} ${photo}` : undefined);
  // Only the download of the models has a known size: the other stages show an indeterminate bar.
  const download = preparing && state.stage?.step === "download" ? state.stage.percent : undefined;

  // Reading and searching count for half of the bar each.
  const share = state.total === 0 ? 0 : (state.read + state.searched) / (2 * state.total);
  const percent = state.phase === "done" ? 100 : Math.round(share * 100);

  const note =
    download !== undefined
      ? t("scan.progress.downloading", { percent: download })
      : state.stage?.step === "search"
        ? t("scan.progress.looking")
        : t(reader === "ai" ? "scan.progress.preparingAi" : "scan.progress.preparingDevice");

  // Counts of zero say nothing, except when no book was found.
  const parts = [
    t("scan.progress.partFound", { n: state.found }),
    state.likely > 0 && t("scan.progress.partLikely", { n: state.likely }),
    state.choose > 0 && t("scan.progress.partChoose", { n: state.choose }),
    state.notFound > 0 && t("scan.progress.partNotFound", { n: state.notFound }),
    state.errors > 0 && t("scan.progress.partError", { n: state.errors }),
    state.duplicate > 0 && t("scan.progress.partDuplicate", { n: state.duplicate }),
    state.ignored > 0 && t("scan.progress.partIgnored", { n: state.ignored }),
  ].filter(Boolean);

  // The list follows the spine being read, in its own scroll box (never the page), unless the user is using it.
  const listRef = useRef<HTMLUListElement>(null);
  const touchedAt = useRef(0);
  const autoTop = useRef(0);
  const running = !preparing && !over;
  useEffect(() => {
    const list = listRef.current;
    if (!list || !running || Date.now() - touchedAt.current < USER_PAUSE_MS) return;
    const reading = list.querySelector<HTMLElement>('[data-status="reading"]');
    if (!reading) return;
    list.scrollTop = reading.offsetTop;
    // The browser may clamp the value: remember what it really is, so this is not taken for the user.
    autoTop.current = list.scrollTop;
  }, [state.items, running]);
  const userScrolled = () => {
    touchedAt.current = Date.now();
  };
  const onListScroll = () => {
    const list = listRef.current;
    if (list && Math.abs(list.scrollTop - autoTop.current) > 2) userScrolled();
  };

  const list = (
    <ul
      ref={listRef}
      onScroll={onListScroll}
      onPointerDown={userScrolled}
      onWheel={userScrolled}
      className="relative mt-2 max-h-[40vh] space-y-1.5 overflow-y-auto overflow-x-hidden pr-1"
    >
      {state.items.map((item) => {
        const style = STATUS_STYLE[item.status];
        return (
          <li
            key={item.id}
            data-status={item.status}
            className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-slate-100 bg-white p-1.5"
          >
            {/* A spine is long and thin: it needs the whole width to be readable on a phone. */}
            <div className="w-full">{item.image && <SpineImage src={item.image} />}</div>
            <p className="min-w-0 flex-1 break-words text-sm text-slate-900">{item.text || "…"}</p>
            <span
              className={`inline-flex max-w-[6.5rem] shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-center text-[11px] font-bold leading-tight ${style.tone}`}
            >
              <span aria-hidden="true">{style.icon}</span>
              <span>{t(`scan.progress.status.${item.status}`)}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );

  return (
    <section
      aria-label={named(t("scan.progress.panel")) ?? t("scan.progress.panel")}
      className="min-w-0 overflow-hidden rounded-3xl border border-indigo-200 bg-white p-3"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {photo && <p className="text-[11px] font-bold uppercase tracking-wide text-indigo-700">{photo}</p>}
          {/* One line at 360 px: the counts are short, and anything longer is cut rather than wrapped. */}
          <p className="truncate text-sm font-semibold text-slate-900">
            {waiting
              ? t("scan.progress.queued")
              : preparing
                ? t("scan.progress.reading")
                : t("scan.progress.title", { read: state.read, total: state.total, found: state.found + state.likely })}
          </p>
        </div>
        {over ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={named(t("scan.progress.close"))}
            className="shrink-0 rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {t("scan.progress.close")}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStop}
            aria-label={named(t("scan.progress.stop"))}
            className="shrink-0 rounded-xl bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-700"
          >
            ⏹ {t("scan.progress.stop")}
          </button>
        )}
      </div>

      {!waiting && (preparing && download === undefined ? (
        <div
          role="progressbar"
          aria-label={t("scan.progress.label")}
          className="relative mt-2 h-2 overflow-hidden rounded-full bg-slate-200"
        >
          <div className="absolute inset-y-0 w-1/3 animate-pulse rounded-full bg-indigo-400" />
        </div>
      ) : (
        <div
          role="progressbar"
          aria-label={t("scan.progress.label")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={download ?? percent}
          className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"
        >
          <div className="h-full rounded-full bg-indigo-600 transition-[width] duration-300" style={{ width: `${download ?? percent}%` }} />
        </div>
      ))}

      {preparing && !waiting && <p className="mt-2 break-words text-xs text-slate-600">{note}</p>}

      {/* The only live region of the panel: the rows change too often to be read aloud one by one. */}
      <p role="status" aria-live="polite" className="mt-2 break-words text-xs font-semibold text-slate-700 empty:mt-0">
        {over && t(state.phase === "done" ? "scan.progress.summaryDone" : "scan.progress.summaryStopped", { parts: parts.join(", ") })}
      </p>

      {/* Once the scan is over, or while another photo is read, the list is folded: the books to validate come right under this panel. */}
      {!preparing &&
        !waiting &&
        (over || folded ? (
          <details className="mt-2">
            <summary className="cursor-pointer text-xs font-semibold text-indigo-700">
              {state.total === 1 ? t("scan.progress.showOneSpine") : t("scan.progress.showSpines", { count: state.total })}
            </summary>
            {list}
          </details>
        ) : (
          list
        ))}
    </section>
  );
}
