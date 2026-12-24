import { describe, expect, it } from "vitest";
import {
  cornersBetween,
  namePoint,
  runsAlong,
  sideAt,
  snapPoint,
} from "./region-geometry";
import { ALDERMARK_CORNERS, REACH_CORNERS } from "./region-fixtures";

// Twice as wide as it is high, so a fraction across is twice as many pixels
// as the same fraction down.
const size = { width: 2000, height: 1000 };
const reach = { corner: 40, border: 30 };

describe("snapPoint", () => {
  it("joins the exact coordinates of a corner within reach", () => {
    expect(
      snapPoint({ x: 0.31, y: 0.21 }, [ALDERMARK_CORNERS], reach, size),
    ).toEqual({ x: 0.3, y: 0.2 });
  });

  it("joins the nearest point of a border when no corner is within reach", () => {
    expect(
      snapPoint({ x: 0.31, y: 0.4 }, [ALDERMARK_CORNERS], reach, size),
    ).toEqual({ x: 0.3, y: 0.4 });
  });

  it("measures reach in image pixels, not in fractions of each side", () => {
    // 0.03 is 60 pixels across and 30 down, and only the second is in reach.
    const corners = [{ x: 0.5, y: 0.5 }];
    const cornersOnly = { corner: 40, border: 0 };
    expect(
      snapPoint({ x: 0.53, y: 0.5 }, [corners], cornersOnly, size),
    ).toBeNull();
    expect(
      snapPoint({ x: 0.5, y: 0.53 }, [corners], cornersOnly, size),
    ).toEqual({ x: 0.5, y: 0.5 });
  });

  it("leaves a point alone away from every border", () => {
    expect(
      snapPoint({ x: 0.7, y: 0.9 }, [ALDERMARK_CORNERS], reach, size),
    ).toBeNull();
  });
});

describe("cornersBetween", () => {
  it("follows a border the way with fewer corners", () => {
    // From the middle of the top side to the middle of the right side.
    expect(
      cornersBetween(
        { x: 0.2, y: 0.2 },
        { x: 0.3, y: 0.4 },
        [ALDERMARK_CORNERS],
        size,
      ),
    ).toEqual([{ x: 0.3, y: 0.2 }]);
  });

  it("gives the corners in the order they are passed when it goes backwards", () => {
    expect(
      cornersBetween(
        { x: 0.2, y: 0.6 },
        { x: 0.2, y: 0.2 },
        [ALDERMARK_CORNERS],
        size,
      ),
    ).toEqual([
      { x: 0.3, y: 0.6 },
      { x: 0.3, y: 0.2 },
    ]);
  });

  it("adds nothing between points on two different regions' borders", () => {
    expect(
      cornersBetween(
        { x: 0.1, y: 0.4 },
        { x: 0.5, y: 0.4 },
        [ALDERMARK_CORNERS, REACH_CORNERS],
        size,
      ),
    ).toEqual([]);
  });
});

describe("runsAlong", () => {
  it("tells a side two regions share from one that only meets it", () => {
    const top = { x: 0.3, y: 0.2 };
    expect(runsAlong(REACH_CORNERS, top, { x: 0.3, y: 0.6 }, size)).toBe(true);
    expect(runsAlong(REACH_CORNERS, top, { x: 0.1, y: 0.2 }, size)).toBe(false);
  });
});

it("finds the side that closes a shape, from its last corner to its first", () => {
  expect(sideAt(ALDERMARK_CORNERS, { x: 0.1, y: 0.4 }, size)).toBe(3);
});

describe("namePoint", () => {
  it("is the middle of a square", () => {
    const { x, y } = namePoint(ALDERMARK_CORNERS);
    expect(x).toBeCloseTo(0.2);
    expect(y).toBeCloseTo(0.4);
  });

  it("stays inside a region that bends around its own middle", () => {
    // A U, open at the top, with thin arms and a thin base.
    const u = [
      { x: 0, y: 0 },
      { x: 0.1, y: 0 },
      { x: 0.1, y: 0.9 },
      { x: 0.8, y: 0.9 },
      { x: 0.8, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    expect(namePoint(u).x).toBeCloseTo(0.9);
  });
});
