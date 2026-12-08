import { describe, expect, it } from "vitest";
import type { Vec3 } from "@/lib/galaxy/layout";
import {
  cameraBasis,
  focusFrameDistance,
  leastOccludedDirection,
} from "./focus-view";

function expectVec(actual: Vec3, expected: Vec3) {
  expect(actual[0]).toBeCloseTo(expected[0], 6);
  expect(actual[1]).toBeCloseTo(expected[1], 6);
  expect(actual[2]).toBeCloseTo(expected[2], 6);
}

describe("cameraBasis", () => {
  it("gives the camera's right, up, and back for a level view", () => {
    const { right, up, back } = cameraBasis([0, 0, 5]);
    expectVec(right, [1, 0, 0]);
    expectVec(up, [0, 1, 0]);
    expectVec(back, [0, 0, 1]);
  });

  it("stays finite and square to the view when the camera is straight above or below", () => {
    for (const direction of [
      [0, 3, 0],
      [0, -3, 0],
    ] satisfies Vec3[]) {
      const { right, up, back } = cameraBasis(direction);
      expectVec(right, [1, 0, 0]);
      expectVec(back, [0, Math.sign(direction[1]), 0]);
      expectVec(up, [0, 0, -Math.sign(direction[1])]);
    }
  });
});

describe("focusFrameDistance", () => {
  it("fits a sphere in a wide viewport by its height", () => {
    // 200 / sin(25°), with a 50° field of view.
    expect(
      focusFrameDistance(200, 50, { width: 1440, height: 900 }, 900),
    ).toBeCloseTo(473.2403166, 5);
  });

  it("treats a free area or canvas under 120 px as 120 px, so a hidden or squeezed view stays finite", () => {
    // 200 / sin(atan(tan(25°) · 120 / 800)), and with no canvas 200 / sin(25°).
    expect(
      focusFrameDistance(200, 50, { width: 0, height: 0 }, 800),
    ).toBeCloseTo(2866.3286412, 5);
    expect(focusFrameDistance(200, 50, { width: 0, height: 0 }, 0)).toBeCloseTo(
      473.2403166,
      5,
    );
  });

  it("fits a sphere in a phone's portrait viewport by its width", () => {
    // 200 / sin(atan(tan(25°) · 390 / 844)).
    expect(
      focusFrameDistance(200, 50, { width: 390, height: 844 }, 844),
    ).toBeCloseTo(949.4895138, 5);
  });
});

describe("leastOccludedDirection", () => {
  const level: Vec3 = [0, 0, 1];
  // The candidate 20° above the current direction, tried first after it.
  const tiltedUp: Vec3 = [0, 0.3420201, 0.9396926];

  it("keeps the current direction when no connection overlaps another or the focus", () => {
    expect(
      leastOccludedDirection({
        points: [
          [120, 0, 0],
          [-120, 0, 0],
          [0, 120, 0],
        ],
        radii: [10, 10, 10],
        focusRadius: 30,
        current: level,
        distance: 400,
      }),
    ).toEqual({ direction: level, overlaps: 0 });
  });

  it("turns the camera off a connection in front of the focus", () => {
    const result = leastOccludedDirection({
      points: [[0, 0, 120]],
      radii: [10],
      focusRadius: 30,
      current: level,
      distance: 400,
    });
    expect(result.overlaps).toBe(0);
    expectVec(result.direction, tiltedUp);
  });

  it("turns the camera so two connections in a line from it come apart", () => {
    const result = leastOccludedDirection({
      points: [
        [50, 0, 0],
        [50, 0, 60],
      ],
      radii: [10, 10],
      focusRadius: 10,
      current: level,
      distance: 400,
    });
    expect(result.overlaps).toBe(0);
    expectVec(result.direction, tiltedUp);
  });

  it("returns the same direction for the same connections", () => {
    const input = {
      points: [
        [0, 0, 120],
        [30, 10, 100],
        [-20, 5, 110],
      ] satisfies Vec3[],
      radii: [12, 12, 12],
      focusRadius: 30,
      current: [0.3, 0.2, 0.93] satisfies Vec3,
      distance: 400,
    };
    expect(leastOccludedDirection(input)).toEqual(
      leastOccludedDirection(input),
    );
  });
});
