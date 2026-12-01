import { describe, it, expect } from "vitest";
import { tileClass, tileGridClass } from "./tile-grid";

const spans = (count: number, maxColumns: 2 | 3 = 3) =>
  Array.from({ length: count }, (_, i) => tileClass(i, count, maxColumns));

describe("bordered tile grids leave no empty slots", () => {
  it("lays four tiles out as two by two", () => {
    expect(tileGridClass(4)).toBe("sm:grid-cols-2 lg:grid-cols-2");
    expect(spans(4)).toEqual(["", "", "", ""]);
  });

  it("stretches the fifth tile across the last two wide columns", () => {
    expect(tileGridClass(5)).toBe("sm:grid-cols-2 lg:grid-cols-3");
    expect(spans(5)).toEqual(["", "", "", "", "sm:col-span-2 lg:col-span-2"]);
  });

  it("gives a lone tile on the last wide row the whole row", () => {
    expect(tileGridClass(7)).toBe("sm:grid-cols-2 lg:grid-cols-3");
    expect(spans(7).at(-1)).toBe("sm:col-span-2 lg:col-span-3");
  });

  it("stretches the last of three on two columns, then resets it on three", () => {
    expect(tileGridClass(3)).toBe("sm:grid-cols-2 lg:grid-cols-3");
    expect(spans(3)).toEqual(["", "", "sm:col-span-2 lg:col-span-1"]);
  });

  it("needs no stretching for six tiles", () => {
    expect(tileGridClass(6)).toBe("sm:grid-cols-2 lg:grid-cols-3");
    expect(spans(6)).toEqual(["", "", "", "", "", ""]);
  });

  it("stretches an odd last tile in a two-column grid", () => {
    expect(tileGridClass(5, 2)).toBe("sm:grid-cols-2");
    expect(spans(5, 2).at(-1)).toBe("sm:col-span-2");
  });

  it("uses a single column for one tile", () => {
    expect(tileGridClass(1)).toBe("");
    expect(spans(1)).toEqual([""]);
  });
});
