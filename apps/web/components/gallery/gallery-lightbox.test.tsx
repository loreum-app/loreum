import { describe, expect, it } from "vitest";
import { panTo, zoomAt } from "./gallery-lightbox";

const area = { width: 400, height: 300 };

describe("zoomAt", () => {
  it("keeps the point under the cursor in place while zooming in", () => {
    // At 2x, the image point 100px right of centre is drawn 200px right of
    // centre unless the image moves 100px left to keep it under the cursor.
    expect(
      zoomAt({ scale: 1, x: 0, y: 0 }, 2, { x: 100, y: 50 }, area),
    ).toEqual({ scale: 2, x: -100, y: -50 });
  });

  it("zooms no further than 4x", () => {
    expect(zoomAt({ scale: 3, x: 0, y: 0 }, 9, { x: 0, y: 0 }, area)).toEqual({
      scale: 4,
      x: 0,
      y: 0,
    });
  });

  it("returns to the fitted, centred image when zoomed out to 1x or less", () => {
    expect(
      zoomAt({ scale: 2, x: -120, y: 40 }, 0.5, { x: 30, y: 30 }, area),
    ).toEqual({ scale: 1, x: 0, y: 0 });
  });
});

describe("panTo", () => {
  it("stops the zoomed image at the edges of the viewer", () => {
    // At 2x the image is 800 by 600, so it can move 200px each way across
    // and 150px each way down before an edge shows.
    expect(panTo({ scale: 2, x: 0, y: 0 }, 500, -500, area)).toEqual({
      scale: 2,
      x: 200,
      y: -150,
    });
  });

  it("does not move an image that is not zoomed", () => {
    expect(panTo({ scale: 1, x: 0, y: 0 }, 80, 60, area)).toEqual({
      scale: 1,
      x: 0,
      y: 0,
    });
  });
});
