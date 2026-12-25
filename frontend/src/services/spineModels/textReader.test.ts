import { describe, expect, it, vi } from "vitest";
import { decodeCtc, findLines, readLine, toTensor } from "./textReader";
import type { Matrix, Picture, Pixels, RunModel, Tensor, TextBox } from "./types";

const DICT = ["a", "b"];
/** blank, a, b, space */
const CLASSES = DICT.length + 2;

/** A [1, T, classes] output with the given class and probability at each step. */
function output(steps: Array<[number, number]>): Tensor {
  const data = new Float32Array(steps.length * CLASSES);
  steps.forEach(([cls, p], t) => {
    data[t * CLASSES + cls] = p;
  });
  return { data, dims: [1, steps.length, CLASSES] };
}

/** Certain classes, one per step. */
const certain = (...classes: number[]) => output(classes.map((cls) => [cls, 1]));

/** A picture whose pixels are `colour(x, y)` as [r, g, b]. `cut` samples nearest, for the diagonal matrices used here. */
function fakePicture(width: number, height: number, colour: (x: number, y: number) => number[] = () => [0, 0, 0]): Picture {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set([...colour(x, y), 255], (y * width + x) * 4);
  }
  const picture: Picture = {
    width,
    height,
    cut(matrix: Matrix, outWidth: number, outHeight: number) {
      const [a, d, e, f] = [matrix[0], matrix[3], matrix[4], matrix[5]];
      const out = new Uint8ClampedArray(outWidth * outHeight * 4).fill(114);
      for (let Y = 0; Y < outHeight; Y += 1) {
        for (let X = 0; X < outWidth; X += 1) {
          // The centre of each output pixel, mapped back into the picture
          const x = Math.floor((X + 0.5 - e) / a);
          const y = Math.floor((Y + 0.5 - f) / d);
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          out.set(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4), (Y * outWidth + X) * 4);
        }
      }
      return { width: outWidth, height: outHeight, data: out };
    },
    cutPicture() {
      throw new Error("not used by the reader");
    },
  };
  return picture;
}

describe("decodeCtc", () => {
  it("drops repeats, and keeps a letter repeated after a blank", () => {
    expect(decodeCtc(certain(1, 1, 1), DICT).text).toBe("a");
    expect(decodeCtc(certain(1, 0, 1), DICT).text).toBe("aa");
    expect(decodeCtc(certain(1, 1, 0, 1), DICT).text).toBe("aa");
    expect(decodeCtc(certain(1, 2, 2, 2), DICT).text).toBe("ab");
  });

  it("maps the last class to a space", () => {
    expect(decodeCtc(certain(1, 3, 2), DICT).text).toBe("a b");
  });

  it("writes the space the network only hints at between two letters", () => {
    const hinted = (space: number) => {
      const steps = output([[1, 1], [0, 1 - space], [2, 1]]);
      steps.data[CLASSES + CLASSES - 1] = space;
      return decodeCtc(steps, DICT);
    };
    expect(hinted(0.3)).toEqual({ text: "a b", confidence: 1 });
    expect(hinted(0.1).text).toBe("ab");
  });

  it("returns an empty line for blanks only", () => {
    expect(decodeCtc(certain(0, 0, 0), DICT)).toEqual({ text: "", confidence: 0 });
  });

  it("averages the probability of the kept characters only", () => {
    const decoded = decodeCtc(
      output([
        [1, 0.9],
        [0, 0.2],
        [2, 0.7],
      ]),
      DICT,
    );
    expect(decoded.text).toBe("ab");
    expect(decoded.confidence).toBeCloseTo(0.8, 6);
  });

  it("refuses a dict that does not match the classes", () => {
    expect(() => decodeCtc(certain(1), ["a"])).toThrow();
  });
});

describe("readLine", () => {
  it("feeds blue, green, red in that order, normalised to [-1, 1]", async () => {
    const picture = fakePicture(2, 48, () => [51, 0, 255]);
    const inputs: Tensor[] = [];
    const run: RunModel = async (input) => {
      inputs.push(input);
      return certain(1);
    };
    const read = await readLine(picture, { x0: 0, y0: 0, x1: 2, y1: 48 }, false, run, DICT);
    expect(read).toEqual({ text: "a", confidence: 1 });

    const [input] = inputs;
    const plane = 48 * 320;
    expect(input.dims).toEqual([1, 3, 48, 320]);
    expect(input.data[0]).toBeCloseTo(1, 6); // blue 255
    expect(input.data[plane]).toBeCloseTo(-1, 6); // green 0
    expect(input.data[2 * plane]).toBeCloseTo((51 / 255 - 0.5) / 0.5, 6); // red 51
  });

  it("pads lines narrower than 320 with zeros on the right", async () => {
    const picture = fakePicture(2, 48, () => [255, 255, 255]);
    const inputs: Tensor[] = [];
    await readLine(
      picture,
      { x0: 0, y0: 0, x1: 2, y1: 48 },
      false,
      async (input) => {
        inputs.push(input);
        return certain(0);
      },
      DICT,
    );
    const [input] = inputs;
    expect(input.data[1]).toBeCloseTo(1, 6);
    expect(input.data[2]).toBe(0);
    expect(input.data[319]).toBe(0);
  });

  it("keeps lines wider than 320 without padding", async () => {
    const picture = fakePicture(700, 48);
    const inputs: Tensor[] = [];
    await readLine(
      picture,
      { x0: 0, y0: 0, x1: 700, y1: 48 },
      false,
      async (input) => {
        inputs.push(input);
        return certain(0);
      },
      DICT,
    );
    expect(inputs[0].dims).toEqual([1, 3, 48, 700]);
  });

  it("turns the box by 180 degrees with one cut when upside down", async () => {
    // Pixel (x, y) is [60x, 100y, 0]: the top-left of a turned line is the bottom-right of the box
    const picture = fakePicture(4, 2, (x, y) => [x * 60, y * 100, 0]);
    const cut = vi.spyOn(picture, "cut");
    const box: TextBox = { x0: 0, y0: 0, x1: 4, y1: 2 };
    const inputs: Tensor[] = [];
    const run: RunModel = async (input) => {
      inputs.push(input);
      return certain(0);
    };
    await readLine(picture, box, false, run, DICT);
    await readLine(picture, box, true, run, DICT);
    expect(cut).toHaveBeenCalledTimes(2);

    const plane = 48 * 320;
    const [straight, turned] = inputs;
    expect(straight.data[2 * plane]).toBeCloseTo(-1, 6); // red of pixel (0, 0) is 0
    expect(turned.data[2 * plane]).toBeCloseTo((180 / 255 - 0.5) / 0.5, 6); // red of pixel (3, 1)
    expect(turned.data[plane]).toBeCloseTo((100 / 255 - 0.5) / 0.5, 6); // green of pixel (3, 1)
  });
});

/** A probability region, x1 and y1 exclusive. */
interface Rect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  value: number;
}

/** A fake detector: a probability map painted with the rectangles, at the size of its input. */
function detector(rects: Rect[]) {
  const inputs: Tensor[] = [];
  const run: RunModel = async (input) => {
    inputs.push(input);
    const height = input.dims[2];
    const width = input.dims[3];
    const data = new Float32Array(width * height);
    for (const r of rects) {
      for (let y = r.y0; y < r.y1; y += 1) {
        for (let x = r.x0; x < r.x1; x += 1) data[y * width + x] = r.value;
      }
    }
    return { data, dims: [1, 1, height, width] };
  };
  return { run, inputs };
}

/** Kept by the threshold and the mean, dropped as weak, too thin, and below the threshold. The two 0.9 squares touch
 * only at a corner, so they are one region. */
const SPINE_MAP: Rect[] = [
  { x0: 10, x1: 30, y0: 20, y1: 30, value: 0.9 },
  { x0: 100, x1: 110, y0: 50, y1: 60, value: 0.9 },
  { x0: 110, x1: 120, y0: 60, y1: 70, value: 0.9 },
  { x0: 200, x1: 220, y0: 100, y1: 110, value: 0.5 },
  { x0: 250, x1: 252, y0: 30, y1: 60, value: 0.9 },
  { x0: 150, x1: 160, y0: 10, y1: 20, value: 0.2 },
];

/** Output of ml/ocr.find_lines on SPINE_MAP with a 64 x 32 picture (run in Python with a fake detector). */
const PYTHON_BOXES: TextBox[] = [
  { x0: 1, y0: 3, x1: 7, y1: 7 },
  { x0: 18.5, y0: 8.5, x1: 25.5, y1: 15.5 },
];

function expectBoxes(actual: TextBox[], expected: TextBox[]) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((box, i) => {
    expect(box.x0).toBeCloseTo(expected[i].x0, 6);
    expect(box.y0).toBeCloseTo(expected[i].y0, 6);
    expect(box.x1).toBeCloseTo(expected[i].x1, 6);
    expect(box.y1).toBeCloseTo(expected[i].y1, 6);
  });
}

describe("findLines", () => {
  it("finds the regions of the reference, with the same boxes", async () => {
    const { run } = detector(SPINE_MAP);
    expectBoxes(await findLines(fakePicture(64, 32), run), PYTHON_BOXES);
  });

  it("finds nothing on an empty map", async () => {
    const { run } = detector([]);
    expect(await findLines(fakePicture(64, 32), run)).toEqual([]);
  });

  it("maps boxes back to the picture pixels, scale per axis", async () => {
    // 100 x 32 picture: the map is 512 x 160, so x is scaled by 5.12 and y by 5
    const { run } = detector([{ x0: 100, x1: 120, y0: 50, y1: 60, value: 0.9 }]);
    const [box] = await findLines(fakePicture(100, 32), run);
    expect(box.x0).toBeCloseTo(95 / 5.12, 6);
    expect(box.y0).toBeCloseTo(9, 6);
    expect(box.x1).toBeCloseTo(125 / 5.12, 6);
    expect(box.y1).toBeCloseTo(13, 6);
  });

  it("feeds blue, green, red as normalised ImageNet values, in a [1, 3, H, W] tensor", async () => {
    const { run, inputs } = detector([]);
    await findLines(fakePicture(64, 32, () => [51, 0, 255]), run);
    const [input] = inputs;
    const plane = input.dims[2] * input.dims[3];
    expect(input.dims).toEqual([1, 3, 160, 320]);
    expect(input.data[0]).toBeCloseTo((1 - 0.485) / 0.229, 5); // blue
    expect(input.data[plane]).toBeCloseTo((0 - 0.456) / 0.224, 5); // green
    expect(input.data[2 * plane]).toBeCloseTo((0.2 - 0.406) / 0.225, 5); // red
  });
});

/** The tensor as written before the lookup table: one division and one normalisation for every value. */
function formulaTensor(pixels: Pixels, width: number, mean: number[], std: number[]): Float32Array {
  const { height, data } = pixels;
  const plane = height * width;
  const out = new Float32Array(3 * plane);
  for (let c = 0; c < 3; c += 1) {
    const byte = 2 - c;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < pixels.width; x += 1) {
        const value = data[(y * pixels.width + x) * 4 + byte] / 255;
        out[c * plane + y * width + x] = (value - mean[c]) / std[c];
      }
    }
  }
  return out;
}

describe("toTensor", () => {
  const DET_MEAN = [0.485, 0.456, 0.406];
  const DET_STD = [0.229, 0.224, 0.225];
  const REC_MEAN = [0.5, 0.5, 0.5];
  const REC_STD = [0.5, 0.5, 0.5];

  it("gives the same bits as the formula, with every byte value and the padding", () => {
    // 256 columns: each byte value once per channel, in every channel
    const wide: Pixels = { width: 256, height: 2, data: new Uint8ClampedArray(256 * 2 * 4) };
    for (let p = 0; p < 256 * 2; p += 1) {
      const value = p % 256;
      wide.data.set([value, (value * 7) % 256, (value * 13) % 256, 255], p * 4);
    }
    for (const [pixels, width, mean, std] of [
      [wide, 256, DET_MEAN, DET_STD],
      [wide, 320, REC_MEAN, REC_STD],
    ] as const) {
      const got = toTensor(pixels, width, [...mean], [...std]);
      expect(got.dims).toEqual([1, 3, pixels.height, width]);
      expect(new Uint8Array(got.data.buffer)).toEqual(new Uint8Array(formulaTensor(pixels, width, [...mean], [...std]).buffer));
    }
  });

  it("writes zeros in the padding, right of the picture", () => {
    const pixels: Pixels = { width: 2, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]) };
    const got = toTensor(pixels, 4, REC_MEAN, REC_STD);
    // channel 0 (blue) of the picture pixels, then the padding of that row
    expect(Array.from(got.data.slice(0, 4))).toEqual([1, -1, 0, 0]);
  });
});
