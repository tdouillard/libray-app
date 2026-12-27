/* Messages whose keys start with "data.". fr and de must define every en key (the type enforces it). */
export const en = {
  "data.title": "Import and export",
  "data.hint": "Keep a copy of your library, or add books from a file.",
};

export const fr: Record<keyof typeof en, string> = {
  "data.title": "Import et export",
  "data.hint": "Gardez une copie de votre bibliothèque, ou ajoutez des livres depuis un fichier.",
};

export const de: Record<keyof typeof en, string> = {
  "data.title": "Import und Export",
  "data.hint": "Behalten Sie eine Kopie Ihrer Bibliothek oder fügen Sie Bücher aus einer Datei hinzu.",
};
