import { describe, expect, it } from "vitest";
import { PICTURE_MAX_HEIGHT, PICTURE_MIN_HEIGHT, pictureHeight } from "./spinePicture";

describe("pictureHeight: the picture of a spine at its size on the photo", () => {
  it("is the thickness of the spine, rounded", () => {
    expect(pictureHeight(90)).toBe(90);
    expect(pictureHeight(90.4)).toBe(90);
    expect(pictureHeight(90.6)).toBe(91);
  });

  it("never goes below the old minimum, which a smaller spine is enlarged to", () => {
    expect(pictureHeight(12)).toBe(PICTURE_MIN_HEIGHT);
    expect(pictureHeight(PICTURE_MIN_HEIGHT)).toBe(44);
  });

  it("never goes above the maximum: a thicker spine is scaled down to it", () => {
    expect(pictureHeight(PICTURE_MAX_HEIGHT)).toBe(160);
    expect(pictureHeight(400)).toBe(160);
  });
});
