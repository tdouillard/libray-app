import type { Matrix, Picture, Pixels } from "./types";

/** Same background as read_shelf.py's cuts: the grey that the detector and the readers were trained with. */
const GREY = "rgb(114, 114, 114)";

/** Every canvas ends up read pixel by pixel: kept out of the graphics chip, from which reading back is slow. */
const READ: CanvasRenderingContext2DSettings = { willReadFrequently: true };

type Source = ImageBitmap | OffscreenCanvas;

/**
 * Draws `source` through `matrix` (source pixels to output pixels) on a grey canvas. A reduction of more than 2
 * is done in halving steps first: drawImage alone aliases on a big shrink.
 */
function draw(source: Source, matrix: Matrix, width: number, height: number): OffscreenCanvas {
  let from: Source = source;
  let m = matrix;
  let scale = Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]));
  while (scale < 0.5) {
    const half = new OffscreenCanvas(Math.ceil(from.width / 2), Math.ceil(from.height / 2));
    const ctx = half.getContext("2d", READ)!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(from, 0, 0, half.width, half.height);
    from = half;
    // One pixel of the half-size copy is two pixels of the original.
    m = [m[0] * 2, m[1] * 2, m[2] * 2, m[3] * 2, m[4], m[5]];
    scale *= 2;
  }

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", READ)!;
  ctx.fillStyle = GREY;
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = "high";
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  ctx.drawImage(from, 0, 0);
  return canvas;
}

function wrap(source: Source, width: number, height: number): Picture {
  return {
    width,
    height,
    cut(matrix: Matrix, outWidth: number, outHeight: number): Pixels {
      const canvas = draw(source, matrix, outWidth, outHeight);
      const image = canvas.getContext("2d", READ)!.getImageData(0, 0, outWidth, outHeight);
      return { width: outWidth, height: outHeight, data: image.data };
    },
    cutPicture(matrix: Matrix, outWidth: number, outHeight: number): Picture {
      return wrap(draw(source, matrix, outWidth, outHeight), outWidth, outHeight);
    },
  };
}

/** A photo, decoded, that can be cut and turned on canvases. */
export function canvasPicture(source: ImageBitmap | OffscreenCanvas): Picture {
  return wrap(source, source.width, source.height);
}

/** Longest side kept of a photo: enough to read a whole shelf. A 50 megapixel photo takes 200 MB once decoded. */
export const MAX_PHOTO_SIDE = 4096;

/** The photo made smaller when it is huge, as a file the other workers can decode at little cost. */
export async function reducePhoto(bitmap: ImageBitmap): Promise<Blob | undefined> {
  const scale = MAX_PHOTO_SIDE / Math.max(bitmap.width, bitmap.height);
  if (scale >= 1) return undefined;
  const canvas = draw(bitmap, [scale, 0, 0, scale, 0, 0], Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
}
