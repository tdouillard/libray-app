/* Test doubles of the source services the screen uses (the tests mock them with vi.mock, see the test files). */
import type { SourceDefinition, SourceOperation } from "../../services/sources/types";

export const DEMO_DEFINITION: SourceDefinition = {
  transport: "server",
  format: "json",
  headers: { "X-Key": "{key}" },
  operations: { isbn: { method: "GET", url: "https://demo.example/isbn/{query}", items: "", fields: {} } },
};

export const DEMO_TEMPLATE = {
  id: "demo",
  name: "Demo JSON",
  website: "https://demo.example",
  keyUrl: "https://demo.example/keys",
  dailyLimit: 100,
  cacheDays: 3,
  definition: DEMO_DEFINITION,
};

/** Asks a title, a URL with {query}, and says what is missing, as the real check does (codes only). */
export function checkDefinition(value: unknown) {
  const definition = value as SourceDefinition;
  const codes = new Set<string>();
  const operations = Object.values(definition.operations) as SourceOperation[];
  if (operations.length === 0) codes.add("operations");
  for (const operation of operations) {
    if (!operation.url) codes.add("address");
    else if (!operation.url.includes("{query}")) codes.add("query-missing");
    if (!operation.fields.title) codes.add("title-missing");
  }
  if (codes.size > 0) return { problems: [...codes] };
  return { definition };
}

export const usesKey = (definition: SourceDefinition) => JSON.stringify(definition).includes("{key}");

/** The paths of an answer; the first test fills the fields with them. */
export const suggestMapping = () => ({
  items: "items",
  fields: { title: "title" },
  paths: [
    { path: "title", sample: "Blacksad" },
    { path: "volumeInfo.title", sample: "Blacksad T1" },
  ],
});

/** A book, unless the answer is the empty list "[]". */
export const readAnswer = (body: string) =>
  body === "[]"
    ? []
    : [
        {
          isbn: "9782205049657",
          title: "Blacksad",
          authors: ["Juanjo Guarnido"],
          publisher: "Dargaud",
          year: 2000,
          cover: "https://covers.example/blacksad.jpg",
        },
      ];

export const SOURCE_TEMPLATES = [DEMO_TEMPLATE];
