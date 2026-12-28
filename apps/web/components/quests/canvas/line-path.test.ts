import { describe, expect, it } from "vitest";
import { linePath } from "./line-path";

/** The points that a path of lines and rounded corners goes through. */
const pointsOf = (path: string) =>
  [...path.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(([, x, y]) => ({
    x: Number(x),
    y: Number(y),
  }));

/** How high the path is where it passes the cards between its two ends. */
const heightsBetween = (path: string) => {
  const points = pointsOf(path);
  return points.flatMap((point, index) => {
    const next = points[index + 1];
    const passes =
      next &&
      Math.min(point.x, next.x) <= 300 &&
      Math.max(point.x, next.x) >= 600;
    return passes ? [point.y, next.y] : [];
  });
};

describe("linePath", () => {
  it("goes below the cards when it leads back along the same row", () => {
    const path = linePath({ x: 900, y: 0 }, { x: 0, y: 0 }, 50);
    const points = pointsOf(path);

    expect(points[0]).toEqual({ x: 900, y: 0 });
    expect(points.at(-1)).toEqual({ x: 0, y: 0 });
    expect(heightsBetween(path)).toEqual([50, 50]);
  });

  it("goes above the card it leaves when it leads back to a higher row", () => {
    const path = linePath({ x: 900, y: 0 }, { x: 0, y: -200 }, 50);

    expect(heightsBetween(path)).toEqual([-50, -50]);
  });

  it("is one curve when it leads to the right", () => {
    expect(linePath({ x: 0, y: 0 }, { x: 300, y: 0 }, 50)).toBe(
      linePath({ x: 0, y: 0 }, { x: 300, y: 0 }),
    );
  });
});
