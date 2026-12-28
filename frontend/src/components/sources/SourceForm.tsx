import { useState } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { newSourceId, saveSource, SourceSavedWithoutKeyError } from "../../services/sources/admin";
import { tryDefinition } from "../../services/sources/custom";
import { checkDefinition } from "../../services/sources/definition";
import { suggestMapping } from "../../services/sources/readAnswer";
import { SOURCE_TEMPLATES } from "../../services/sources/templates";
import type { Capability, CustomSource, SourceDefinition } from "../../services/sources/types";
import { buttonClass } from "./Field";
import { SourceConnectStep } from "./SourceConnectStep";
import { SourceSwitchStep } from "./SourceSwitchStep";
import { SourceTestStep } from "./SourceTestStep";
import { describeError } from "./sourceErrors";
import {
  EMPTY_TEMPLATES,
  emptyDefinition,
  patchOperation,
  problemsAt,
  readTests,
  type Settings,
  type Tests,
} from "./sourceDraft";

/* The 3-step form that adds a source, or edits an added one. The definition is one state; the settings around it are
   another; the answers of the tests are a third. Problems of the definition block Next until they are corrected. */

type Step = 1 | 2 | 3;
const TITLES = { 1: "sources.step.connect", 2: "sources.step.test", 3: "sources.step.switch" } as const;
const primaryClass =
  "rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50";

const NEW_SETTINGS: Settings = { name: "", enabled: true, dailyLimit: "", cacheDays: "7", key: "", templateId: "empty-json" };
const settingsOf = (source: CustomSource): Settings => ({
  name: source.name,
  enabled: source.enabled,
  dailyLimit: source.daily_limit === null ? "" : String(source.daily_limit),
  cacheDays: String(source.cache_days),
  key: "",
  templateId: "",
});
/** The daily limit typed: empty, 0 or anything that is not a number means none. */
const limitOf = (text: string): number | null => Math.floor(Number(text)) || null;

interface Props {
  /** The added source being edited; null for a new one. */
  source: CustomSource | null;
  /** The ids already used: a new id avoids them. */
  taken: string[];
  /** Closes the form. `warning` is shown in the list: the source was saved, but without its key. */
  onDone: (warning?: string) => void;
}

export function SourceForm({ source, taken, onDone }: Props) {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>(1);
  const [settings, setSettings] = useState<Settings>(() => (source ? settingsOf(source) : NEW_SETTINGS));
  const [definition, setDefinition] = useState<SourceDefinition>(() => source?.definition ?? emptyDefinition("json"));
  const [tests, setTests] = useState<Tests>({});
  const [skipped, setSkipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const patch = (change: Partial<Settings>) => setSettings((current) => ({ ...current, ...change }));
  const checked = checkDefinition(definition);
  const problems = "problems" in checked ? checked.problems : [];
  const here = step === 3 ? [] : problemsAt(problems, step);
  const records = readTests(definition, tests);
  const found = Object.values(records).some((list) => list.length > 0);
  const nameMissing = settings.name.trim() === "";
  const canGoOn = !nameMissing && here.length === 0 && (step === 1 || found || skipped);
  const canSave = !nameMissing && problems.length === 0;
  const messages = [...here.map((problem) => t(`sources.problem.${problem}`)), ...(step === 3 && problems.length > 0 ? [t("sources.fixBeforeSave")] : [])];

  // A template replaces the definition, and the defaults of a new source; an edited one keeps its name and its limits.
  // The tests of the previous start do not apply to it.
  const applyTemplate = (id: string) => {
    const template = SOURCE_TEMPLATES.find((item) => item.id === id);
    const empty = EMPTY_TEMPLATES.find((item) => item.id === id);
    if (template) {
      setDefinition(structuredClone(template.definition));
      patch({
        templateId: id,
        ...(source
          ? {}
          : {
              name: template.name,
              dailyLimit: template.dailyLimit === null ? "" : String(template.dailyLimit),
              cacheDays: String(template.cacheDays),
            }),
      });
    } else if (empty) {
      setDefinition(emptyDefinition(empty.format));
      patch({ templateId: id });
    } else if (source) {
      setDefinition(source.definition);
      patch({ templateId: "" });
    }
    setTests({});
    setSkipped(false);
  };

  // The answer is kept for the mapping; a first answer with no fields yet fills them from its own paths.
  const runTest = async (capability: Capability, query: string) => {
    const body = await tryDefinition(definition, capability, query, settings.key, source?.id ?? null);
    setTests((current) => ({ ...current, [capability]: { query, body } }));
    if (Object.keys(definition.operations[capability]?.fields ?? {}).length === 0) {
      const suggestion = suggestMapping(body, definition.format, capability);
      setDefinition((current) =>
        patchOperation(current, capability, (operation) => ({ ...operation, items: suggestion.items, fields: suggestion.fields }))
      );
    }
  };

  const save = async () => {
    if ("problems" in checked || nameMissing) return;
    setBusy(true);
    setError("");
    const name = settings.name.trim();
    try {
      await saveSource(
        {
          id: source?.id ?? newSourceId(name, taken),
          name,
          enabled: settings.enabled,
          definition: checked.definition,
          daily_limit: limitOf(settings.dailyLimit),
          cache_days: Math.floor(Number(settings.cacheDays)) || 0,
        },
        settings.key || undefined
      );
      onDone();
    } catch (failure) {
      if (failure instanceof SourceSavedWithoutKeyError) onDone(describeError(failure, t));
      else {
        setError(describeError(failure, t));
        setBusy(false);
      }
    }
  };

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-3">
      <div>
        <p className="text-xs text-slate-500">
          {t("sources.stepOf", { step, total: 3 })} · {t(TITLES[step])}
        </p>
        <h3 className="break-words text-base font-semibold text-slate-900">
          {source ? t("sources.editTitle", { name: source.name }) : t("sources.newTitle")}
        </h3>
      </div>

      {step === 1 && (
        <SourceConnectStep
          settings={settings}
          patch={patch}
          definition={definition}
          setDefinition={setDefinition}
          editing={source}
          onTemplate={applyTemplate}
        />
      )}
      {step === 2 && (
        <SourceTestStep
          templateId={settings.templateId}
          definition={definition}
          setDefinition={setDefinition}
          tests={tests}
          records={records}
          found={found}
          onTest={runTest}
          onSkip={() => setSkipped(true)}
        />
      )}
      {step === 3 && <SourceSwitchStep settings={settings} patch={patch} definition={definition} />}

      {messages.length > 0 && (
        <ul className="space-y-1 text-sm text-red-600">
          {messages.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => onDone()} className={buttonClass}>
          {t("sources.cancel")}
        </button>
        <div className="flex gap-2">
          {step > 1 && (
            <button type="button" onClick={() => setStep((current) => (current - 1) as Step)} className={buttonClass}>
              {t("sources.back")}
            </button>
          )}
          {step < 3 ? (
            <button type="button" onClick={() => setStep((current) => (current + 1) as Step)} disabled={!canGoOn} className={primaryClass}>
              {t("sources.next")}
            </button>
          ) : (
            <button type="button" onClick={() => void save()} disabled={busy || !canSave} className={primaryClass}>
              {busy ? t("sources.saving") : t("sources.save")}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
