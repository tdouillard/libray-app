import { useI18n } from "../../i18n/I18nContext";
import type { SourceRecord } from "../../services/sources/types";
import { safeCover } from "./sourceDraft";

const SHOWN = 5;

/* The books an answer was read as, at most five. Covers are only loaded from https, without the referrer. */
export function SourceRecords({ records }: { records: SourceRecord[] }) {
  const { t } = useI18n();
  if (records.length === 0) return <p className="text-sm text-slate-500">{t("sources.nothingRead")}</p>;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-slate-700">{t("sources.read", { count: records.length })}</p>
      <ul className="space-y-2">
        {records.slice(0, SHOWN).map((record, index) => {
          const title = record.title ?? record.series ?? record.isbn ?? "";
          const cover = safeCover(record.cover);
          const details = [
            record.volumes !== undefined && t("sources.volumes", { count: record.volumes }),
            record.series && record.series !== title && (record.volume !== undefined ? `${record.series} · ${t("sources.volume", { volume: record.volume })}` : record.series),
            record.authors?.join(", "),
            record.publisher,
            record.year,
          ].filter(Boolean);
          return (
            <li key={index} className="flex min-w-0 gap-2 rounded-lg bg-slate-50 p-2 text-sm">
              {cover && (
                <img
                  src={cover}
                  alt={t("sources.coverOf", { title })}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className="h-16 w-11 shrink-0 rounded object-cover"
                />
              )}
              <div className="min-w-0 break-words">
                <p className="font-medium text-slate-900">{title}</p>
                {details.map((line) => (
                  <p key={String(line)} className="text-xs text-slate-600">
                    {line}
                  </p>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
