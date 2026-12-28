import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { deleteSource, forgetKey, switchSource } from "../../services/sources/admin";
import { usesKey } from "../../services/sources/definition";
import { BUILTIN_SOURCES, refreshSources } from "../../services/sources/registry";
import { CAPABILITIES, type CustomSource, type SourceRow } from "../../services/sources/types";
import { buttonClass } from "./Field";
import { SourceForm } from "./SourceForm";
import { SourceItem } from "./SourceItem";
import { describeError } from "./sourceErrors";

/* The sources of the app in the settings, for the administrators: the built-in ones, then the added ones, in one list.
   Only administrators get this section; the database refuses the changes to everyone else. */

/** The change being saved: the source, and the switch it is set to (none for a key or a deletion). */
type Busy = { id: string; enabled?: boolean } | null;

const isAdded = (row: SourceRow): row is CustomSource => row.definition !== null;

export function SourcesPanel() {
  const { t } = useI18n();
  const [rows, setRows] = useState<SourceRow[]>([]);
  const [editing, setEditing] = useState<CustomSource | "new" | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => refreshSources().then(setRows, (failure: unknown) => setError(describeError(failure, t))), [t]);
  useEffect(() => void load(), [load]);

  // An error of the list does not follow into the form; the rows are read again, in case they could not be before.
  const open = (source: CustomSource | "new") => {
    setError("");
    setEditing(source);
    void load();
  };

  const enabledOf = (id: string) => rows.find((row) => row.id === id)?.enabled ?? true;
  // While a switch is saved, it shows the position it is going to; a failure puts it back.
  const shownOn = (id: string) => (busy?.id === id && busy.enabled !== undefined ? busy.enabled : enabledOf(id));
  const added = rows.filter(isAdded);

  const run = async (next: Busy, work: () => Promise<SourceRow[]>) => {
    setBusy(next);
    setError("");
    try {
      setRows(await work());
    } catch (failure) {
      setError(describeError(failure, t));
    } finally {
      setBusy(null);
    }
  };

  const toggle = (source: { id: string; name: string }, enabled: boolean) => {
    // The shelf photo scan depends on BnF: switching it off asks first.
    if (!enabled && source.id === "bnf" && !window.confirm(t("sources.confirmBnfOff"))) return;
    void run({ id: source.id, enabled }, () => switchSource(source, enabled));
  };

  const forget = (row: CustomSource) => {
    if (window.confirm(t("sources.confirmForget", { name: row.name }))) void run({ id: row.id }, () => forgetKey(row.id));
  };

  const remove = (row: CustomSource) => {
    if (window.confirm(t("sources.confirmDelete", { name: row.name }))) void run({ id: row.id }, () => deleteSource(row.id));
  };

  // After the form closes: the rows are read again; a warning (saved without its key) is shown.
  const done = (warning?: string) => {
    setEditing(null);
    setError(warning ?? "");
    void load();
  };

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="break-words text-sm text-red-600">
          {error}
        </p>
      )}

      {editing ? (
        <SourceForm source={editing === "new" ? null : editing} taken={rows.map((row) => row.id)} onDone={done} />
      ) : (
        <>
          <button type="button" onClick={() => open("new")} disabled={busy !== null} className={buttonClass}>
            {t("sources.add")}
          </button>
          <ul className="space-y-2">
            {BUILTIN_SOURCES.map((source) => (
              <SourceItem
                key={source.id}
                name={source.name}
                builtin
                uses={source.capabilities}
                enabled={shownOn(source.id)}
                busy={busy !== null}
                onToggle={() => toggle({ id: source.id, name: source.name }, !shownOn(source.id))}
              />
            ))}
            {added.map((row) => (
              <SourceItem
                key={row.id}
                name={row.name}
                builtin={false}
                uses={CAPABILITIES.filter((capability) => row.definition.operations[capability])}
                enabled={shownOn(row.id)}
                keyStored={usesKey(row.definition) ? row.has_key : undefined}
                busy={busy !== null}
                onToggle={() => toggle({ id: row.id, name: row.name }, !shownOn(row.id))}
                onEdit={() => open(row)}
                onForget={() => forget(row)}
                onDelete={() => remove(row)}
              />
            ))}
          </ul>
          {added.length === 0 && <p className="text-sm text-slate-500">{t("sources.noneAdded")}</p>}
        </>
      )}
    </div>
  );
}
