import { describe, expect, it } from "vitest";
import { pointToValue } from "./gantt-utils";
import type { GridConfig } from "./gantt-types";

// Ten cells of 10 units each, covering 0 to 100.
const grid: GridConfig = {
  cellCount: 10,
  cellValue: 10,
  rangeStart: 0,
  rangeEnd: 100,
};

describe("pointToValue", () => {
  it("returns the exact value under the point when snapping is off", () => {
    expect(pointToValue(0.37, grid, false)).toBeCloseTo(37);
  });

  it("returns the start of the cell under the point when snapping is on", () => {
    expect(pointToValue(0.37, grid, true)).toBe(30);
  });

  it("keeps a click on the right edge inside the last cell", () => {
    expect(pointToValue(1, grid, true)).toBe(90);
  });

  it("clamps points outside the chart to its range", () => {
    expect(pointToValue(-0.2, grid, false)).toBe(0);
    expect(pointToValue(1.5, grid, false)).toBe(100);
  });
});
