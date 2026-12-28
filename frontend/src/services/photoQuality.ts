import { photoToCanvas } from "./image";

/**
 * Tells why a shelf photo is not read: it is blurry (a shaky hand), or it holds more books than one photo can show.
 * The pure functions work on gray pixels, so they are tested without a browser; inspectPhoto is the thin DOM wrapper.
 */

/** The long side the sharpness is measured at: the same whatever the size of the photo. */
const SHARP_SIDE = 1000;
/** The long side of the thumb kept with the photo: a small picture for the list. */
const THUMB_SIDE = 160;
const THUMB_QUALITY = 0.7;
/** Side of the square tiles the photo is cut into, on the measured photo. */
const TILE = 32;
/** Share of the tiles kept: the ones with the strongest edges in a direction. */
const KEPT_TILES = 0.2;
/**
 * Distance, in pixels, between the two samples of a step. A sharp edge makes the same jump over 1 pixel and over
 * this distance; a blurred one jumps far less over 1 pixel than over this distance.
 */
const STEP = 5;
/**
 * Below this sharpness the photo is taken as blurry. Calibrated on 19 photos of shelves: the two blurred ones read
 * 0.37 and 0.41, the least sharp of the other 17 reads 0.48; the threshold sits between them.
 */
const BLUR_BELOW = 0.45;

/** Shrinks a gray photo so its long side is `maxSide` at most: each new pixel is the mean of the ones it covers. */
function shrink(gray: Uint8ClampedArray, width: number, height: number, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  if (scale === 1) return { data: gray, width, height };
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const sum = new Float64Array(w * h);
  const count = new Uint32Array(w * h);
  for (let y = 0; y < height; y++) {
    const row = Math.floor((y * h) / height) * w;
    for (let x = 0; x < width; x++) {
      const cell = row + Math.floor((x * w) / width);
      sum[cell] += gray[y * width + x];
      count[cell] += 1;
    }
  }
  const data = new Uint8ClampedArray(w * h);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(sum[i] / count[i]);
  return { data, width: w, height: h };
}

/**
 * How sharp the photo is: about 1 on sharp edges, lower as they blur. The ratio compares the steepest jump of the
 * pixels next to each other with the steepest jump over STEP pixels: on a sharp edge both are the same, on a blur
 * the second is much bigger. It is measured along x and along y apart, on the tiles with the strongest edges in
 * that direction (a flat wall says nothing about the focus), and the lower of the two is kept: a motion blur
 * spoils one direction only. Taking the edges of each direction keeps the content (stacked spines have horizontal
 * edges, standing ones vertical) from deciding. A photo with no edge at all is not called blurry: returns 1.
 */
export function sharpness(gray: Uint8ClampedArray, width: number, height: number): number {
  const { data, width: w, height: h } = shrink(gray, width, height, SHARP_SIDE);
  const tiles: Array<{ x1: number; xs: number; y1: number; ys: number }> = [];

  for (let y0 = 0; y0 + TILE <= h; y0 += TILE) {
    for (let x0 = 0; x0 + TILE <= w; x0 += TILE) {
      let x1 = 0;
      let xs = 0;
      let y1 = 0;
      let ys = 0;
      for (let dy = 0; dy < TILE; dy++) {
        for (let dx = 0; dx < TILE; dx++) {
          const i = (y0 + dy) * w + x0 + dx;
          if (dx + 1 < TILE) x1 = Math.max(x1, Math.abs(data[i + 1] - data[i]));
          if (dx + STEP < TILE) xs = Math.max(xs, Math.abs(data[i + STEP] - data[i]));
          if (dy + 1 < TILE) y1 = Math.max(y1, Math.abs(data[i + w] - data[i]));
          if (dy + STEP < TILE) ys = Math.max(ys, Math.abs(data[i + STEP * w] - data[i]));
        }
      }
      tiles.push({ x1, xs, y1, ys });
    }
  }

  const sharpAlong = (step: "xs" | "ys", pixel: "x1" | "y1") => {
    const edges = tiles.filter((tile) => tile[step] > 0).sort((a, b) => b[step] - a[step]);
    if (edges.length === 0) return 1;
    const kept = edges.slice(0, Math.max(1, Math.ceil(tiles.length * KEPT_TILES)));
    const ratios = kept.map((tile) => tile[pixel] / tile[step]).sort((a, b) => a - b);
    return ratios[Math.floor(ratios.length / 2)];
  };
  return Math.min(sharpAlong("xs", "x1"), sharpAlong("ys", "y1"));
}

/** The gray level of RGBA pixels (as canvas getImageData gives them), with the usual luma weights. */
export function grayOf(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(rgba.length / 4);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000;
  }
  return gray;
}

/** What the photo looks like: whether it is blurry, and a small picture of it for the list. */
export interface PhotoLook {
  blurry: boolean;
  /** Small JPEG data URL. Missing when the photo could not be drawn. */
  thumb?: string;
}

/** One photo at a time: ten photos picked together would be decoded at once, more than an iPad has memory for. */
let previous: Promise<unknown> = Promise.resolve();

/**
 * Looks at the photo once: its blur and its thumb, from one decode. Never throws: a photo that cannot be decoded, or
 * a browser without canvas (the tests), is not called blurry and has no thumb.
 */
export function inspectPhoto(photo: Blob): Promise<PhotoLook> {
  const looked = previous.then(() => look(photo));
  previous = looked;
  return looked;
}

async function look(photo: Blob): Promise<PhotoLook> {
  let canvas: HTMLCanvasElement;
  try {
    canvas = await photoToCanvas(photo, SHARP_SIDE);
  } catch {
    return { blurry: false };
  }
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) return { blurry: false };
    const { width, height } = canvas;
    const { data } = ctx.getImageData(0, 0, width, height);
    const blurry = sharpness(grayOf(data), width, height) < BLUR_BELOW;
    return { blurry, thumb: thumbOf(canvas) };
  } catch {
    return { blurry: false };
  } finally {
    // The decoded pixels go at once: the next photo is decoded after this one.
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** A small JPEG of the decoded photo. Missing when the thumb cannot be drawn: the blur is still known. */
function thumbOf(canvas: HTMLCanvasElement): string | undefined {
  try {
    const scale = Math.min(1, THUMB_SIDE / Math.max(canvas.width, canvas.height));
    const thumb = document.createElement("canvas");
    thumb.width = Math.max(1, Math.round(canvas.width * scale));
    thumb.height = Math.max(1, Math.round(canvas.height * scale));
    thumb.getContext("2d")?.drawImage(canvas, 0, 0, thumb.width, thumb.height);
    const url = thumb.toDataURL("image/jpeg", THUMB_QUALITY);
    thumb.width = 0;
    thumb.height = 0;
    return url;
  } catch {
    return undefined;
  }
}

/** From this many books on one photo, the spines are often too small to be read well. */
const MANY_SPINES = 45;

/**
 * What to tell the user about a photo, or nothing. Nothing when most spines were read: a warning on a good scan is
 * noise. Blur comes first when both apply: holding still is the fix that helps every book on the photo.
 */
export function adviceFor(facts: { blurry: boolean; spines: number; titled: number }): "blurry" | "tooMany" | undefined {
  const { blurry, spines, titled } = facts;
  // Half of the spines or more read (or no spine at all): nothing to say.
  if (titled * 2 >= spines) return undefined;
  if (blurry) return "blurry";
  return spines >= MANY_SPINES ? "tooMany" : undefined;
}
