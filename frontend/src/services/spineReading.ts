import { editSimilarity, normToken, type Box, type OcrWord } from "./shelfAnalysis";

/**
 * Turns several OCR readings of one spine into one text. No single setting reads every spine: small print needs a
 * large scale, stylised titles a small one, coloured text another channel. Pure logic, no DOM.
 */

const letters = (text: string) => (text.match(/\p{L}/gu) ?? []).length;

/** How much two boxes cover each other, relative to the smaller one. */
function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0));
}

/**
 * Keeps the most trustworthy word at every place of the spine: the most confident one, words that several
 * readings agree on first. The boxes must be in the same coordinates for all readings.
 */
export function mergeReadings(readings: OcrWord[][]): OcrWord[] {
  const words = readings.flatMap((reading, from) =>
    reading
      .map((word) => ({ ...word, text: word.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""), from }))
      .filter((w) => (/^\d{1,3}$/.test(w.text) ? w.confidence >= 60 : letters(w.text) >= 2 && w.confidence >= (letters(w.text) >= 4 ? 30 : 60)))
  );
  const trust = (word: (typeof words)[number]) => {
    const agreeing = new Set(
      words.filter((o) => o.from !== word.from && normToken(o.text) === normToken(word.text) && overlap(o.box, word.box) > 0.3).map((o) => o.from)
    );
    return word.confidence + 25 * agreeing.size + Math.min(letters(word.text), 8);
  };
  const ranked = words.map((word) => ({ word, trust: trust(word) })).sort((a, b) => b.trust - a.trust);
  const kept: OcrWord[] = [];
  for (const { word } of ranked) {
    if (kept.every((k) => overlap(k.box, word.box) < 0.3)) kept.push({ text: word.text, confidence: word.confidence, box: word.box });
  }
  return kept;
}

/** Lines of words of about the same height, in reading order. */
function toLines(words: OcrWord[]): OcrWord[][] {
  const middle = (w: OcrWord) => (w.box.y0 + w.box.y1) / 2;
  const lines: OcrWord[][] = [];
  for (const word of [...words].sort((a, b) => a.box.x0 - b.box.x0)) {
    // Compare with the last word of the line only: the text may lean a little.
    const line = lines.find((l) => {
      const last = l[l.length - 1];
      return Math.abs(middle(last) - middle(word)) < 0.5 * Math.max(last.box.y1 - last.box.y0, word.box.y1 - word.box.y0);
    });
    if (line) line.push(word);
    else lines.push([word]);
  }
  return lines.sort((a, b) => a[0].box.x0 - b[0].box.x0 || middle(a[0]) - middle(b[0]));
}

const lineText = (line: OcrWord[]) => line.map((w) => w.text).join(" ");

/** The words in reading order, line by line. */
export const wordsToText = (words: OcrWord[]): string => toLines(words).map(lineText).join(" ");

/**
 * Two books of a series can look like one thick spine when nothing separates them. The name of the series is then
 * printed twice, one above the other: every line is a book.
 */
export function splitBooks(words: OcrWord[]): string[] {
  const lines = toLines(words);
  const long = (line: OcrWord[]) => line.filter((w) => letters(w.text) >= 5);
  const twice = lines.some((line, i) =>
    lines.slice(i + 1).some((other) => long(line).some((a) => long(other).some((b) => editSimilarity(a.text, b.text) >= 0.8 && Math.abs(a.box.x0 - b.box.x0) < 1.5)))
  );
  if (!twice) return [lines.map(lineText).join(" ")];
  return lines.filter((line) => long(line).length > 0).map(lineText);
}

/**
 * A series, an author or a publisher is printed on many spines of a shelf, and misread on some: "JEREMIAN" and
 * "HREMIAH" next to eight "JEREMIAH" are the same word. Rare spellings are replaced by the common one.
 */
export function repairSpellings(texts: string[]): string[] {
  const seenOn = new Map<string, number>();
  for (const text of texts) for (const word of new Set(text.split(" "))) seenOn.set(word, (seenOn.get(word) ?? 0) + 1);
  const common = [...seenOn].filter(([word, count]) => letters(word) >= 5 && count >= 3).sort((a, b) => b[1] - a[1]);
  return texts.map((text) =>
    text
      .split(" ")
      .map((word) => {
        if (letters(word) < 5) return word;
        const better = common.find(([other, count]) => other !== word && count >= 3 * (seenOn.get(word) ?? 0) && editSimilarity(other, word) >= 0.7);
        return better ? better[0] : word;
      })
      .join(" ")
  );
}

/**
 * Colour photo to grey along the colour axis that varies most: red letters on a black spine have almost the
 * same brightness, but not the same colour. `rgba` holds 4 bytes per pixel.
 */
export function contrastGray(rgba: ArrayLike<number>, pixels: number): Uint8ClampedArray {
  const step = Math.max(1, Math.floor(pixels / 4000));
  const mean = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < pixels; i += step, count += 1) for (let c = 0; c < 3; c += 1) mean[c] += rgba[i * 4 + c];
  for (let c = 0; c < 3; c += 1) mean[c] /= count;
  const cov = [0, 1, 2].map(() => [0, 0, 0]);
  for (let i = 0; i < pixels; i += step) {
    for (let a = 0; a < 3; a += 1) for (let b = 0; b < 3; b += 1) cov[a][b] += (rgba[i * 4 + a] - mean[a]) * (rgba[i * 4 + b] - mean[b]);
  }
  // Power iteration: converges to the main axis of the colours.
  let axis = [0.6, 0.6, 0.5];
  for (let n = 0; n < 30; n += 1) {
    const next = cov.map((row) => row[0] * axis[0] + row[1] * axis[1] + row[2] * axis[2]);
    const length = Math.hypot(...next);
    if (length < 1e-6) break;
    axis = next.map((v) => v / length);
  }
  if (axis[0] + axis[1] + axis[2] < 0) axis = axis.map((v) => -v);

  const values = new Float32Array(pixels);
  for (let i = 0; i < pixels; i += 1) values[i] = rgba[i * 4] * axis[0] + rgba[i * 4 + 1] * axis[1] + rgba[i * 4 + 2] * axis[2];
  const sorted = values.slice().sort();
  const lo = sorted[Math.floor(pixels * 0.01)];
  const hi = Math.max(sorted[Math.floor(pixels * 0.99)], lo + 1);
  return Uint8ClampedArray.from(values, (v) => ((v - lo) * 255) / (hi - lo));
}
