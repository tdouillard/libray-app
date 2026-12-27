/* Messages whose keys start with "addBook.". fr and de must define every en key (the type enforces it). */
export const en = {
  "addBook.title": "Add a book",
};

export const fr: Record<keyof typeof en, string> = {
  "addBook.title": "Ajouter un livre",
};

export const de: Record<keyof typeof en, string> = {
  "addBook.title": "Buch hinzufügen",
};
