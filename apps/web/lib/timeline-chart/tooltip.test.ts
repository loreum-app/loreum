import { describe, expect, it } from "vitest";
import { dragTooltipPosition } from "./tooltip";

const viewport = { width: 390, height: 844 };
const tooltip = { width: 120, height: 40 };

describe("drag tooltip position", () => {
  it("centers the tooltip above the pointer when it fits", () => {
    expect(dragTooltipPosition({ x: 200, y: 400 }, tooltip, viewport)).toEqual({
      left: 140,
      top: 344,
    });
  });

  it("keeps the tooltip inside the right edge", () => {
    expect(dragTooltipPosition({ x: 380, y: 400 }, tooltip, viewport)).toEqual({
      left: 262,
      top: 344,
    });
  });

  it("keeps the tooltip inside the left edge", () => {
    expect(dragTooltipPosition({ x: 10, y: 400 }, tooltip, viewport)).toEqual({
      left: 8,
      top: 344,
    });
  });

  it("puts the tooltip below the pointer near the top of the viewport", () => {
    expect(dragTooltipPosition({ x: 200, y: 50 }, tooltip, viewport)).toEqual({
      left: 140,
      top: 66,
    });
  });
});
