import { useI18n } from "../../i18n/I18nContext";
import { GROUPINGS, type AutoCollection, type AutoCollectionSettings, type Grouping } from "../../collections/types";
import { CollectionModalShell } from "./CollectionModalShell";
import { GROUPING_LABEL } from "./indexHelpers";

const MIN_THRESHOLD = 2;
const MAX_THRESHOLD = 10;

export interface CollectionsSettingsModalProps {
  settings: AutoCollectionSettings;
  onChange: (next: AutoCollectionSettings) => void;
  /** Hidden automatic collections, restorable. */
  hidden: AutoCollection[];
  onRestore: (id: string) => void;
  /** Every automatic collection (hidden included), to list the merged spellings. */
  all: AutoCollection[];
  onClose: () => void;
}

function Switch({ checked, label, onChange }: { checked: boolean; label: string; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition focus:outline-none focus-visible:ring-4 focus-visible:ring-violet-200 ${
        checked ? "bg-violet-600" : "bg-slate-300"
      }`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
          checked ? "translate-x-5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

/** Rules for building automatic collections, the hidden ones and the merged spellings. Applies at once. */
export function CollectionsSettingsModal({
  settings,
  onChange,
  hidden,
  onRestore,
  all,
  onClose,
}: CollectionsSettingsModalProps) {
  const { t } = useI18n();
  const merged = all.filter((collection) => collection.variants.length > 1);

  const setEnabled = (grouping: Grouping) =>
    onChange({ ...settings, enabled: { ...settings.enabled, [grouping]: !settings.enabled[grouping] } });

  const setThreshold = (grouping: Grouping, value: number) => {
    const clamped = Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, value));
    onChange({ ...settings, thresholds: { ...settings.thresholds, [grouping]: clamped } });
  };

  return (
    <CollectionModalShell titleId="collections-settings-title" onClose={onClose} widthClass="max-w-2xl">
      <h2 id="collections-settings-title" className="text-2xl font-bold tracking-tight text-slate-900">
        {t("collections.index.settingsTitle")}
      </h2>
      <p className="mt-2 text-sm text-slate-500">{t("collections.index.settingsIntro")}</p>

      <ul className="mt-6 divide-y divide-slate-100 rounded-2xl border border-slate-200">
        {GROUPINGS.map((grouping) => {
          const enabled = settings.enabled[grouping];
          const threshold = settings.thresholds[grouping];
          const label = t(GROUPING_LABEL[grouping]);
          return (
            <li key={grouping} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <span className="font-semibold text-slate-900">{label}</span>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-1.5">
                  <span className="mr-1 text-xs text-slate-500">{t("collections.index.settingsMinimum")}</span>
                  <button
                    type="button"
                    aria-label={t("collections.index.settingsLower")}
                    disabled={threshold <= MIN_THRESHOLD}
                    onClick={() => setThreshold(grouping, threshold - 1)}
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
                  >
                    −
                  </button>
                  <span className="w-6 text-center text-sm font-semibold tabular-nums text-slate-900" aria-live="polite">
                    {threshold}
                  </span>
                  <button
                    type="button"
                    aria-label={t("collections.index.settingsRaise")}
                    disabled={threshold >= MAX_THRESHOLD}
                    onClick={() => setThreshold(grouping, threshold + 1)}
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
                <Switch
                  checked={enabled}
                  label={t("collections.index.settingsEnabledFor", { grouping: label })}
                  onChange={() => setEnabled(grouping)}
                />
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-4 flex items-start justify-between gap-4 rounded-2xl border border-slate-200 px-4 py-3">
        <div>
          <p className="font-semibold text-slate-900">{t("collections.index.settingsWishlist")}</p>
          <p className="mt-0.5 text-xs text-slate-500">{t("collections.index.settingsWishlistHint")}</p>
        </div>
        <Switch
          checked={settings.countWishlist}
          label={t("collections.index.settingsWishlist")}
          onChange={() => onChange({ ...settings, countWishlist: !settings.countWishlist })}
        />
      </div>

      <section className="mt-6" aria-labelledby="collections-hidden-title">
        <h3 id="collections-hidden-title" className="text-sm font-semibold text-slate-900">
          {t("collections.index.settingsHidden")}
        </h3>
        {hidden.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">{t("collections.index.settingsHiddenEmpty")}</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {hidden.map((collection) => (
              <li key={collection.id} className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2">
                <span className="truncate text-sm text-slate-700">
                  {collection.name} <span className="text-xs text-slate-400">· {t(GROUPING_LABEL[collection.grouping])}</span>
                </span>
                <button
                  type="button"
                  onClick={() => onRestore(collection.id)}
                  className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                >
                  {t("collections.index.settingsRestore")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-6" aria-labelledby="collections-merged-title">
        <h3 id="collections-merged-title" className="text-sm font-semibold text-slate-900">
          {t("collections.index.settingsMerged")}
        </h3>
        {merged.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">{t("collections.index.settingsMergedEmpty")}</p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm">
            {merged.map((collection) => (
              <li key={collection.id} className="rounded-xl bg-slate-50 px-3 py-2">
                <span className="font-medium text-slate-800">{collection.name}</span>
                <span className="ml-2 text-slate-500">{collection.variants.join(" · ")}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="mt-8 flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700"
        >
          {t("collections.index.settingsDone")}
        </button>
      </div>
    </CollectionModalShell>
  );
}
