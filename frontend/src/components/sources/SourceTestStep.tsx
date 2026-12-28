import type { Dispatch, SetStateAction } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { SOURCE_TEMPLATES } from "../../services/sources/templates";
import { CAPABILITIES, type Capability, type SourceDefinition, type SourceRecord } from "../../services/sources/types";
import { SourceTestCapability } from "./SourceTestCapability";
import { EXAMPLE_QUERIES, patchOperation, type Tests } from "./sourceDraft";

interface Props {
  /** The template the source starts from, if any: it may have its own examples. */
  templateId: string;
  definition: SourceDefinition;
  setDefinition: Dispatch<SetStateAction<SourceDefinition>>;
  tests: Tests;
  records: Partial<Record<Capability, SourceRecord[]>>;
  /** Whether a test read at least one book. */
  found: boolean;
  onTest: (capability: Capability, query: string) => Promise<void>;
  onSkip: () => void;
}

/* Step 2: one test per answer. The fields that could not be placed are chosen from the answer itself. */
export function SourceTestStep({ templateId, definition, setDefinition, tests, records, found, onTest, onSkip }: Props) {
  const { t } = useI18n();
  const examples = { ...EXAMPLE_QUERIES, ...SOURCE_TEMPLATES.find((template) => template.id === templateId)?.examples };
  return (
    <div className="space-y-4">
      {CAPABILITIES.filter((capability) => definition.operations[capability]).map((capability) => (
        <SourceTestCapability
          key={capability}
          capability={capability}
          example={examples[capability]}
          operation={definition.operations[capability]!}
          format={definition.format}
          test={tests[capability]}
          records={records[capability] ?? []}
          onTest={(query) => onTest(capability, query)}
          onOperation={(change) => setDefinition((d) => patchOperation(d, capability, change))}
        />
      ))}
      {!found && (
        <button type="button" onClick={onSkip} className="text-sm text-indigo-600 underline">
          {t("sources.continueWithout")}
        </button>
      )}
    </div>
  );
}
