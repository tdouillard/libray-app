import { useI18n } from "../i18n/I18nContext";
import type { PhotoRef, PhotoStatus, ScanPhoto } from "../services/scanStore";

interface ScanPhotosPanelProps {
  /** The photos of this scan, as kept on this device (without their files). */
  photos: ScanPhoto[];
  /** The photos being read right now: they are not finished, but they are not lost either. */
  busyIds: string[];
  /** Books in the list that come from each photo, by photo id. */
  books: Record<string, number>;
  /** This browser cannot keep the photos: a reload would lose them. */
  notKept: boolean;
  onShow: (photo: PhotoRef) => void;
  onResume: (ids: string[]) => void;
  onRemove: (ids: string[]) => void;
}

/** Colour and text: the status is always written, colour alone must not carry the meaning. */
const STATUS_TONE: Record<PhotoStatus, string> = {
  pending: "bg-amber-100 text-amber-900",
  done: "bg-emerald-100 text-emerald-800",
  stopped: "bg-zinc-200 text-zinc-700",
  failed: "bg-red-100 text-red-800",
};

const iconButton =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-sm text-red-600 transition hover:bg-slate-50 active:scale-95";

/** The photos of the scan, by lot, with what became of each one. Photos not finished are asked about at once. */
export function ScanPhotosPanel({ photos, busyIds, books, notKept, onShow, onResume, onRemove }: ScanPhotosPanelProps) {
  const { t } = useI18n();
  if (photos.length === 0 && !notKept) return null;

  const busy = new Set(busyIds);
  // Cut short by a reload: pending, and not being read by this page.
  const unfinished = photos.filter((photo) => photo.status === "pending" && !busy.has(photo.id));
  const finished = photos.filter((photo) => photo.status === "done" && !busy.has(photo.id));

  // The newest lot first, and the photos of a lot by number.
  const lots = [...new Set(photos.map((photo) => photo.lot))].sort((a, b) => b - a);
  const byLot = (lot: number) => photos.filter((photo) => photo.lot === lot).sort((a, b) => a.n - b.n);

  return (
    <div className="mb-3 min-w-0 space-y-2">
      {unfinished.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="min-w-0 flex-1 break-words">{t("scan.photos.resumeAsk", { n: unfinished.length })}</p>
          <button
            type="button"
            onClick={() => onResume(unfinished.map((photo) => photo.id))}
            className="min-h-[44px] rounded-xl bg-indigo-600 px-3 text-sm font-semibold text-white transition hover:bg-indigo-700 active:scale-95"
          >
            {t("scan.photos.resume", { n: unfinished.length })}
          </button>
        </div>
      )}

      {notKept && <p className="text-xs text-amber-800">{t("scan.photos.notKept")}</p>}

      {photos.length > 0 && (
        <details className="min-w-0 rounded-2xl border border-slate-200 bg-white p-2">
          <summary className="cursor-pointer text-sm font-semibold text-indigo-700">
            {t("scan.photos.title", { n: photos.length })}
          </summary>
          {finished.length > 0 && (
            <button
              type="button"
              onClick={() => onRemove(finished.map((photo) => photo.id))}
              className="mt-2 min-h-[36px] rounded-full border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              {t("scan.photos.removeDone")}
            </button>
          )}
          {/* Its own scroll box: 35 photos must not push the page down or sideways. */}
          <div className="mt-2 max-h-[50vh] min-w-0 space-y-3 overflow-y-auto overflow-x-hidden pr-1">
            {lots.map((lot) => {
              const members = byLot(lot);
              const done = members.filter((photo) => photo.status === "done").length;
              return (
                <section key={lot} className="min-w-0">
                  <p className="mb-1 text-xs font-bold text-slate-700">{t("scan.photos.lot", { lot, done, total: members.length })}</p>
                  <ul className="space-y-1.5">
                    {members.map((photo) => {
                      const isBusy = busy.has(photo.id);
                      const status: PhotoStatus | "busy" = isBusy ? "busy" : photo.status;
                      return (
                        <li key={photo.id} className="flex min-w-0 items-center gap-2 rounded-xl border border-slate-100 bg-white p-1.5">
                          <button
                            type="button"
                            aria-label={t("scan.photos.show", { lot: photo.lot, n: photo.n })}
                            onClick={() => onShow(photo)}
                            className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left"
                          >
                            {photo.thumb ? (
                              <img src={photo.thumb} alt="" className="h-12 w-10 shrink-0 rounded object-cover" />
                            ) : (
                              <span aria-hidden="true" className="h-12 w-10 shrink-0 rounded bg-slate-200" />
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-semibold text-slate-900">
                                {t("scan.photos.ref", { lot: photo.lot, n: photo.n })}
                              </span>
                              <span className="block truncate text-[11px] text-slate-600" title={photo.name}>
                                {photo.name}
                              </span>
                              <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-slate-600">
                                <span
                                  className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                                    isBusy ? "bg-sky-100 text-sky-800" : STATUS_TONE[photo.status]
                                  }`}
                                >
                                  {t(`scan.photos.status.${status}`)}
                                </span>
                                <span>{t("scan.photos.books", { n: books[photo.id] ?? 0 })}</span>
                              </span>
                            </span>
                          </button>
                          {!isBusy && (
                            <div className="flex shrink-0 flex-col items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onResume([photo.id])}
                                className="min-h-[32px] whitespace-nowrap rounded-lg border border-indigo-200 bg-white px-2 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-50"
                              >
                                {t("scan.photos.again")}
                              </button>
                              <button
                                type="button"
                                aria-label={t("scan.photos.remove", { n: photo.n, lot: photo.lot })}
                                onClick={() => onRemove([photo.id])}
                                className={iconButton}
                              >
                                ✕
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}
