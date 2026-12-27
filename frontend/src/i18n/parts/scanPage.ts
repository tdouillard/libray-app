/* Messages whose keys start with "scanPage.". fr and de must define every en key (the type enforces it). */
export const en = {
  "scanPage.title": "Batch scan",
};

export const fr: Record<keyof typeof en, string> = {
  "scanPage.title": "Scan en série",
};

export const de: Record<keyof typeof en, string> = {
  "scanPage.title": "Serienscan",
};
