import { useState } from "react";
import { getLocale } from "../../i18n";
import { useI18n } from "../../i18n/I18nContext";
import type { ActivityEvent } from "../../collections/types";
import { GROUPING_LABEL, relativeTime } from "./indexHelpers";

export interface ActivityPanelProps {
  events: ActivityEvent[];
  onClear: () => void;
}

function eventText(
  event: ActivityEvent,
  t: ReturnType<typeof useI18n>["t"],
  grouping: string
): string {
  if (event.kind === "created") return t("collections.index.activityCreated", { name: event.name, grouping });
  if (event.kind === "removed") return t("collections.index.activityRemoved", { name: event.name, grouping });
  const delta = event.delta ?? 0;
  return t("collections.index.activityUpdated", {
    name: event.name,
    grouping,
    delta: delta > 0 ? `+${delta}` : String(delta),
  });
}

/** Collapsible feed of what changed in the automatic collections. */
export function ActivityPanel({ events, onClear }: ActivityPanelProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(true);
  const now = Date.now();
  const locale = getLocale();

  return (
    <section className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
      <div className="flex items-center justify-between gap-3 px-5 py-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="collections-activity-list"
          onClick={() => setOpen((current) => !current)}
          className="flex items-center gap-2 font-semibold text-slate-900"
        >
          <span aria-hidden="true" className="text-slate-400">
            {open ? "▾" : "▸"}
          </span>
          {t("collections.index.activityTitle")}
        </button>
        {events.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="rounded-full px-3 py-1 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
          >
            {t("collections.index.activityClear")}
          </button>
        )}
      </div>

      {open && (
        <div id="collections-activity-list" className="max-h-96 overflow-y-auto border-t border-slate-100 px-5 py-4">
          {events.length === 0 ? (
            <p className="text-sm text-slate-500">{t("collections.index.activityEmpty")}</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {events.map((event) => {
                const grouping = t(GROUPING_LABEL[event.grouping]);
                return (
                  <li key={event.id} className="flex items-start justify-between gap-4">
                    <span className="text-slate-700">{eventText(event, t, grouping)}</span>
                    <time dateTime={new Date(event.at).toISOString()} className="shrink-0 text-xs text-slate-400">
                      {relativeTime(event.at, now, locale)}
                    </time>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
