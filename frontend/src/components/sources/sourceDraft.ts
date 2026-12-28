import type { DefinitionProblem } from "../../services/sources/definition";
import { readAnswer } from "../../services/sources/readAnswer";
import {
  CAPABILITIES,
  type Capability,
  type SourceDefinition,
  type SourceField,
  type SourceFormat,
  type SourceOperation,
  type SourceRecord,
} from "../../services/sources/types";

/* The state of the source form: pure helpers, no React. The definition itself is one state (SourceDefinition); what
   the form adds around it is in Settings, the answers of the tests in Tests. */

/** What the test step asks when the administrator has not typed anything. One example per answer. */
export const EXAMPLE_QUERIES: Record<Capability, string> = { isbn: "9782205049657", search: "Blacksad", series: "Blacksad" };

/** The empty starts: a definition with no answer yet, one per format. */
export const EMPTY_TEMPLATES = [
  { id: "empty-json", format: "json" },
  { id: "empty-xml", format: "xml" },
  { id: "empty-csv", format: "csv" },
] as const satisfies readonly { id: string; format: SourceFormat }[];

export interface Settings {
  name: string;
  enabled: boolean;
  /** Typed numbers: empty = none. */
  dailyLimit: string;
  cacheDays: string;
  /** The key just typed. Never part of the definition. */
  key: string;
  templateId: string;
}

/** The last answer read for an answer, with the query that asked it. */
export interface Test {
  query: string;
  body: string;
}
export type Tests = Partial<Record<Capability, Test>>;

/** Which step of the form a problem is corrected at: 1 Connect, 2 Test. Step 3 corrects nothing. */
export const PROBLEM_STEP: Record<DefinitionProblem, 1 | 2> = {
  address: 1,
  "query-missing": 1,
  "browser-key": 1,
  body: 1,
  operations: 1,
  shape: 1,
  path: 2,
  "title-missing": 2,
  "isbn-missing": 2,
  "volumes-missing": 2,
};

export const problemsAt = (problems: DefinitionProblem[], step: 1 | 2 | 3): DefinitionProblem[] =>
  problems.filter((problem) => PROBLEM_STEP[problem] === step);

/** The database can ask any catalogue; a browser only those that allow it. A whole file (CSV) is read by the browser, once. */
export function emptyDefinition(format: SourceFormat): SourceDefinition {
  return { transport: format === "csv" ? "browser" : "server", format, headers: {}, operations: {} };
}

/** An answer switched on (an empty operation) or off. */
export function setOperation(definition: SourceDefinition, capability: Capability, on: boolean): SourceDefinition {
  const operations = { ...definition.operations };
  if (on) operations[capability] ??= { method: "GET", url: "", items: "", fields: {} };
  else delete operations[capability];
  return { ...definition, operations };
}

/** Changes one answer that is switched on; the others are kept as they are. */
export function patchOperation(
  definition: SourceDefinition,
  capability: Capability,
  change: (operation: SourceOperation) => SourceOperation
): SourceDefinition {
  const operation = definition.operations[capability];
  return operation ? { ...definition, operations: { ...definition.operations, [capability]: change(operation) } } : definition;
}

/** The fields of an operation with one field set (or removed when the value is empty). */
export function withField(fields: SourceOperation["fields"], field: SourceField, value: string): SourceOperation["fields"] {
  const next = { ...fields };
  if (value) next[field] = value;
  else delete next[field];
  return next;
}

/** "Name: value" per line. */
export function parseHeaders(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const colon = line.indexOf(":");
    const name = line.slice(0, colon).trim();
    if (colon > 0 && name) headers[name] = line.slice(colon + 1).trim();
  }
  return headers;
}

export const formatHeaders = (headers: Record<string, string>): string =>
  Object.entries(headers)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n");

/** "path=value, path=value": the books kept by the answer. */
export function parseWhere(text: string): Record<string, string> | undefined {
  const pairs = text.split(",").flatMap((part) => {
    const equal = part.indexOf("=");
    return equal > 0 ? [[part.slice(0, equal).trim(), part.slice(equal + 1).trim()] as const] : [];
  });
  return pairs.length > 0 ? Object.fromEntries(pairs) : undefined;
}

export const formatWhere = (where?: Record<string, string>): string =>
  Object.entries(where ?? {})
    .map(([path, value]) => `${path}=${value}`)
    .join(", ");

/** The records of each answer tested, read again from its last answer (no request). */
export function readTests(definition: SourceDefinition, tests: Tests): Partial<Record<Capability, SourceRecord[]>> {
  const records: Partial<Record<Capability, SourceRecord[]>> = {};
  for (const capability of CAPABILITIES) {
    const operation = definition.operations[capability];
    const test = tests[capability];
    if (!operation || !test) continue;
    try {
      records[capability] = readAnswer(test.body, definition.format, operation, capability, test.query);
    } catch {
      records[capability] = [];
    }
  }
  return records;
}

/** A cover to show: only from https, never a page of another kind of address. */
export const safeCover = (url?: string): string | undefined => (url?.startsWith("https://") ? url : undefined);
