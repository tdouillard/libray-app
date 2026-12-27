import { describe, expect, it } from "vitest";
import { bestSupported, convexIntersectionArea, corners, detectSpines, joinPieces, overlap, pyRound, settle, suppress, type Box } from "./spineDetector";
import type { Matrix, Picture, Point, RunModel } from "./types";

const SIZE = 1024;
/** Cells of the network: one answer every 8 pixels. */
const STEP = 8;
const GRID = SIZE / STEP;

/** Overlap of random box pairs from detect._overlap (ml/detect.py), made by a throwaway script on the same boxes. */
const PYTHON_OVERLAPS: [Box, Box, number][] = [
  [[37.505728, 53.832828, 39.681542, 14.359531, -1.255592], [52.413207, 0.315918, 41.776507, 40.665194, -0.201471], 0.0],
  [[18.181946, 16.705537, 15.724001, 24.47351, 0.028578], [26.525584, 0.574962, 19.405454, 26.865634, -0.745145], 0.12045158278793047],
  [[12.918522, 9.612722, 32.176822, 6.021332, -2.917407], [10.675351, -20.588394, 42.915328, 6.643824, -2.849421], 0.0],
  [[29.812406, 14.850895, 4.542525, 12.850499, 1.206573], [12.036403, 22.172179, 4.171775, 42.182196, -2.171085], 0.12162400526087798],
  [[16.055958, 52.819929, 27.450377, 42.968911, 0.877869], [32.361839, 34.254193, 28.353908, 43.236083, 0.492987], 0.40862162392415885],
  [[21.675844, 35.891044, 6.725576, 21.831063, -1.111895], [19.410458, 44.085967, 6.07694, 30.192323, -0.248782], 0.3324304949850868],
  [[36.303375, 38.279795, 35.116711, 10.936249, -0.375022], [14.373838, 24.149898, 8.448388, 48.52009, -1.790682], 0.0],
  [[40.30591, 18.025205, 44.207543, 34.461878, -2.314626], [55.390089, 26.298052, 58.492478, 36.384, -2.464743], 0.722973581348512],
  [[11.54781, 55.674341, 29.407018, 12.305415, 2.413101], [9.180399, 42.305535, 26.496614, 11.428829, 3.112777], 0.13564210255777387],
  [[2.283437, 52.573128, 25.51559, 29.191219, -1.117381], [45.079495, 1.511812, 21.120523, 5.396114, -2.369439], 0.0],
  [[58.028894, 39.465644, 23.698131, 28.092045, 2.342429], [48.048216, 31.978321, 27.180512, 24.842667, 2.236586], 0.49811951707711305],
  [[45.914843, 54.550759, 10.948865, 46.937292, -3.109053], [46.338285, 41.896943, 7.767248, 43.892138, -2.525813], 0.4331410291725949],
  [[0.856271, 37.707717, 40.479088, 27.598165, 1.419054], [13.585409, 11.911269, 20.70384, 12.252677, -0.967225], 0.14613023742046793],
  [[56.887444, 34.399963, 19.643131, 16.490133, 2.840248], [71.877229, 51.700449, 19.887062, 16.769358, 2.744328], 0.0],
  [[44.566045, 34.839172, 23.625877, 44.396642, -0.555144], [37.053168, 19.50647, 22.302769, 45.089756, 0.024409], 0.5323773898098557],
  [[15.059955, 48.362349, 35.117675, 36.985952, 0.81444], [58.293643, 19.960888, 22.320676, 13.333941, -2.82301], 0.0],
  [[12.774492, 54.927864, 42.647766, 9.170664, 0.652063], [29.661758, 37.479572, 48.081944, 7.752215, -0.404549], 0.03427570005808884],
  [[27.950402, 37.686051, 33.220404, 12.458912, -2.752881], [21.478834, 35.971213, 41.597841, 14.751245, -1.951562], 0.554094253500563],
  [[54.801292, 48.122195, 44.373803, 28.071991, 2.611514], [2.799134, 1.81733, 4.929916, 15.627359, -1.579783], 0.0],
  [[11.2502, 34.023349, 5.793349, 31.157842, -2.098514], [22.847566, 32.334848, 4.915402, 42.084057, -1.599803], 0.329835056435871],
];

/** A photo the fake picture pretends to be, and a model that finds `spines` on it (photo pixels, angle 0 unless told). */
interface FakeSpine {
  at: Point;
  width: number;
  height: number;
  score: number;
  angle?: number;
}

function scene(width: number, height: number, spines: FakeSpine[]) {
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  const photo: Picture = {
    width,
    height,
    cut(m, w, h) {
      matrix = m;
      const data = new Uint8ClampedArray(w * h * 4);
      for (let p = 0; p < w * h; p += 1) data.set([255, 51, 0, 255], p * 4);
      return { width: w, height: h, data };
    },
    cutPicture() {
      throw new Error("not used");
    },
  };
  const anchors = GRID * GRID;
  const run: RunModel = async (input) => {
    expect(input.dims).toEqual([1, 3, SIZE, SIZE]);
    // Planar: the red plane is all 1, the green plane 51 / 255, the blue plane 0.
    expect(input.data[0]).toBe(1);
    expect(input.data[SIZE * SIZE]).toBeCloseTo(51 / 255, 6);
    expect(input.data[2 * SIZE * SIZE]).toBe(0);

    // Channel-major output: like the network, the cells in the middle of a spine answer with its box.
    const data = new Float32Array(6 * anchors);
    for (const spine of spines) {
      const cx = matrix[0] * spine.at[0] + matrix[4];
      const cy = matrix[3] * spine.at[1] + matrix[5];
      const [w, h, angle] = [spine.width * matrix[0], spine.height * matrix[0], spine.angle ?? 0];
      for (let i = 0; i < anchors; i += 1) {
        const dx = ((i % GRID) + 0.5) * STEP - cx;
        const dy = (Math.floor(i / GRID) + 0.5) * STEP - cy;
        const along = dx * Math.cos(angle) + dy * Math.sin(angle);
        const across = -dx * Math.sin(angle) + dy * Math.cos(angle);
        const [length, thickness, x, y] = w >= h ? [w, h, along, across] : [h, w, across, along];
        if (Math.abs(x) > 0.38 * length || Math.abs(y) > Math.max(0.27 * thickness, 0.55 * STEP)) continue;
        [cx, cy, w, h, spine.score, angle].forEach((v, c) => (data[c * anchors + i] = v));
      }
    }
    return { data, dims: [1, 6, anchors] };
  };
  return { photo, run };
}

function bounds(quad: Point[]) {
  const xs = quad.map(([x]) => x);
  const ys = quad.map(([, y]) => y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

describe("overlap", () => {
  it("is 1 for identical boxes", () => {
    expect(overlap([10, 20, 30, 10, 0.3], [10, 20, 30, 10, 0.3])).toBeCloseTo(1, 9);
  });

  it("is 0 for disjoint boxes, far apart and close", () => {
    expect(overlap([0, 0, 10, 10, 0], [50, 0, 10, 10, 0])).toBe(0);
    // Centres 6 apart, boxes 2 thick: the bounding check passes, the polygons do not meet.
    expect(overlap([0, 0, 10, 2, 0], [0, 6, 10, 2, 0])).toBe(0);
  });

  it("divides by the smaller box", () => {
    expect(overlap([0, 0, 4, 4, 0], [0, 0, 2, 2, 0])).toBeCloseTo(1, 9);
  });

  it("gives 2 * (sqrt 2 - 1) for a square against itself turned by 45 degrees", () => {
    // Square of side 2 and the same turned by 45 degrees (a diamond with tips at sqrt 2): the square minus its four
    // corners, each corner triangle having legs 2 - sqrt 2. Area 4 - 4 * (2 - sqrt 2)^2 / 2 = 8 * (sqrt 2 - 1).
    const area = 8 * (Math.SQRT2 - 1);
    expect(convexIntersectionArea(corners([0, 0, 2, 2, 0]), corners([0, 0, 2, 2, Math.PI / 4]))).toBeCloseTo(area, 9);
    expect(overlap([0, 0, 2, 2, 0], [0, 0, 2, 2, Math.PI / 4])).toBeCloseTo(area / 4, 9);
  });

  it("matches detect._overlap on random box pairs", () => {
    for (const [a, b, expected] of PYTHON_OVERLAPS) {
      expect(Math.abs(overlap(a, b) - expected)).toBeLessThanOrEqual(0.01);
    }
  });
});

describe("suppress", () => {
  it("removes duplicates and keeps the best score", () => {
    const boxes: Box[] = [
      [0, 0, 20, 10, 0],
      [1, 0.5, 20, 10, 0],
      [100, 0, 20, 10, 0],
    ];
    expect(suppress(boxes, [0.8, 0.9, 0.5])).toEqual([1, 2]);
  });
});

describe("joinPieces", () => {
  it("joins two overlapping pieces of a long thin spine", () => {
    const boxes: Box[] = [
      [0, 0, 40, 8, 0],
      [35, 0, 40, 8, 0],
    ];
    const [joined] = joinPieces(boxes, [0]);
    expect(joined[0]).toBeCloseTo(17.5, 9);
    expect(joined[2]).toBeCloseTo(75, 9);
    expect(joined[3]).toBeCloseTo(8, 9);
  });

  it("does not join a neighbour that is much thicker or lies on another line", () => {
    const boxes: Box[] = [
      [0, 0, 40, 8, 0],
      [25, 0, 40, 20, 0],
      [0, 30, 40, 8, 0],
    ];
    const [joined] = joinPieces(boxes, [0]);
    expect(joined[0]).toBeCloseTo(0, 9);
    expect(joined[2]).toBeCloseTo(40, 9);
  });
});

describe("pyRound", () => {
  it("rounds halves to the even neighbour, like Python", () => {
    expect([pyRound(2.5), pyRound(3.5), pyRound(-0.1), pyRound(266.4), pyRound(2.6)]).toEqual([2, 4, 0, 266, 3]);
  });
});

describe("detectSpines", () => {
  it("maps spines back to photo pixels on a landscape photo, left to right", async () => {
    const { photo, run } = scene(1000, 500, [
      { at: [700, 250], width: 80, height: 30, score: 0.9 },
      { at: [200, 120], width: 80, height: 30, score: 0.8 },
    ]);
    const found = await detectSpines(photo, run);
    expect(found).toHaveLength(2);
    const [left, right] = found.map((spine) => bounds(spine.quad));
    expect(left.minX).toBeCloseTo(160, 4);
    expect(left.maxX).toBeCloseTo(240, 4);
    expect(left.minY).toBeCloseTo(105, 4);
    expect(left.maxY).toBeCloseTo(135, 4);
    expect(right.minX).toBeCloseTo(660, 4);
    expect(right.maxX).toBeCloseTo(740, 4);
    expect(right.minY).toBeCloseTo(235, 4);
    expect(right.maxY).toBeCloseTo(265, 4);
    expect(found[0].score).toBeGreaterThan(0.6);
  });

  it("maps a tall spine back on a portrait photo", async () => {
    const { photo, run } = scene(500, 1000, [{ at: [250, 800], width: 40, height: 200, score: 0.9 }]);
    const [spine] = await detectSpines(photo, run);
    const box = bounds(spine.quad);
    expect(box.minX).toBeCloseTo(230, 4);
    expect(box.maxX).toBeCloseTo(270, 4);
    expect(box.minY).toBeCloseTo(700, 4);
    expect(box.maxY).toBeCloseTo(900, 4);
  });

  it("returns a spine found in two pieces once, over its whole length", async () => {
    const { photo, run } = scene(500, 500, [
      { at: [250, 150], width: 30, height: 200, score: 0.9 },
      { at: [250, 320], width: 30, height: 200, score: 0.8 },
    ]);
    const found = await detectSpines(photo, run);
    expect(found).toHaveLength(1);
    const box = bounds(found[0].quad);
    expect(box.minY).toBeCloseTo(50, 3);
    expect(box.maxY).toBeCloseTo(420, 3);
  });

  it("keeps two books on the same line of two shelves apart", async () => {
    const { photo, run } = scene(500, 700, [
      { at: [250, 170], width: 30, height: 240, score: 0.9 },
      { at: [250, 420], width: 30, height: 240, score: 0.9 },
    ]);
    const found = await detectSpines(photo, run);
    const ends = found.map((spine) => bounds(spine.quad)).sort((a, b) => a.minY - b.minY);
    expect(ends).toHaveLength(2);
    expect(ends[0].minY).toBeCloseTo(50, 3);
    expect(ends[0].maxY).toBeCloseTo(290, 3);
    expect(ends[1].minY).toBeCloseTo(300, 3);
    expect(ends[1].maxY).toBeCloseTo(540, 3);
  });

  it("drops scores under minScore", async () => {
    const make = () => scene(500, 500, [{ at: [250, 250], width: 40, height: 100, score: 0.5 }]);
    const strict = make();
    expect(await detectSpines(strict.photo, strict.run, 0.6)).toEqual([]);
    const loose = make();
    expect(await detectSpines(loose.photo, loose.run)).toHaveLength(1);
  });
});

describe("settle", () => {
  it("fits one straight box through the partial and tilted answers of the cells", () => {
    // A book from x = 100 to 700 and y = 90 to 110. Cells see 200 pixels each way at most, and tilt by turns.
    const boxes: Box[] = [];
    const cells: Point[] = [];
    for (let x = 140; x <= 660; x += 40) {
      const low = Math.max(100, x - 200);
      const high = Math.min(700, x + 200);
      const tilt = (x / 40) % 2 === 0 ? 0.03 : -0.03;
      const middle = (low + high) / 2 - x;
      cells.push([x, 100]);
      boxes.push([x + middle * Math.cos(tilt), 100 + middle * Math.sin(tilt), high - low, 20, tilt]);
    }
    const [{ box: [cx, cy, w, h, angle], support }] = settle(boxes, boxes.map(() => 0.5), cells, [6], 40);
    expect(support).toBeGreaterThan(0.4);
    expect(cx).toBeCloseTo(400, -1);
    expect(cy).toBeCloseTo(100, 0);
    expect(w).toBeGreaterThan(540);
    expect(h).toBeCloseTo(20, 5);
    expect(Math.abs(angle)).toBeLessThan(0.01);
  });

  it("keeps a box that no other cell confirms", () => {
    const box: Box = [50, 50, 40, 10, 0];
    expect(settle([box], [0.9], [[50, 50]], [0], 8)[0].box).toEqual(box);
  });
});

describe("bestSupported", () => {
  it("drops a box lying across several better ones", () => {
    const books = [0, 1, 2, 3].map((k): Box => [100, 20 + 40 * k, 200, 40, 0]);
    const across: Box = [100, 80, 200, 40, Math.PI / 4];
    expect(bestSupported([across, ...books], [0.3, 0.8, 0.7, 0.9, 0.6]).sort()).toEqual([1, 2, 3, 4]);
  });
});
