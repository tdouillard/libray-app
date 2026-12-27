/* Messages whose keys start with "stats.". fr and de must define every en key (the type enforces it). */
export const en = {
  "stats.title": "Statistics",
};

export const fr: Record<keyof typeof en, string> = {
  "stats.title": "Statistiques",
};

export const de: Record<keyof typeof en, string> = {
  "stats.title": "Statistik",
};
