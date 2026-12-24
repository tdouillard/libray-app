import type { PixelImage, SpineBand } from "./spineDetection";

/** Paper or shelf kept around the print: the outline of a leaning spine is never exact. */
const SIDE_MARGIN = 0.02;
const END_MARGIN = 0.01;
/** When shrinking, each output pixel averages up to this many samples per side, so small print does not alias. */
const MAX_SUPERSAMPLE = 6;

/**
 * Straightens one spine: the quadrilateral between its two edges becomes a rectangle `height` px high. The top and
 * bottom lines are followed linearly, so a spine thicker at one end is straightened too. Samples outside the photo
 * repeat its border. Output is RGBA, fully opaque.
 */
export function cutSpinePixels(photo: PixelImage, band: SpineBand, height: number): { width: number; height: number; data: Uint8ClampedArray } {
  const { width: photoWidth, height: photoHeight, data, stride } = photo;
  const rows = Math.max(1, Math.round(height));
  const run = band.x1 > band.x0 ? band.x1 - band.x0 : 1;
  const meanThickness = Math.max(1, (band.bottom[0] - band.top[0] + band.bottom[1] - band.top[1]) / 2);
  const side = SIDE_MARGIN * meanThickness;
  const from = band.x0 - END_MARGIN * run;
  const span = run * (1 + 2 * END_MARGIN);
  const cols = Math.max(1, Math.round((rows * span) / (meanThickness + 2 * side)));
  // Source pixels per output pixel: the larger of the two directions decides how many samples to average.
  const scale = Math.max(span / cols, (meanThickness + 2 * side) / rows);
  const k = scale > 1 ? Math.min(MAX_SUPERSAMPLE, Math.ceil(scale)) : 1;

  const out = new Uint8ClampedArray(cols * rows * 4);
  const sum = new Float64Array(3);
  const lineAt = (line: [number, number], x: number) => line[0] + ((line[1] - line[0]) * (x - band.x0)) / run;

  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      sum.fill(0);
      for (let sj = 0; sj < k; sj += 1) {
        const v = (j + (sj + 0.5) / k) / rows;
        for (let si = 0; si < k; si += 1) {
          const x = from + ((i + (si + 0.5) / k) / cols) * span;
          const top = lineAt(band.top, x) - side;
          const bottom = lineAt(band.bottom, x) + side;
          // Bilinear sample of the photo.
          const sx = Math.min(photoWidth - 1, Math.max(0, x));
          const sy = Math.min(photoHeight - 1, Math.max(0, top + v * (bottom - top)));
          const x0 = Math.floor(sx);
          const y0 = Math.floor(sy);
          const x1 = Math.min(photoWidth - 1, x0 + 1);
          const y1 = Math.min(photoHeight - 1, y0 + 1);
          const fx = sx - x0;
          const fy = sy - y0;
          const a = (y0 * photoWidth + x0) * stride;
          const b = (y0 * photoWidth + x1) * stride;
          const c = (y1 * photoWidth + x0) * stride;
          const d = (y1 * photoWidth + x1) * stride;
          for (let ch = 0; ch < 3; ch += 1) {
            sum[ch] += (data[a + ch] * (1 - fx) + data[b + ch] * fx) * (1 - fy) + (data[c + ch] * (1 - fx) + data[d + ch] * fx) * fy;
          }
        }
      }
      const at = (j * cols + i) * 4;
      const count = k * k;
      out[at] = sum[0] / count;
      out[at + 1] = sum[1] / count;
      out[at + 2] = sum[2] / count;
      out[at + 3] = 255;
    }
  }
  return { width: cols, height: rows, data: out };
}
