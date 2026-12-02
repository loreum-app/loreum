import { describe, expect, it } from "vitest";
import {
  coverOverflow,
  cropAfterDrag,
  cropAfterKey,
  cropStyle,
  cropsImage,
} from "./image-crop";

// A 300×400 portrait in a 96px square is scaled to 96×128, so it overflows
// the square by 32px vertically and not at all horizontally.
const portrait = { width: 300, height: 400 };
const square = { width: 96, height: 96 };

describe("image crop", () => {
  it("measures how far a covering image overflows its frame", () => {
    expect(coverOverflow(portrait, square)).toEqual({ x: 0, y: 32 });
    expect(
      coverOverflow({ width: 400, height: 200 }, { width: 90, height: 120 }),
    ).toEqual({ x: 150, y: 0 });
  });

  it("moves a tall image up and down as it is dragged, ignoring sideways movement", () => {
    const overflow = { x: 0, y: 32 };

    // Dragging down 8px shows a quarter of the overflow more of the top.
    expect(
      cropAfterDrag({ x: 50, y: 50 }, { dx: 40, dy: 8 }, overflow),
    ).toEqual({ x: 50, y: 25 });
    // Dragging up 8px shows more of the bottom.
    expect(
      cropAfterDrag({ x: 50, y: 50 }, { dx: 0, dy: -8 }, overflow),
    ).toEqual({ x: 50, y: 75 });
  });

  it("stops at the image's edges", () => {
    const overflow = { x: 0, y: 32 };

    expect(
      cropAfterDrag({ x: 50, y: 50 }, { dx: 0, dy: 500 }, overflow),
    ).toEqual({ x: 50, y: 0 });
    expect(
      cropAfterDrag({ x: 50, y: 50 }, { dx: 0, dy: -500 }, overflow),
    ).toEqual({ x: 50, y: 100 });
  });

  it("nudges with the arrow keys along the axis that overflows only", () => {
    const overflow = { x: 0, y: 32 };

    expect(cropAfterKey({ x: 50, y: 50 }, "ArrowUp", 2, overflow)).toEqual({
      x: 50,
      y: 52,
    });
    expect(cropAfterKey({ x: 50, y: 1 }, "ArrowDown", 10, overflow)).toEqual({
      x: 50,
      y: 0,
    });
    expect(cropAfterKey({ x: 50, y: 50 }, "ArrowLeft", 2, overflow)).toBeNull();
    expect(cropAfterKey({ x: 50, y: 50 }, "Enter", 2, overflow)).toBeNull();
  });

  it("tells whether a frame shape crops an image", () => {
    expect(cropsImage(portrait, 1)).toBe(true);
    expect(cropsImage(portrait, 3 / 4)).toBe(false);
    expect(cropsImage({ width: 500, height: 500 }, 1)).toBe(false);
  });

  it("positions a cropped image, or leaves an image without a crop centered", () => {
    expect(cropStyle({ x: 50, y: 20 })).toEqual({ objectPosition: "50% 20%" });
    expect(cropStyle(null)).toBeUndefined();
  });
});
