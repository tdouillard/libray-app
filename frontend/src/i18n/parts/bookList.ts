/* Messages whose keys start with "bookList.". fr and de must define every en key (the type enforces it). */
export const en = {
  "bookList.title": "Books",
};

export const fr: Record<keyof typeof en, string> = {
  "bookList.title": "Livres",
};

export const de: Record<keyof typeof en, string> = {
  "bookList.title": "Bücher",
};
