/* Messages of the collectionsShared part of the collections feature. Keys must start with "collections.".
   fr and de must define every en key (the type enforces it). */
export const en = {
  "collections.mosaic.empty": "No books yet",

  "collections.kind.Book": "Book",
  "collections.kind.BD": "BD",
  "collections.kind.Manga": "Manga",

  "collections.grouping.series": "Series",
  "collections.grouping.author": "Author",
  "collections.grouping.artist": "Artist",
  "collections.grouping.publisher": "Publisher",
  "collections.grouping.imprint": "Imprint",
  "collections.grouping.tag": "Tag",
  "collections.grouping.manual": "Manual",

  "collections.volumeShort": "vol. {n}",

  "collections.accent.violet": "Violet",
  "collections.accent.sky": "Sky",
  "collections.accent.emerald": "Emerald",
  "collections.accent.amber": "Amber",
  "collections.accent.pink": "Pink",
  "collections.accent.indigo": "Indigo",
  "collections.accent.red": "Red",
  "collections.accent.lime": "Lime",
};

export const fr: Record<keyof typeof en, string> = {
  "collections.mosaic.empty": "Aucun livre pour le moment",

  "collections.kind.Book": "Livre",
  "collections.kind.BD": "BD",
  "collections.kind.Manga": "Manga",

  "collections.grouping.series": "Série",
  "collections.grouping.author": "Auteur",
  "collections.grouping.artist": "Dessinateur",
  "collections.grouping.publisher": "Éditeur",
  "collections.grouping.imprint": "Collection",
  "collections.grouping.tag": "Étiquette",
  "collections.grouping.manual": "Manuelles",

  "collections.volumeShort": "t. {n}",

  "collections.accent.violet": "Violet",
  "collections.accent.sky": "Ciel",
  "collections.accent.emerald": "Émeraude",
  "collections.accent.amber": "Ambre",
  "collections.accent.pink": "Rose",
  "collections.accent.indigo": "Indigo",
  "collections.accent.red": "Rouge",
  "collections.accent.lime": "Citron vert",
};

export const de: Record<keyof typeof en, string> = {
  "collections.mosaic.empty": "Noch keine Bücher",

  "collections.kind.Book": "Buch",
  "collections.kind.BD": "Comic",
  "collections.kind.Manga": "Manga",

  "collections.grouping.series": "Reihe",
  "collections.grouping.author": "Autor",
  "collections.grouping.artist": "Zeichner",
  "collections.grouping.publisher": "Verlag",
  "collections.grouping.imprint": "Imprint",
  "collections.grouping.tag": "Schlagwort",
  "collections.grouping.manual": "Manuell",

  "collections.volumeShort": "Bd. {n}",

  "collections.accent.violet": "Violett",
  "collections.accent.sky": "Himmelblau",
  "collections.accent.emerald": "Smaragd",
  "collections.accent.amber": "Bernstein",
  "collections.accent.pink": "Pink",
  "collections.accent.indigo": "Indigo",
  "collections.accent.red": "Rot",
  "collections.accent.lime": "Limette",
};
