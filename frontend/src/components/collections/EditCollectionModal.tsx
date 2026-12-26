import { useScrollLock } from "../../hooks/useScrollLock";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { MessageKey } from "../../i18n";
import { useI18n } from "../../i18n/I18nContext";
import type { Collection } from "../../types";
import { ACCENTS } from "./accent";

const key = (name: string) => name as MessageKey;

const TYPES: Collection["type"][] = ["Default", "Series", "Author", "Theme", "Wishlist"];

export interface CollectionUpdates {
  name: string;
  description: string;
  accent: string;
  type: Collection["type"];
}

export interface EditCollectionModalProps {
  open: boolean;
  onClose: () => void;
  collection: Collection;
  /** Saves the changes. Throwing keeps the modal open and shows an error. */
  onSave: (updates: CollectionUpdates) => Promise<void>;
}

/** Dialog to rename a saved collection and change its description, type and accent. */
export function EditCollectionModal({ open, onClose, collection, onSave }: EditCollectionModalProps) {
  const { t } = useI18n();
  const titleId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(collection.name);
  const [description, setDescription] = useState(collection.description);
  const [type, setType] = useState<Collection["type"]>(collection.type);
  const [accent, setAccent] = useState(collection.accent);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Each opening starts from the collection's current values.
  useScrollLock();
  useEffect(() => {
    if (!open) return;
    setName(collection.name);
    setDescription(collection.description);
    setType(collection.type);
    setAccent(collection.accent);
    setNameError(null);
    setError(null);
    const timer = window.setTimeout(() => nameRef.current?.focus(), 50);
    return () => window.clearTimeout(timer);
  }, [open, collection]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(t(key("collections.detail.edit.nameRequired")));
      nameRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave({ name: trimmed, description: description.trim(), accent, type });
      onClose();
    } catch {
      setError(t(key("error.generic")));
    } finally {
      setBusy(false);
    }
  };

  const fieldLabel = "text-xs font-semibold uppercase tracking-wider text-slate-400";
  const fieldInput =
    "mt-1.5 w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl sm:p-7"
      >
        <form onSubmit={submit} noValidate>
          <div className="flex items-center justify-between">
            <h2 id={titleId} className="text-xl font-bold">
              {t(key("collections.detail.edit.title"))}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={t(key("collections.detail.close"))}
              className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
            >
              ✕
            </button>
          </div>

          <div className="mt-5 space-y-5">
            <label className="block">
              <span className={fieldLabel}>{t(key("collections.detail.edit.name"))}</span>
              <input
                ref={nameRef}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setNameError(null);
                }}
                aria-invalid={nameError !== null}
                aria-describedby={nameError ? `${titleId}-name-error` : undefined}
                className={fieldInput}
              />
              {nameError && (
                <span id={`${titleId}-name-error`} className="mt-1 block text-xs text-red-600">
                  {nameError}
                </span>
              )}
            </label>

            <label className="block">
              <span className={fieldLabel}>{t(key("collections.detail.edit.description"))}</span>
              <textarea
                rows={3}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className={`${fieldInput} resize-none`}
              />
            </label>

            <div>
              <span className={fieldLabel} id={`${titleId}-type`}>
                {t(key("collections.detail.edit.type"))}
              </span>
              <div
                role="group"
                aria-labelledby={`${titleId}-type`}
                className="mt-1.5 grid grid-cols-5 gap-1 rounded-xl bg-slate-100 p-1 text-xs font-semibold"
              >
                {TYPES.map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={type === item}
                    onClick={() => setType(item)}
                    className={`rounded-lg py-2 transition ${
                      type === item ? "bg-white text-slate-900 shadow" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {t(key(`collections.detail.type.${item}`))}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className={fieldLabel} id={`${titleId}-accent`}>
                {t(key("collections.detail.edit.accent"))}
              </span>
              <div role="group" aria-labelledby={`${titleId}-accent`} className="mt-2 flex flex-wrap gap-3">
                {ACCENTS.map((option) => {
                  const selected = accent === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={selected}
                      aria-label={t(key(`collections.accent.${option.label}`))}
                      title={t(key(`collections.accent.${option.label}`))}
                      onClick={() => setAccent(option.value)}
                      className={`h-10 w-10 rounded-full bg-gradient-to-br transition hover:scale-110 ${option.value} ${
                        selected ? "ring-2 ring-slate-900 ring-offset-2" : ""
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {error && (
            <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <div className="mt-7 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-slate-200 px-4 py-2 text-sm font-medium hover:bg-slate-50"
            >
              {t(key("common.cancel"))}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-full bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {busy ? t(key("collections.detail.edit.saving")) : t(key("collections.detail.edit.save"))}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
