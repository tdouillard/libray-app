/**
 * The picture kept with each book of a shelf photo. It is saved at the size the spine has on the photo, so that it
 * stays sharp on a phone: a 44 px picture shown at 56 CSS px is blurred on a 2.6 device-pixel screen. The three readers
 * (the device networks, Tesseract and Claude) use this rule. The progress previews are smaller: they are not kept.
 */

/** Never smaller than this, in px: the old size of the pictures. A smaller spine is enlarged to it. */
export const PICTURE_MIN_HEIGHT = 44;
/** Never taller than this, in px: beyond it the picture is only heavier. */
export const PICTURE_MAX_HEIGHT = 160;
/** The longest side of a picture, in px (a spine of a thick book, or of a box set). */
export const PICTURE_MAX_LONG = 1600;
export const PICTURE_QUALITY = 0.8;

/**
 * The height of the picture of a spine that is `thickness` px high on the photo: its own size, between the minimum and
 * the maximum. A spine smaller than the minimum is the one case enlarged, up to the minimum; never beyond the photo's pixels otherwise.
 */
export function pictureHeight(thickness: number): number {
  return Math.min(PICTURE_MAX_HEIGHT, Math.max(PICTURE_MIN_HEIGHT, Math.round(thickness)));
}
