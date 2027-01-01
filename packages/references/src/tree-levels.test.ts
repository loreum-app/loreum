import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isPastLine,
  levelLinesProblem,
  recordRequirements,
  requirementAt,
  requirementText,
  type LevelLine,
  type Need,
} from "./tree-levels";

const level = (at: number, forward: number): LevelLine => ({
  forward,
  level: at,
  name: null,
});
const named = (name: string, forward: number): LevelLine => ({
  forward,
  level: null,
  name,
});
const cards = (forwards: Record<string, number>) =>
  Object.entries(forwards).map(([entityId, forward]) => ({
    entityId,
    forward,
  }));
const needs = (...texts: string[]): Need[] =>
  texts.map((text) => {
    const [needing, needed] = text.split(" needs ");
    return { needing: needing!, needed: needed! };
  });
const read = (found: ReturnType<typeof recordRequirements>) =>
  Object.fromEntries(
    [...found].map(([id, requirement]) => [id, requirementText(requirement)]),
  );

/** Fireball, and Super Fireball after it with a card on each side. */
const FIREBALLS = { fireball: 0, super: 228, fast: 228, fun: 228, duper: 456 };
const FIREBALL_NEEDS = needs(
  "super needs fireball",
  "fast needs super",
  "fun needs super",
  "duper needs super",
);

describe("level lines", () => {
  it("counts a card as past a line from its middle on", () => {
    assert.deepEqual(
      [71, 72, 73].map((line) => isPastLine(0, line)),
      [true, true, false],
    );
  });

  it("asks for level 10 of Super Fireball and everything after it", () => {
    const tree = { cards: cards(FIREBALLS), lines: [level(10, 186)] };
    assert.deepEqual(read(recordRequirements([tree], FIREBALL_NEEDS)), {
      super: "level 10",
      fast: "level 10",
      fun: "level 10",
      duper: "level 10",
    });
  });

  it("asks for the last of several levels that a card is past", () => {
    const tree = {
      cards: cards(FIREBALLS),
      lines: [level(20, 414), level(10, 186)],
    };
    assert.deepEqual(read(recordRequirements([tree], FIREBALL_NEEDS)), {
      super: "level 10",
      fast: "level 10",
      fun: "level 10",
      duper: "level 20",
    });
  });

  it("asks as much of a card before the line as of what it needs, however far back", () => {
    const tree = {
      cards: cards({ far: 456, middle: 0, near: 0, free: 0 }),
      lines: [level(10, 186)],
    };
    assert.deepEqual(
      read(
        recordRequirements(
          [tree],
          needs("near needs middle", "middle needs far", "far needs free"),
        ),
      ),
      { far: "level 10", middle: "level 10", near: "level 10" },
    );
  });

  it("asks the same of records that need each other in a circle", () => {
    const tree = {
      cards: cards({ a: 0, b: 228, c: 456 }),
      lines: [level(5, 186), level(9, 414)],
    };
    assert.deepEqual(
      read(
        recordRequirements(
          [tree],
          needs("a needs b", "b needs c", "c needs a", "a needs a"),
        ),
      ),
      { a: "level 9", b: "level 9", c: "level 9" },
    );
  });

  it("asks for a level and a name in a tree that has both", () => {
    const lines = [level(10, 100), named("Bronze Age", 300), level(20, 500)];
    assert.deepEqual(
      [0, 100, 300, 500].map((at) => requirementText(requirementAt(at, lines))),
      [null, "level 10", "level 10 and Bronze Age", "level 20 and Bronze Age"],
    );
  });

  it("takes the strictest level and name of several trees", () => {
    const found = recordRequirements(
      [
        {
          cards: cards({ mill: 100, forge: 300 }),
          lines: [
            named("Stone Age", 0),
            named("Bronze Age", 100),
            named("Iron Age", 300),
          ],
        },
        // This tree starts with the Iron Age.
        {
          cards: cards({ mill: 100 }),
          lines: [named("iron age", 100), level(3, 150)],
        },
        { cards: cards({ mill: 100 }), lines: [level(2, 100)] },
      ],
      [],
    );
    assert.deepEqual(Object.fromEntries(found), {
      mill: { level: 3, name: "Iron Age", nameOrder: 3 },
      forge: { level: null, name: "Iron Age", nameOrder: 3 },
    });
  });

  it("follows the first tree where two trees put names the other way round", () => {
    const tree = (first: string, second: string) => ({
      cards: cards({ mill: 300 }),
      lines: [named(first, 0), named(second, 300)],
    });
    assert.deepEqual(
      [
        [tree("Dusk", "Dawn"), tree("Dawn", "Dusk")],
        [tree("Dawn", "Dusk"), tree("Dusk", "Dawn")],
      ].map((trees) => read(recordRequirements(trees, []))),
      [{ mill: "Dawn" }, { mill: "Dusk" }],
    );
  });

  it("says why lines can't be in one tree", () => {
    assert.deepEqual(
      [
        [level(20, 300), named("Bronze Age", 200), level(10, 100)],
        [level(20, 100), level(10, 300)],
        [level(10, 100), named("Bronze Age", 200), level(10, 300)],
        [named("Bronze Age", 100), named("bronze  age", 300)],
        [level(10, 100), named("Bronze Age", 100)],
      ].map(levelLinesProblem),
      [
        null,
        "Level 10 has to come before level 20.",
        "The tree already has level 10.",
        "The tree already has bronze  age.",
        "There is already a line there.",
      ],
    );
  });
});
