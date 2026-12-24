import { useI18n } from "../i18n/I18nContext";
import type { ShelfItemStatus, ShelfScanState } from "../services/shelfScan";
import { SpineImage } from "./SpineImage";

interface ShelfProgressProps {
  state: ShelfScanState;
  /** Which reader works on the photo: it decides what the "preparing" state says. */
  reader: "ai" | "device";
  /** Which photo of several is being read ("Photo 2/3"), when there are several. */
  photo?: string;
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
  choose: { icon: "?", tone: "bg-amber-100 text-amber-900" },
  notFound: { icon: "✖", tone: "bg-rose-100 text-rose-800" },
  duplicate: { icon: "=", tone: "bg-violet-100 text-violet-800" },
  stopped: { icon: "⏹", tone: "bg-zinc-200 text-zinc-700" },
};

/** Panel of a shelf photo scan: what is read and searched, spine by spine. It stays until the user closes it. */
export function ShelfProgress({ state, reader, photo, onStop, onClose }: ShelfProgressProps) {
  const { t } = useI18n();
  const over = state.phase === "done" || state.phase === "stopped";
  const preparing = state.phase === "preparing";

  // Reading and searching count for half of the bar each.
  const share = state.total === 0 ? 0 : (state.read + state.searched) / (2 * state.total);
  const percent = state.phase === "done" ? 100 : Math.round(share * 100);

  const summary = {
    found: state.found,
    choose: state.choose,
    notFound: state.notFound,
    duplicate: state.duplicate,
    ignored: state.ignored,
  };

  return (
    <section aria-label={t("scan.progress.panel")} className="min-w-0 overflow-hidden rounded-3xl border border-indigo-200 bg-white p-3">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {photo && <p className="text-[11px] font-bold uppercase tracking-wide text-indigo-700">{photo}</p>}
          <p className="break-words text-sm font-semibold text-slate-900">
            {t("scan.progress.title", { read: state.read, searched: state.searched, total: state.total, found: state.found })}
          </p>
        </div>
        {over ? (
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {t("scan.progress.close")}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStop}
            className="shrink-0 rounded-xl bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-700"
          >
            ⏹ {t("scan.progress.stop")}
          </button>
        )}
      </div>

      {preparing ? (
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
          aria-valuenow={percent}
          className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"
        >
          <div className="h-full rounded-full bg-indigo-600 transition-[width] duration-300" style={{ width: `${percent}%` }} />
        </div>
      )}

      {preparing && (
        <p className="mt-2 break-words text-xs text-slate-600">
          {reader === "ai" ? t("scan.progress.preparingAi") : t("scan.progress.preparingDevice")}
        </p>
      )}

      {!preparing && (
        <ul className="mt-3 max-h-[40vh] space-y-1.5 overflow-y-auto overflow-x-hidden pr-1">
          {state.items.map((item) => {
            const style = STATUS_STYLE[item.status];
            return (
              <li key={item.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-slate-100 bg-white p-1.5">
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
      )}

      {/* The only live region of the panel: the rows change too often to be read aloud one by one. */}
      <p role="status" aria-live="polite" className="mt-2 break-words text-xs font-semibold text-slate-700">
        {over && t(state.phase === "done" ? "scan.progress.summaryDone" : "scan.progress.summaryStopped", summary)}
      </p>
    </section>
  );
}
