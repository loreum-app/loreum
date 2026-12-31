import { describe, expect, it } from "vitest";
import type { TreeLevel } from "@loreum/types";
import {
  linesOutside,
  nextPlaceForLine,
  placeForLine,
  readLevelLine,
  requirementNews,
  shownLine,
} from "./tree-levels";

const line = (level: number | string, forward: number): TreeLevel => ({
  id: `${level}`,
  forward,
  level: typeof level === "number" ? level : null,
  name: typeof level === "number" ? null : level,
});
/** Three rows of cards, 228 apart. */
const ROWS = [0, 228, 228, 228, 456];

describe("where a level line goes", () => {
  it.each<[string, number, number]>([
    ["on a row, in the nearest gap", 250, 186],
    ["low on a row, in the gap after it", 330, 414],
    ["in a gap, in its middle", 160, 186],
    ["close before the tree, clear of it", -10, -42],
    ["far before the tree, there", -500, -500],
    ["on the last row, after it", 560, 642],
    ["far after the tree, there", 1000, 1000],
  ])("rests, when it is let go %s", (_where, wanted, forward) => {
    expect(placeForLine(line(10, 0), wanted, ROWS, [])).toEqual({
      forward,
      problem: null,
    });
  });

  it("goes between the middles of cards that stand too close for a gap", () => {
    expect(
      placeForLine(line(10, 0), 300, [0, 100, 200, 300, 400, 500], []),
    ).toEqual({ forward: 322, problem: null });
  });

  it("goes to the next gap instead of through a row whose cards are not level", () => {
    const uneven = [0, 237, 251, 291, 502];
    expect(placeForLine(line(20, 0), 325, uneven, [line(10, 191)])).toEqual({
      forward: 469,
      problem: null,
    });
  });

  it("stays where levels rise, and says why", () => {
    const others = [line(20, 186)];
    expect(placeForLine(line(10, 0), 420, ROWS, others)).toEqual({
      forward: -42,
      problem: "Level 10 has to come before level 20.",
    });
    expect(placeForLine(line("Bronze Age", 0), 420, ROWS, others)).toEqual({
      forward: 414,
      problem: null,
    });
    expect(placeForLine(line(20, 0), 420, ROWS, others)).toEqual({
      forward: null,
      problem: "The tree already has level 20.",
    });
  });

  it("takes the next gap when another line is in the nearest one", () => {
    expect(placeForLine(line(20, 0), 190, ROWS, [line(10, 186)])).toEqual({
      forward: 414,
      problem: null,
    });
  });

  it.each<[string, number, 1 | -1, number[], number]>([
    ["to the next gap", 186, 1, ROWS, 414],
    ["to the gap before", 414, -1, ROWS, 186],
    ["across a gap many rows wide", 186, 1, [0, 228, 5000], 2686],
    ["back out of a gap many rows wide", 2686, -1, [0, 228, 5000], 186],
    ["out of the tree", 414, 1, ROWS, 642],
    ["a row further outside it", 642, 1, ROWS, 870],
    [
      "past one card at a time where they leave no gap",
      272,
      1,
      [0, 100, 200, 300, 400, 500],
      322,
    ],
  ])("goes %s with an arrow key", (_where, from, way, cards, forward) => {
    expect(nextPlaceForLine(line(10, from), way, cards, [])).toEqual({
      forward,
      problem: null,
    });
  });

  it("doesn't go past a line that has to come after it", () => {
    expect(nextPlaceForLine(line(10, 186), 1, ROWS, [line(20, 414)])).toEqual({
      forward: null,
      problem: "Level 10 has to come before level 20.",
    });
    expect(
      nextPlaceForLine(line("Iron Age", 186), 1, ROWS, [line(20, 414)]),
    ).toEqual({ forward: 642, problem: null });
  });

  it("tells how far lines reach out of the tree in every direction", () => {
    const lines = [line(5, -42), line(10, 186), line(20, 700)];
    expect(linesOutside([0, 456], lines, "down")).toEqual({
      before: 42,
      after: 100,
    });
    expect(linesOutside([0, -456], lines, "up")).toEqual({
      before: 100,
      after: 42,
    });
    expect(linesOutside([], lines, "across")).toEqual({ before: 0, after: 0 });
  });

  it("is shown between the same rows in every direction", () => {
    // Rows are shown from 0 to 144 and, upwards, from -228 to -84.
    expect(
      (["down", "up", "across"] as const).map((way) => shownLine(186, way)),
    ).toEqual([186, -42, 186]);
  });
});

it("reads a whole number as a level, and anything else as a name", () => {
  expect(
    [" 10 ", "Bronze  Age", "1000 BC", "", "  "].map(readLevelLine),
  ).toEqual([
    { level: 10, name: null },
    { level: null, name: "Bronze Age" },
    { level: null, name: "1000 BC" },
    null,
    null,
  ]);
});

describe("what a change did to what records need", () => {
  const all = (levels: Record<string, number | string>) =>
    Object.entries(levels).map(([entityId, needed]) => ({
      entityId,
      level: typeof needed === "number" ? needed : null,
      name: typeof needed === "number" ? null : needed,
    }));
  it.each<
    [string | null, Record<string, number | string>, Record<string, number>]
  >([
    [null, { Fireball: 10 }, { Fireball: 10 }],
    ["Fireball now needs level 10.", {}, { Fireball: 10 }],
    ["Fireball no longer needs level 10.", { Fireball: 10 }, {}],
    [
      "Mill no longer needs Bronze Age.",
      { Mill: "Bronze Age", Forge: 2 },
      { Forge: 2 },
    ],
    ["Fast and Fun now need level 10.", { Fun: 5 }, { Fast: 10, Fun: 10 }],
    [
      "Duper and 2 more now need level 10.",
      {},
      { Super: 10, Fast: 10, Duper: 10 },
    ],
    ["2 records now need another level.", { Fast: 10, Fun: 20 }, { Fast: 20 }],
  ])("reads %s", (text, before, after) => {
    expect(requirementNews(all(before), all(after), (id) => id)).toBe(text);
  });

  it("names no record that the page doesn't know", () => {
    expect(
      requirementNews([], all({ Hidden: 10 }), () => undefined),
    ).toBeNull();
  });
});
