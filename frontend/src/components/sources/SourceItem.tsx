import { useI18n } from "../../i18n/I18nContext";

/* What a source is used for, as the admin screen labels it (the keys of sources.use.*). */
export type Use = "isbn" | "search" | "series" | "authors" | "spelling" | "cover";

interface Props {
  name: string;
  /** A built-in source (no edit, no delete) or an added one. */
  builtin: boolean;
  uses: readonly Use[];
  enabled: boolean;
  /** Only for an added source that uses a key. */
  keyStored?: boolean;
  /** Switches and buttons are off while a change is saved. */
  busy: boolean;
  onToggle: () => void;
  onEdit?: () => void;
  onForget?: () => void;
  onDelete?: () => void;
}

const smallButton = "rounded-lg border border-slate-300 px-2.5 py-1 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";

/* One source of the list: its name and uses, and an accessible switch (role="switch", aria-checked). */
export function SourceItem({ name, builtin, uses, enabled, keyStored, busy, onToggle, onEdit, onForget, onDelete }: Props) {
  const { t } = useI18n();
  return (
    <li className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="break-words font-medium text-slate-900">{name}</p>
          <p className="text-xs text-slate-500">{t(builtin ? "sources.builtin" : "sources.added")}</p>
          {uses.length > 0 && (
            <ul className="flex flex-wrap gap-1">
              {uses.map((use) => (
                <li key={use} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                  {t(`sources.use.${use}`)}
                </li>
              ))}
            </ul>
          )}
          {keyStored !== undefined && (
            <p className="text-xs text-slate-600">{t(keyStored ? "sources.keyStored" : "sources.keyMissing")}</p>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={name}
          disabled={busy}
          onClick={onToggle}
          className="flex shrink-0 items-center gap-2 rounded-full p-1 text-xs text-slate-600 disabled:opacity-50"
        >
          <span className={`flex h-6 w-11 items-center rounded-full transition ${enabled ? "bg-emerald-600" : "bg-slate-300"}`}>
            <span className={`h-5 w-5 rounded-full bg-white shadow transition ${enabled ? "translate-x-5" : "translate-x-0.5"}`} />
          </span>
          <span className="w-8 text-left">{t(enabled ? "sources.on" : "sources.off")}</span>
        </button>
      </div>
      {!builtin && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={onEdit} disabled={busy} className={smallButton}>
            {t("sources.edit")}
          </button>
          {keyStored && (
            <button type="button" onClick={onForget} disabled={busy} className={smallButton}>
              {t("sources.forgetKey")}
            </button>
          )}
          <button type="button" onClick={onDelete} disabled={busy} className={`${smallButton} border-red-200 text-red-600 hover:bg-red-50`}>
            {t("sources.delete")}
          </button>
        </div>
      )}
    </li>
  );
}
