/* Messages whose keys start with "books.". fr and de must define every en key (the type enforces it). */
export const en = {
  "books.title": "Books",
};

export const fr: Record<keyof typeof en, string> = {
  "books.title": "Livres",
};

export const de: Record<keyof typeof en, string> = {
  "books.title": "Bücher",
};
