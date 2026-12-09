import { useEffect, useRef, useState, type FormEvent } from "react";
import { useI18n } from "../../i18n/I18nContext";

export interface CollectionMenuItem {
  key: string;
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

interface CollectionMenuProps {
  /** Accessible name of the ⋯ button, already translated (e.g. "More actions for Vinland Saga"). */
  label: string;
  items: CollectionMenuItem[];
  /** When given, a "Rename" item opens an inline field. An empty name passes null (automatic name). */
  onRename?: (name: string | null) => void;
  currentName?: string;
}

/** The ⋯ menu of a collection card. Closes on outside click and Esc. */
export function CollectionMenu({ label, items, onRename, currentName = "" }: CollectionMenuProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(currentName);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    setRenaming(false);
  };

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const submitRename = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draft.trim();
    onRename?.(trimmed || null);
    close();
  };

  return (
    <div ref={rootRef} className="absolute right-3 top-3 z-30">
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setDraft(currentName);
          setRenaming(false);
          setOpen((current) => !current);
        }}
        className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-lg leading-none text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:bg-white hover:text-slate-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-violet-200"
      >
        <span aria-hidden="true">⋯</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-2 w-60 rounded-2xl bg-white p-1.5 text-sm shadow-xl ring-1 ring-slate-200"
        >
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                item.onSelect();
              }}
              className={`block w-full rounded-xl px-3 py-2 text-left transition hover:bg-slate-50 ${
                item.danger ? "text-rose-600" : "text-slate-700"
              }`}
            >
              {item.label}
            </button>
          ))}

          {onRename &&
            (renaming ? (
              <form onSubmit={submitRename} className="mt-1 border-t border-slate-100 px-2 pb-1 pt-2">
                <label className="block text-xs font-semibold text-slate-500">
                  {t("collections.index.renameLabel")}
                  <input
                    autoFocus
                    value={draft}
                    maxLength={40}
                    onChange={(event) => setDraft(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-normal text-slate-900 outline-none focus:border-violet-400"
                  />
                </label>
                <p className="mt-1 text-xs text-slate-400">{t("collections.index.renameHint")}</p>
                <div className="mt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setRenaming(false)}
                    className="rounded-full px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                  >
                    {t("collections.index.cancel")}
                  </button>
                  <button
                    type="submit"
                    className="rounded-full bg-violet-600 px-3 py-1 text-xs font-semibold text-white hover:bg-violet-500"
                  >
                    {t("collections.index.save")}
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                role="menuitem"
                onClick={() => setRenaming(true)}
                className="block w-full rounded-xl px-3 py-2 text-left text-slate-700 transition hover:bg-slate-50"
              >
                {t("collections.index.menuRename")}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
