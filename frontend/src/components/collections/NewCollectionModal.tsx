import { useState, type FormEvent } from "react";
import type { MessageKey } from "../../i18n";
import { useI18n } from "../../i18n/I18nContext";
import type { Collection } from "../../types";
import { ACCENTS } from "./accent";
import { CoverMosaic } from "./CoverMosaic";
import { CollectionModalShell } from "./CollectionModalShell";
import { TYPE_KEY } from "./indexHelpers";

const TYPES: Collection["type"][] = ["Default", "Series", "Author", "Theme", "Wishlist"];

export interface NewCollectionModalProps {
  onSave: (collection: Collection) => Promise<void> | void;
  onClose: () => void;
}

/** Creates a saved (manual) collection with no books yet. */
export function NewCollectionModal({ onSave, onClose }: NewCollectionModalProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState<Collection["type"]>("Default");
  const [accent, setAccent] = useState(ACCENTS[0].value);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;

    await onSave({
      id: crypto.randomUUID(),
      name: trimmed,
      description: description.trim() || t("collections.index.newDefaultDescription"),
      accent,
      type,
      bookIds: [],
    });
    onClose();
  };

  return (
    <CollectionModalShell titleId="collections-new-title" onClose={onClose} widthClass="max-w-3xl">
      <h2 id="collections-new-title" className="text-2xl font-bold tracking-tight text-slate-900">
        {t("collections.index.newTitle")}
      </h2>
      <p className="mt-1 text-sm text-slate-500">{t("collections.index.newIntro")}</p>

      <form onSubmit={submit} className="mt-6 grid gap-6 md:grid-cols-[minmax(0,1fr)_240px]">
        <div className="space-y-5">
          <label className="block text-sm font-medium text-slate-700">
            {t("collections.index.newName")}
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("collections.index.newNamePlaceholder")}
              required
              maxLength={60}
              autoComplete="off"
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-violet-400 focus:bg-white focus:ring-4 focus:ring-violet-100"
            />
          </label>

          <label className="block text-sm font-medium text-slate-700">
            {t("collections.index.newDescription")}
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t("collections.index.newDescriptionPlaceholder")}
              rows={3}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-violet-400 focus:bg-white focus:ring-4 focus:ring-violet-100"
            />
          </label>

          <div>
            <p className="text-sm font-medium text-slate-700">{t("collections.index.newType")}</p>
            <div role="group" aria-label={t("collections.index.newType")} className="mt-1.5 inline-flex flex-wrap gap-1 rounded-full bg-slate-100 p-1">
              {TYPES.map((option) => {
                const active = type === option;
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setType(option)}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                      active ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {t(TYPE_KEY[option])}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="text-sm font-medium text-slate-700">{t("collections.index.newColour")}</p>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {ACCENTS.map((option) => {
                const active = accent === option.value;
                const label = t(`collections.accent.${option.label}` as MessageKey);
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-label={label}
                    aria-pressed={active}
                    title={label}
                    onClick={() => setAccent(option.value)}
                    className={`h-8 w-8 rounded-full bg-gradient-to-br ${option.value} transition ${
                      active ? "ring-2 ring-slate-900 ring-offset-2" : "hover:scale-110"
                    }`}
                  />
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              {t("collections.index.newCancel")}
            </button>
            <button
              type="submit"
              className="rounded-full bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-500"
            >
              {t("collections.index.newSave")}
            </button>
          </div>
        </div>

        <div className="hidden md:block">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            {t("collections.index.newPreview")}
          </p>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <CoverMosaic books={[]} accent={accent} className="h-28 w-full" />
            <div className="space-y-1.5 p-4">
              <span className="w-fit rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                {t(TYPE_KEY[type])}
              </span>
              <p className="truncate font-semibold text-slate-900">{name.trim() || t("collections.index.newNamePlaceholder")}</p>
              <p className="line-clamp-2 text-xs text-slate-500">
                {description.trim() || t("collections.index.newDefaultDescription")}
              </p>
            </div>
          </div>
        </div>
      </form>
    </CollectionModalShell>
  );
}
