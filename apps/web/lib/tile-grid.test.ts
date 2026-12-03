import { describe, it, expect } from "vitest";
import { tileFillerClasses, tileGridClass } from "./tile-grid";

describe("bordered tile grids fill empty slots with blank tiles", () => {
  it("lays four tiles out as two by two with no blanks", () => {
    expect(tileGridClass(4)).toBe("sm:grid-cols-2 lg:grid-cols-2");
    expect(tileFillerClasses(4)).toEqual([]);
  });

  it("adds one blank after five tiles on both two and three columns", () => {
    expect(tileGridClass(5)).toBe("sm:grid-cols-2 lg:grid-cols-3");
    expect(tileFillerClasses(5)).toEqual(["hidden sm:block"]);
  });

  it("adds one blank on two columns and two on three columns after seven tiles", () => {
    expect(tileGridClass(7)).toBe("sm:grid-cols-2 lg:grid-cols-3");
    expect(tileFillerClasses(7)).toEqual([
      "hidden sm:block",
      "hidden lg:block",
    ]);
  });

  it("shows the blank after three tiles on two columns only", () => {
    expect(tileGridClass(3)).toBe("sm:grid-cols-2 lg:grid-cols-3");
    expect(tileFillerClasses(3)).toEqual(["hidden sm:block lg:hidden"]);
  });

  it("shows the blanks after eight tiles on three columns only", () => {
    expect(tileGridClass(8)).toBe("sm:grid-cols-2 lg:grid-cols-3");
    expect(tileFillerClasses(8)).toEqual(["hidden lg:block"]);
  });

  it("needs no blanks for six tiles", () => {
    expect(tileGridClass(6)).toBe("sm:grid-cols-2 lg:grid-cols-3");
    expect(tileFillerClasses(6)).toEqual([]);
  });

  it("adds one blank after an odd count in a two-column grid", () => {
    expect(tileGridClass(5, 2)).toBe("sm:grid-cols-2");
    expect(tileFillerClasses(5, 2)).toEqual(["hidden sm:block"]);
  });

  it("uses a single column with no blanks for one tile", () => {
    expect(tileGridClass(1)).toBe("");
    expect(tileFillerClasses(1)).toEqual([]);
  });
});
