/* Messages of the shelfQuality part of the shelf photo scan: the advice on a photo that is blurry or holds too many books. fr and de must define every en key (the type enforces it). */
export const en = {
  "scan.quality.blurry": "This photo is blurry: {read} of {total} books could be read. Hold the phone still, in good light, and take it again.",
  "scan.quality.tooMany": "Too many books on one photo: {read} of {total} could be read. Take one photo per shelf compartment, closer.",
};

export const fr: Record<keyof typeof en, string> = {
  "scan.quality.blurry": "Cette photo est floue : {read} livre(s) sur {total} ont pu être lus. Tenez le téléphone immobile, à bonne lumière, et reprenez la photo.",
  "scan.quality.tooMany": "Trop de livres sur une seule photo : {read} sur {total} ont pu être lus. Prenez une photo par compartiment de l’étagère, de plus près.",
};

export const de: Record<keyof typeof en, string> = {
  "scan.quality.blurry": "Dieses Foto ist unscharf: {read} von {total} Büchern konnten gelesen werden. Halten Sie das Telefon ruhig, bei gutem Licht, und fotografieren Sie erneut.",
  "scan.quality.tooMany": "Zu viele Bücher auf einem Foto: {read} von {total} konnten gelesen werden. Fotografieren Sie jedes Regalfach einzeln, näher heran.",
};
