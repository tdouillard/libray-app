import { adviceFor, grayOf, isBlurry, sharpness } from "./photoQuality";

/** Vertical stripes of `period` pixels, sharp: a dark and a light band, with one edge per band. */
function stripes(width: number, height: number, period: number): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) gray[y * width + x] = Math.floor(x / period) % 2 === 0 ? 40 : 210;
  }
  return gray;
}

/** A box blur of `radius` pixels along x (a shaken hand moving sideways) or along y. */
function blur(gray: Uint8ClampedArray, width: number, height: number, radius: number, axis: "x" | "y"): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gray.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let count = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = axis === "x" ? x + k : x;
        const sy = axis === "y" ? y + k : y;
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
        sum += gray[sy * width + sx];
        count += 1;
      }
      out[y * width + x] = Math.round(sum / count);
    }
  }
  return out;
}

/** A photo of books: a grid of stripes that also has horizontal edges, like a shelf of spines. */
function shelf(width: number, height: number, scale = 1): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const band = Math.floor(y / (30 * scale)) % 3;
      const stripe = Math.floor(x / (12 * scale)) % 2;
      gray[y * width + x] = band === 0 ? 230 : stripe === 0 ? 60 : 150;
    }
  }
  return gray;
}

describe("sharpness", () => {
  it("reads sharp edges as sharp, in any direction", () => {
    expect(sharpness(stripes(600, 600, 12), 600, 600)).toBeGreaterThan(0.9);
    expect(sharpness(shelf(600, 600), 600, 600)).toBeGreaterThan(0.9);
  });

  it("reads a blur along one direction as blurry, even when the other direction is sharp", () => {
    const sharp = stripes(600, 600, 12);
    const blurredX = blur(sharp, 600, 600, 4, "x");
    expect(sharpness(blurredX, 600, 600)).toBeLessThan(0.45);
  });

  it("reads a blur along y as blurry too", () => {
    const sharp = shelf(600, 600);
    expect(sharpness(blur(sharp, 600, 600, 4, "y"), 600, 600)).toBeLessThan(0.45);
  });

  it("gives the same answer for the same photo at another size", () => {
    const small = sharpness(shelf(600, 600), 600, 600);
    const big = sharpness(shelf(1200, 1200, 2), 1200, 1200);
    expect(Math.abs(small - big)).toBeLessThan(0.1);
  });

  it("does not call a photo without any edge blurry", () => {
    expect(sharpness(new Uint8ClampedArray(400 * 400).fill(180), 400, 400)).toBe(1);
  });

  it("does not depend on a flat part of the photo", () => {
    // Half of the photo is a plain wall: the tiles with edges decide, as before.
    const width = 600;
    const height = 600;
    const sharp = stripes(width, height, 12);
    for (let y = 0; y < height; y++) for (let x = 0; x < width / 2; x++) sharp[y * width + x] = 200;
    expect(sharpness(sharp, width, height)).toBeGreaterThan(0.9);
  });
});

describe("grayOf", () => {
  it("weights the colours as luma", () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
    expect(Array.from(grayOf(rgba))).toEqual([76, 150, 29, 255]);
  });
});

describe("isBlurry", () => {
  it("is false when the photo cannot be decoded (no canvas, as in the tests)", async () => {
    await expect(isBlurry(new Blob(["not a photo"], { type: "image/jpeg" }))).resolves.toBe(false);
  });
});

describe("adviceFor", () => {
  it("says nothing when most spines are read, whatever the photo", () => {
    expect(adviceFor({ blurry: true, spines: 40, titled: 20 })).toBeUndefined();
    expect(adviceFor({ blurry: false, spines: 120, titled: 60, medianThickness: 8 })).toBeUndefined();
    expect(adviceFor({ blurry: true, spines: 0, titled: 0 })).toBeUndefined();
  });

  it("says the photo is blurry when it is blurry and fewer than half of the spines are read", () => {
    expect(adviceFor({ blurry: true, spines: 30, titled: 10 })).toBe("blurry");
  });

  it("says nothing about the blur of a photo that reads well enough", () => {
    expect(adviceFor({ blurry: true, spines: 30, titled: 16 })).toBeUndefined();
    expect(adviceFor({ blurry: false, spines: 30, titled: 5 })).toBeUndefined();
  });

  it("says there are too many books when the photo holds 45 spines or more and few are read", () => {
    expect(adviceFor({ blurry: false, spines: 120, titled: 20 })).toBe("tooMany");
    expect(adviceFor({ blurry: false, spines: 44, titled: 20 })).toBeUndefined();
  });

  it("says there are too many books when the spines are too thin to read", () => {
    expect(adviceFor({ blurry: false, spines: 20, titled: 4, medianThickness: 12 })).toBe("tooMany");
    expect(adviceFor({ blurry: false, spines: 20, titled: 4, medianThickness: 20 })).toBeUndefined();
  });

  it("gives the blur first when both apply", () => {
    expect(adviceFor({ blurry: true, spines: 120, titled: 20, medianThickness: 10 })).toBe("blurry");
  });
});
