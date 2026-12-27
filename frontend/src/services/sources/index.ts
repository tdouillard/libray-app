import { inventaire } from "./inventaire";
import { swisscovery } from "./swisscovery";
import type { TextSource } from "./types";

/** The free catalogues searched by text, in the order they are asked. */
export const TEXT_SOURCES: TextSource[] = [inventaire, swisscovery];

export type { TextSource } from "./types";
