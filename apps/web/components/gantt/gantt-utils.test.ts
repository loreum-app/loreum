import { describe, expect, it } from "vitest";
import {
  colToValue,
  computeGrid,
  eraMoveFor,
  pointToValue,
  valueToCol,
} from "./gantt-utils";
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

describe("calendar grids", () => {
  // Zoom level 6 shows quarters over months, so each column is one month.
  const monthGrid = computeGrid(6, {
    mode: "standard",
    min: new Date(2071, 0, 15).getTime(),
    max: new Date(2071, 4, 15).getTime(),
  });
  const monthStart = (y: number, m: number) => new Date(y, m - 1, 1).getTime();

  it("puts every column boundary on the first of a month", () => {
    expect(monthGrid.boundaries).toEqual([
      monthStart(2070, 12),
      monthStart(2071, 1),
      monthStart(2071, 2),
      monthStart(2071, 3),
      monthStart(2071, 4),
      monthStart(2071, 5),
      monthStart(2071, 6),
      monthStart(2071, 7),
    ]);
  });

  it("maps a column back to the first of its month, whatever the month's length", () => {
    expect(colToValue(4, monthGrid)).toBe(monthStart(2071, 3));
  });

  it("maps a date to the column whose start is nearest", () => {
    expect(valueToCol(new Date(2071, 2, 10).getTime(), monthGrid)).toBe(4);
    expect(valueToCol(new Date(2071, 2, 25).getTime(), monthGrid)).toBe(5);
  });
});

describe("eraMoveFor", () => {
  it("moves a custom-calendar era by the dragged columns' values", () => {
    expect(eraMoveFor(3, 2, 4, grid, "custom")).toEqual({
      amount: 30,
      unit: "value",
      delta: 30,
    });
  });

  it("moves a standard-calendar era by whole months at month zoom", () => {
    const monthGrid = computeGrid(6, {
      mode: "standard",
      min: new Date(2071, 0, 15).getTime(),
      max: new Date(2071, 4, 15).getTime(),
    });
    expect(eraMoveFor(-2, 4, 6, monthGrid, "standard")).toEqual({
      amount: -2,
      unit: "month",
      delta: new Date(2071, 0, 1).getTime() - new Date(2071, 2, 1).getTime(),
    });
  });

  it("moves by ten years per column at decade zoom", () => {
    const decadeGrid = computeGrid(2, {
      mode: "standard",
      min: new Date(2000, 0, 1).getTime(),
      max: new Date(2100, 0, 1).getTime(),
    });
    expect(eraMoveFor(2, 3, 2, decadeGrid, "standard")).toMatchObject({
      amount: 20,
      unit: "year",
    });
  });

  it("moves by seven days per column at week zoom", () => {
    const weekGrid = computeGrid(7, {
      mode: "standard",
      min: new Date(2071, 0, 1).getTime(),
      max: new Date(2071, 2, 1).getTime(),
    });
    expect(eraMoveFor(1, 2, 7, weekGrid, "standard")).toMatchObject({
      amount: 7,
      unit: "day",
    });
  });
});
