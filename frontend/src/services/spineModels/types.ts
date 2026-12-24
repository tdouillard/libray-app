/* Shared types of the shelf reader that runs neural networks in the browser. Port of ml/*.py, which holds the measured reference. */

/** RGBA pixels. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Canvas-style matrix [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Matrix = [number, number, number, number, number, number];

/** An image that can be cut, turned and resized. The browser version is canvasPicture.ts; tests use a plain one. */
export interface Picture {
  width: number;
  height: number;
  /** Draws the picture through `matrix` (picture pixels to output pixels) on a grey (114) width x height image. */
  cut(matrix: Matrix, width: number, height: number): Pixels;
  /** Same, kept as a picture so it can be cut again. */
  cutPicture(matrix: Matrix, width: number, height: number): Picture;
}

export type Point = [number, number];

/** A spine found on the photo: four corners, in photo pixels. */
export interface SpineBox {
  quad: [Point, Point, Point, Point];
  score: number;
}

/** Level box in the pixels of the picture it was found on. */
export interface TextBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Tensor {
  data: Float32Array;
  dims: readonly number[];
}

/** Runs a network that has one input and one output. */
export type RunModel = (input: Tensor) => Promise<Tensor>;

/** The networks and the alphabet that read a spine. */
export interface ReadingModels {
  textDetector: RunModel;
  textReader: RunModel;
  /** Characters of the text reader: class 0 is blank, class k + 1 is dict[k], the last class is a space. */
  dict: string[];
}
