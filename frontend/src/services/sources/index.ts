import { inventaire } from "./inventaire";
import { toTextSource } from "./custom";
import { swisscovery } from "./swisscovery";
import { customSources, isEnabled, sourcesReady, type BuiltinId } from "./registry";
import type { TextSource } from "./types";

export type { TextSource } from "./types";

/** The built-in free catalogues searched by text, in the order they are asked (their switch is in the registry). */
const BUILTIN_TEXT: Array<{ id: BuiltinId; source: TextSource }> = [
  { id: "inventaire", source: inventaire },
  { id: "swisscovery", source: swisscovery },
];

/**
 * The text sources of a search, read when the search starts: the built-in ones that are on, then the ones the
 * administrators added. Waits for the rows first, so the list is current.
 */
export async function textSources(): Promise<TextSource[]> {
  await sourcesReady();
  return [
    ...BUILTIN_TEXT.filter(({ id }) => isEnabled(id)).map(({ source }) => source),
    ...customSources("search").map(toTextSource),
  ];
}
