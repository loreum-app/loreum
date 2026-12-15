import { describe, expect, it } from "vitest";
import { axisTicks } from "./weekly-column-chart";

describe("axisTicks", () => {
  it("labels whole counts only when the busiest week has one", () => {
    expect(axisTicks(1)).toEqual([0, 1]);
  });

  it("labels whole counts only when the busiest week has two", () => {
    expect(axisTicks(2)).toEqual([0, 1, 2]);
  });

  it("steps by round numbers for larger counts", () => {
    expect(axisTicks(9)).toEqual([0, 5, 10]);
    expect(axisTicks(28)).toEqual([0, 10, 20, 30]);
  });

  it("shows a 0 to 1 axis when no week has any", () => {
    expect(axisTicks(0)).toEqual([0, 1]);
  });
});
