/* Messages whose keys start with "bookDetail.". fr and de must define every en key (the type enforces it). */
export const en = {
  "bookDetail.title": "Close",
};

export const fr: Record<keyof typeof en, string> = {
  "bookDetail.title": "Fermer",
};

export const de: Record<keyof typeof en, string> = {
  "bookDetail.title": "Schließen",
};
