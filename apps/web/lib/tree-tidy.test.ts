import { describe, expect, it } from "vitest";
import type { Entity, Relationship, RelationshipMeaning } from "@loreum/types";
import {
  CHART_CARD,
  drawnEnds,
  relationshipChart,
  turned,
  type Places,
  type RelationshipChart,
} from "./relationship-chart";
import { treeLines } from "./tree-lines";
import { shownPlaces, tidyTree } from "./tree-tidy";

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

const tidyPlaces = (chart: RelationshipChart, places: Places) =>
  tidyTree(chart, { places, lines: [] }).places;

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

  describe("in a tree with level lines", () => {
    const tidyWithLines = (spots: Spots, lines: string[], levels: number[]) => {
      const { places, lines: after } = tidyTree(chartOf(spots, lines), {
        places: placesOf(spots),
        lines: levels,
      });
      return { cards: spotsOf(places), levels: after };
    };

    it("puts a line between Fireball and Super Fireball in the middle of the gap", () => {
      expect(
        tidyWithLines(
          {
            fireball: [0, 0],
            super: [14, 251],
            fast: [-201, 236],
            fun: [260, 290],
            duper: [-30, 502],
          },
          FIREBALLS,
          [200, 480],
        ),
      ).toEqual({ cards: TIDY_FIREBALLS, levels: [186, 414] });
    });

    it("keeps a card on its side of a line that is close to a card beside it", () => {
      expect(
        tidyWithLines(
          { fireball: [0, 0], super: [0, 228], fast: [-228, 300] },
          ["super needs fireball", "fast needs super"],
          [340],
        ),
      ).toEqual({
        // Fast would share the row of Super without the line.
        cards: { fireball: [0, 0], super: [0, 228], fast: [0, 456] },
        levels: [414],
      });
    });

    it("keeps a card before a line that what it needs is past", () => {
      expect(
        tidyWithLines(
          { a: [0, 0], b: [0, 240], early: [300, 10] },
          ["b needs a", "early needs b"],
          [190],
        ),
      ).toEqual({
        cards: { a: [0, 0], b: [92, 228], early: [184, 0] },
        levels: [186],
      });
    });

    it("leaves a row between two lines that no card is between", () => {
      expect(
        tidyWithLines({ a: [0, 0], b: [0, 300] }, ["b needs a"], [160, 260]),
      ).toEqual({
        cards: { a: [0, 0], b: [0, 456] },
        levels: [186, 414],
      });
    });

    it("moves lines before and after the tree next to it", () => {
      expect(
        tidyWithLines({ a: [0, 0], b: [0, 300] }, ["b needs a"], [-900, 900]),
      ).toEqual({
        cards: { a: [0, 0], b: [0, 228] },
        levels: [-42, 414],
      });
    });

    it("keeps every card on its side of every line, whatever the tree", () => {
      let seed = 23;
      const random = (below: number) => {
        seed = (seed * 48271) % 2147483647;
        return seed % below;
      };
      const passed = (y: number, levels: readonly number[]) =>
        levels.filter((level) => y + 72 >= level).length;
      for (let tree = 0; tree < 400; tree++) {
        const count = 2 + random(14);
        const spots: Spots = Object.fromEntries(
          Array.from({ length: count }, (_, i) => [
            `c${i}`,
            [random(1200), random(1000)],
          ]),
        );
        const chart = chartOf(spots, [
          ...new Set(
            Array.from({ length: random(count * 2) }, () => {
              const [a, b] = [random(count), random(count)];
              return `c${a} ${random(4) ? "needs" : "beats"} c${b === a ? (a + 1) % count : b}`;
            }),
          ),
        ]);
        const levels = [
          ...new Set(Array.from({ length: 1 + random(4) }, () => random(1300))),
        ].sort((a, b) => a - b);
        const shown = `tree ${tree}`;
        const once = tidyTree(chart, {
          places: placesOf(spots),
          lines: levels,
        });
        expect(
          [...once.places].map(([id, { y }]) => [id, passed(y, once.lines)]),
          shown,
        ).toEqual(
          [...once.places.keys()].map((id) => [
            id,
            passed(spots[id]![1], levels),
          ]),
        );
        const twice = tidyTree(chart, once);
        expect([spotsOf(twice.places), twice.lines], shown).toEqual([
          spotsOf(once.places),
          once.lines,
        ]);
        const all = [...once.places.values()];
        for (const line of once.lines) {
          expect(
            all.filter(({ y }) => y < line && y + CHART_CARD.height > line),
            shown,
          ).toEqual([]);
        }
        expect(
          all.filter((a, i) =>
            all.some(
              (b, j) =>
                i !== j &&
                Math.abs(a.x - b.x) < CHART_CARD.width &&
                Math.abs(a.y - b.y) < CHART_CARD.height,
            ),
          ),
          shown,
        ).toEqual([]);
      }
    });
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

  it.each<[string, string[], string[], Spots]>([
    [
      "rows of cards without a line",
      Array.from(
        { length: 22 },
        (_, i) => `c${String(i + 1).padStart(2, "0")}`,
      ),
      [],
      Object.fromEntries(
        [0, 228, 456, 684, 912].flatMap((y, row) =>
          [0, 184, 368, 552, 736]
            .slice(0, row === 4 ? 2 : 5)
            .map((x, i) => [
              `c${String(row * 5 + i + 1).padStart(2, "0")}`,
              [x, y] as [number, number],
            ]),
        ),
      ),
    ],
    [
      "separate trees with loose cards after them",
      ["a", "b", "c", "loose", "x", "y"],
      ["b needs a", "c needs a", "y needs x"],
      {
        a: [92, 0],
        b: [0, 228],
        c: [184, 228],
        x: [460, 0],
        y: [460, 228],
        loose: [92, 456],
      },
    ],
  ])("shows %s where Tidy up leaves them", (_what, names, lines, expected) => {
    const chart = chartOf(
      Object.fromEntries(names.map((id) => [id, [0, 0]])),
      lines,
    );
    const shown = shownPlaces(chart, []);
    expect(spotsOf(shown)).toEqual(expected);
    expect(spotsOf(tidyPlaces(chart, shown))).toEqual(expected);
  });

  it("keeps five loose cards in each row when an author moves one of them", () => {
    const names = Array.from({ length: 25 }, (_, i) => `c${i + 10}`);
    const chart = chartOf(
      Object.fromEntries(names.map((id) => [id, [0, 0]])),
      [],
    );
    const places = new Map(shownPlaces(chart, [])).set("c34", {
      x: 760,
      y: 930,
    });
    const rows = new Map<number, number>();
    for (const { y } of tidyPlaces(chart, places).values()) {
      rows.set(y, (rows.get(y) ?? 0) + 1);
    }
    expect([...rows]).toEqual([
      [0, 5],
      [228, 5],
      [456, 5],
      [684, 5],
      [912, 5],
    ]);
  });

  it("puts trees that stand on each other beside each other", () => {
    expect(
      tidy(
        {
          a: [0, 0],
          b: [0, 228],
          c: [0, 0],
          d: [0, 228],
          e: [10, 10],
          f: [10, 238],
        },
        ["b needs a", "d needs c", "f needs e"],
      ),
    ).toEqual({
      a: [0, 0],
      b: [0, 228],
      c: [184, 0],
      d: [184, 228],
      e: [368, 0],
      f: [368, 228],
    });
  });

  it("brings a tree back that would reach further than a card can be", () => {
    expect(tidy({ a: [0, 999_800], b: [0, 1_000_000] }, ["b needs a"])).toEqual(
      { a: [0, -114], b: [0, 114] },
    );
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

  it("tidies thousands of small trees that stand on one spot", () => {
    const names = Array.from({ length: 4000 }, (_, i) => `n${i}`);
    const after = tidy(
      Object.fromEntries(names.map((id, i) => [id, [0, (i % 2) * 228]])),
      Array.from({ length: 2000 }, (_, i) => `n${2 * i + 1} needs n${2 * i}`),
    );
    expect(new Set(Object.values(after).map(String)).size).toBe(4000);
  });
});
