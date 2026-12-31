import { describe, expect, it } from "vitest";
import type { Entity, Relationship, RelationshipMeaning } from "@loreum/types";
import {
  CHART_CARD,
  drawnEnds,
  relationshipChart,
  turned,
  type Places,
} from "./relationship-chart";
import { treeLines } from "./tree-lines";
import { tidyPlaces } from "./tree-tidy";

/*
 * Places are those of a tree that reads from top to bottom: a larger y is
 * further forward. Tidy rows are 228 apart. Columns are too in a tree with a
 * line between two cards of a row, and 184 apart in any other.
 */

type Spots = Record<string, [x: number, y: number]>;

const line = (text: string): Relationship => {
  const [source, verb, target] = text.split(" ");
  const meaning: RelationshipMeaning =
    verb === "needs" ? "needs" : "strong_against";
  return {
    id: text,
    meaning,
    sourceEntityId: source,
    targetEntityId: target,
  } as Relationship;
};

const chartOf = (spots: Spots, lines: string[]) =>
  relationshipChart(
    Object.keys(spots).map(
      (id) =>
        ({
          id,
          name: id,
          slug: id,
          item: { itemType: { slug: "spells" } },
        }) as unknown as Entity,
    ),
    lines.map(line),
    { type: "spells", link: null },
  );

const placesOf = (spots: Spots): Places =>
  new Map(Object.entries(spots).map(([id, [x, y]]) => [id, { x, y }]));

const spotsOf = (places: Places): Spots =>
  Object.fromEntries([...places].map(([id, { x, y }]) => [id, [x, y]]));

const tidy = (spots: Spots, lines: string[]) =>
  spotsOf(tidyPlaces(chartOf(spots, lines), placesOf(spots)));

const FIREBALLS = [
  "super needs fireball",
  "fast needs super",
  "fun needs super",
  "duper needs super",
];
const TIDY_FIREBALLS: Spots = {
  fireball: [0, 0],
  super: [0, 228],
  fast: [-228, 228],
  fun: [228, 228],
  duper: [0, 456],
};

describe("tidying up a skill tree", () => {
  it("keeps the cards beside a card there, and the one ahead of it ahead", () => {
    expect(
      tidy(
        {
          fireball: [0, 0],
          super: [14, 251],
          fast: [-201, 236],
          fun: [260, 290],
          duper: [-30, 502],
        },
        FIREBALLS,
      ),
    ).toEqual(TIDY_FIREBALLS);
  });

  it.each<[string, Spots, string[], Spots]>([
    [
      "a chain of cards beside each other, with a row of its own after one",
      { a: [0, 0], b: [190, 30], c: [420, -20], d: [230, 300], e: [480, 260] },
      ["b needs a", "c needs b", "d needs b", "e needs c"],
      { a: [0, 0], b: [228, 0], c: [456, 0], d: [228, 228], e: [456, 228] },
    ],
    [
      "several cards beside one, outwards in their order",
      {
        a: [0, 0],
        far: [470, 20],
        near: [200, -30],
        left: [-250, 10],
        further: [-600, 0],
      },
      ["far needs a", "near needs a", "left needs a", "further needs a"],
      {
        further: [0, 0],
        left: [228, 0],
        a: [456, 0],
        near: [684, 0],
        far: [912, 0],
      },
    ],
    [
      "cards ahead at different distances, in one row",
      { a: [0, 0], b: [300, 180], c: [-90, 700], d: [40, 250] },
      ["b needs a", "c needs a", "d needs a"],
      { a: [0, 0], c: [-184, 228], d: [0, 228], b: [184, 228] },
    ],
    [
      "a card with several needs after the last of them",
      { a: [0, 0], b: [20, 240], c: [300, 10] },
      ["b needs a", "c needs a", "c needs b"],
      { a: [0, 0], b: [0, 228], c: [0, 456] },
    ],
    [
      "a card behind what it needs, moved after it",
      { a: [0, 0], b: [0, -240] },
      ["b needs a"],
      { a: [0, 0], b: [0, 228] },
    ],
    [
      "a card that needs nothing in the row where it was",
      { a: [0, 0], b: [0, 228], c: [0, 456], other: [300, 240] },
      ["b needs a", "c needs b", "c needs other"],
      { a: [-92, 0], b: [-92, 228], other: [92, 228], c: [0, 456] },
    ],
    [
      "a ring of needs as it was placed",
      { a: [0, 0], b: [10, 200], c: [-20, 470] },
      ["b needs a", "c needs b", "a needs c"],
      { a: [0, 0], b: [0, 228], c: [0, 456] },
    ],
    [
      "a ring of strengths",
      { ice: [0, 0], fire: [-120, 220], water: [120, 250] },
      ["fire beats ice", "water beats fire", "ice beats water"],
      { ice: [0, 0], fire: [-114, 228], water: [114, 228] },
    ],
    [
      "separate trees and loose cards, on one grid",
      {
        a: [0, 0],
        b: [0, 228],
        c: [0, 456],
        x: [900, 30],
        y: [910, 250],
        loose: [390, 470],
        covered: [380, 480],
      },
      ["b needs a", "c needs b", "y needs x"],
      {
        a: [0, 0],
        b: [0, 228],
        c: [0, 456],
        x: [920, 0],
        y: [920, 228],
        covered: [368, 456],
        loose: [552, 456],
      },
    ],
  ])("puts %s", (_what, before, lines, after) => {
    const moved = tidy(before, lines);
    // Only where cards are to each other matters where the first card moves.
    const [id, [x, y]] = Object.entries(after)[0]!;
    const [dx, dy] = [moved[id]![0] - x, moved[id]![1] - y];
    expect(
      Object.fromEntries(
        Object.entries(moved).map(([key, [mx, my]]) => [
          key,
          [mx - dx, my - dy],
        ]),
      ),
    ).toEqual(after);
  });

  it("draws a tidied tree with every line clear of the cards, in every direction", () => {
    const chart = chartOf(TIDY_FIREBALLS, FIREBALLS);
    const sides = (["down", "up", "across"] as const).map((direction) => {
      const lines = treeLines(
        chart,
        turned(placesOf(TIDY_FIREBALLS), direction),
        direction,
      );
      return FIREBALLS.map((id) => {
        const { from, to } = lines.get(id)!;
        return `${from} to ${to}`;
      });
    });
    expect(sides).toEqual([
      ["bottom to top", "left to right", "right to left", "bottom to top"],
      ["top to bottom", "left to right", "right to left", "top to bottom"],
      ["right to left", "top to bottom", "bottom to top", "right to left"],
    ]);
  });

  it("changes nothing the second time, and covers no card, whatever the tree", () => {
    // A small generator with a fixed seed, so that a failure repeats.
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    for (let tree = 0; tree < 400; tree++) {
      const count = 2 + random(14);
      const spots: Spots = Object.fromEntries(
        Array.from({ length: count }, (_, i) => [
          `c${i}`,
          [random(1200), random(1000)],
        ]),
      );
      const lines = new Set(
        Array.from({ length: random(count * 2) }, () => {
          const [a, b] = [random(count), random(count)];
          return `c${a} ${random(4) ? "needs" : "beats"} c${b === a ? (a + 1) % count : b}`;
        }),
      );
      const chart = chartOf(spots, [...lines]);
      const once = tidyPlaces(chart, placesOf(spots));
      const shown = `tree ${tree}`;
      expect(spotsOf(tidyPlaces(chart, once)), shown).toEqual(spotsOf(once));
      const all = [...once.values()];
      const covered = all.filter((a, i) =>
        all.some(
          (b, j) =>
            i !== j &&
            Math.abs(a.x - b.x) < CHART_CARD.width &&
            Math.abs(a.y - b.y) < CHART_CARD.height,
        ),
      );
      expect(covered, shown).toEqual([]);
    }
  });

  it("puts every card after what it needs or beside it, unless they are in a ring", () => {
    const before: Spots = {
      a: [500, 900],
      b: [0, 0],
      c: [300, 500],
      d: [100, 480],
      e: [900, 100],
    };
    const lines = ["b needs a", "c needs b", "d needs c", "e needs a"];
    const after = tidy(before, lines);
    for (const { from, to } of lines.map(line).map(drawnEnds)) {
      expect(after[to]![1]).toBeGreaterThanOrEqual(after[from]![1]);
    }
    expect(after.d![1]).toBe(after.c![1]);
    expect(after.d![0]).toBeLessThan(after.c![0]);
  });

  it("tidies thousands of cards", () => {
    const names = Array.from({ length: 4000 }, (_, i) => `n${i}`);
    const spots: Spots = Object.fromEntries(
      names.map((id, i) => [id, i < 2000 ? [i * 150, (i % 7) * 230] : [0, 0]]),
    );
    const lines = names
      .slice(1, 2000)
      .map((id, i) => `${id} needs n${Math.floor(i / 3)}`);
    const after = tidy(spots, lines);
    expect(new Set(Object.values(after).map(String)).size).toBe(4000);
  });
});
