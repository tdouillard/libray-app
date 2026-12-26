import { noteStep } from "./breadcrumbs";

export type Rotation = 0 | 90 | 180 | 270;

interface DecodedPhoto {
  source: CanvasImageSource;
  width: number;
  height: number;
  free: () => void;
}

/** Decodes with an <img>, which every browser turns upright (EXIF) when it is drawn. */
async function decodeWithImage(file: Blob): Promise<DecodedPhoto> {
  noteStep("photo.decode.img");
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Could not open the image"));
      image.src = url;
    });
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  return {
    source: image,
    width: image.naturalWidth,
    height: image.naturalHeight,
    free: () => {
      URL.revokeObjectURL(url);
      // Lets go of the decoded photo at once: 50 MB for 12 megapixels.
      image.removeAttribute?.("src");
    },
  };
}

/** Decodes a photo, upright. Older Safari rejects the "from-image" option with a TypeError: an <img> does it there. */
async function decodePhoto(file: Blob): Promise<DecodedPhoto> {
  noteStep("photo.decode");
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bitmap, width: bitmap.width, height: bitmap.height, free: () => bitmap.close() };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return decodeWithImage(file);
  }
}

/** Decodes a photo (honouring EXIF orientation), downscales it and optionally rotates it. */
export async function photoToCanvas(file: Blob, maxSide: number, rotation: Rotation = 0): Promise<HTMLCanvasElement> {
  const photo = await decodePhoto(file);
  try {
    noteStep("photo.draw");
    const scale = Math.min(1, maxSide / Math.max(photo.width, photo.height));
    const w = Math.round(photo.width * scale);
    const h = Math.round(photo.height * scale);
    const canvas = document.createElement("canvas");
    const sideways = rotation === 90 || rotation === 270;
    canvas.width = sideways ? h : w;
    canvas.height = sideways ? w : h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available");
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(photo.source, -w / 2, -h / 2, w, h);
    return canvas;
  } finally {
    photo.free();
  }
}

export function canvasToJpeg(canvas: HTMLCanvasElement, quality = 0.85): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode the image"))), "image/jpeg", quality)
  );
}

/** Whether createImageBitmap can turn a photo upright. Only a TypeError says no: it is how a browser refuses the option. */
async function turnsUpright(): Promise<boolean> {
  try {
    (await createImageBitmap(new ImageData(1, 1), { imageOrientation: "from-image" })).close();
    return true;
  } catch (error) {
    return !(error instanceof TypeError);
  }
}

/**
 * The photo for a worker, which has no <img> to decode with: as it is, or redrawn upright (no EXIF left) when
 * createImageBitmap cannot turn it.
 */
export async function uprightPhoto(file: Blob, maxSide: number): Promise<Blob> {
  noteStep("photo.upright");
  return (await turnsUpright()) ? file : canvasToJpeg(await photoToCanvas(file, maxSide), 0.92);
}
