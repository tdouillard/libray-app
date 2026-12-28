import { isReadablePath } from "./readAnswer";
import { CAPABILITIES, SOURCE_FIELDS, SOURCE_FORMATS, TRANSPORTS, type Capability, type SourceDefinition, type SourceFormat, type Transport } from "./types";

/**
 * Checks a source described by an administrator, before it is saved or tried. Problems are stable codes: the screen
 * shows a sentence for each one.
 */

export const DEFINITION_PROBLEMS = [
  "address",
  "query-missing",
  "browser-key",
  "body",
  "path",
  "title-missing",
  "isbn-missing",
  "volumes-missing",
  "operations",
  "shape",
] as const;
export type DefinitionProblem = (typeof DEFINITION_PROBLEMS)[number];

const PLACEHOLDER = /\{(query|key)\}/g;
/** The host of an https url: what follows "https://" up to the path. */
const HTTPS_HOST = /^https:\/\/([^/?#]*)/i;
/** A public host name: labels with dots, and a last part of letters (so no IP address). */
const PUBLIC_HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;
const PRIVATE_SUFFIX = /\.(?:local|localhost|internal|lan|home|arpa)$/i;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isStringMap = (value: unknown): value is Record<string, string> => isObject(value) && Object.values(value).every((item) => typeof item === "string");
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T => list.includes(value as T);
const isFieldMap = (value: unknown): value is Record<string, string> => isStringMap(value) && Object.keys(value).every((name) => oneOf(SOURCE_FIELDS, name));

/** True when the url cannot be sent: not https, a placeholder or an IP in the host, a private name, or unreadable. */
function badAddress(url: string): boolean {
  const host = HTTPS_HOST.exec(url)?.[1];
  if (!host || !PUBLIC_HOST.test(host) || PRIVATE_SUFFIX.test(host)) return true;
  try {
    new URL(url.replace(PLACEHOLDER, "x"));
    return false;
  } catch {
    return true;
  }
}

/** The problems of one operation; "shape" alone when its structure is wrong. */
function operationProblems(operation: unknown, capability: Capability, transport: Transport, format: SourceFormat): DefinitionProblem[] {
  if (!isObject(operation)) return ["shape"];
  const { method, url, body, items, where, fields } = operation;
  if (
    (method !== "GET" && method !== "POST") ||
    typeof url !== "string" ||
    typeof items !== "string" ||
    (body !== undefined && (typeof body !== "string" || method !== "POST")) ||
    (where !== undefined && !isStringMap(where)) ||
    (fields !== undefined && !isFieldMap(fields))
  ) {
    return ["shape"];
  }
  const bodyText = typeof body === "string" ? body : "";
  const fieldMap: Record<string, string> = fields ?? {};
  const wherePaths = Object.keys(where ?? {});
  const problems: DefinitionProblem[] = [];

  if (badAddress(url)) problems.push("address");
  if (format !== "csv" && !url.includes("{query}") && !bodyText.includes("{query}")) problems.push("query-missing");
  if (transport === "browser" && (url.includes("{key}") || bodyText.includes("{key}"))) problems.push("browser-key");
  if (typeof body === "string") {
    try {
      JSON.parse(bodyText.replace(PLACEHOLDER, "x"));
    } catch {
      problems.push("body");
    }
  }
  // The items may be the answer itself (""); a where or field path may not.
  const innerPaths = [...wherePaths, ...Object.values(fieldMap)];
  if (!isReadablePath(items) || !innerPaths.every((path) => path !== "" && isReadablePath(path))) problems.push("path");
  if ((capability === "isbn" || capability === "search") && fieldMap.title === undefined) problems.push("title-missing");
  if (capability === "search" && fieldMap.isbn === undefined) problems.push("isbn-missing");
  if (capability === "series" && fieldMap.volumes === undefined) problems.push("volumes-missing");
  return problems;
}

/** The definition, or the problems it has (each code once). */
export function checkDefinition(value: unknown): { definition: SourceDefinition } | { problems: DefinitionProblem[] } {
  if (!isObject(value) || !oneOf(TRANSPORTS, value.transport) || !oneOf(SOURCE_FORMATS, value.format) || !isStringMap(value.headers) || !isObject(value.operations)) {
    return { problems: ["shape"] };
  }
  const transport = value.transport as Transport;
  const format = value.format as SourceFormat;
  const headers = value.headers as Record<string, string>;
  const operations = value.operations as Record<string, unknown>;
  const capabilities = Object.keys(operations);
  if (capabilities.length === 0) return { problems: ["operations"] };
  if (!capabilities.every((capability) => oneOf(CAPABILITIES, capability))) return { problems: ["shape"] };

  const problems = new Set<DefinitionProblem>();
  // The headers are sent with every operation: a key there is a browser key too.
  if (transport === "browser" && Object.values(headers).some((header) => header.includes("{key}"))) problems.add("browser-key");
  for (const capability of capabilities as Capability[]) {
    for (const problem of operationProblems(operations[capability], capability, transport, format)) problems.add(problem);
  }
  return problems.size > 0 ? { problems: [...problems] } : { definition: value as unknown as SourceDefinition };
}

/** True when the definition sends its key: a {key} in a header, a url or a body. */
export function usesKey(definition: SourceDefinition): boolean {
  const texts = [
    ...Object.values(definition.headers),
    ...Object.values(definition.operations).flatMap((operation) => (operation ? [operation.url, operation.body ?? ""] : [])),
  ];
  return texts.some((text) => text.includes("{key}"));
}
