import { describe, expect, it } from "vitest";
import {
  TREE_DIRECTIONS,
  type Entity,
  type Relationship,
  type RelationshipMeaning,
  type TreeDirection,
} from "@loreum/types";
import {
  CHART_CARD,
  chartLayout,
  drawnEnds,
  relationshipChart,
  turned,
  type Places,
} from "./relationship-chart";
import { treeLines } from "./tree-lines";

const line = (
  source: string,
  meaning: RelationshipMeaning,
  target: string,
): Relationship =>
  ({
    id: `${source} ${meaning} ${target}`,
    meaning,
    sourceEntityId: source,
    targetEntityId: target,
  }) as Relationship;

/** The lines between cards that an author put somewhere, or the app did. */
function draw(
  lines: Relationship[],
  direction: TreeDirection,
  arranged?: Places,
) {
  const ids = new Set(
    lines.flatMap((rel) => [rel.sourceEntityId, rel.targetEntityId]),
  );
  const chart = relationshipChart(
    [...ids].map((id) => ({ id, name: id, slug: id }) as unknown as Entity),
    lines,
    { type: null, link: null },
  );
  const places = arranged ?? turned(chartLayout(chart), direction);
  return { places, lines: treeLines(chart, places, direction) };
}

/** Points along a path of M, L, Q, and C commands. */
function pointsOn(path: string): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  for (const [, command, rest] of path.matchAll(/([MLQC])([^MLQC]*)/g)) {
    const numbers = rest!.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number);
    const controls = Array.from({ length: numbers.length / 2 }, (_, i) => ({
      x: numbers[2 * i]!,
      y: numbers[2 * i + 1]!,
    }));
    if (command === "M") {
      points.push(controls[0]!);
      continue;
    }
    const start = points.at(-1)!;
    for (let step = 1; step <= 40; step++) {
      let row = [start, ...controls];
      while (row.length > 1) {
        row = row.slice(1).map((to, i) => ({
          x: row[i]!.x + ((to.x - row[i]!.x) * step) / 40,
          y: row[i]!.y + ((to.y - row[i]!.y) * step) / 40,
        }));
      }
      points.push(row[0]!);
    }
  }
  return points;
}

/** The cards, other than the line's own two, that a line runs behind. */
function crossed(drawn: ReturnType<typeof draw>, rel: Relationship): string[] {
  const { from, to } = drawnEnds(rel);
  const points = pointsOn(drawn.lines.get(rel.id)!.path);
  return [...drawn.places]
    .filter(
      ([id, { x, y }]) =>
        id !== from &&
        id !== to &&
        points.some(
          (point) =>
            point.x > x &&
            point.x < x + CHART_CARD.width &&
            point.y > y &&
            point.y < y + CHART_CARD.height,
        ),
    )
    .map(([id]) => id);
}

const sides = (rel: Relationship, drawn: ReturnType<typeof draw>) => {
  const { from, to } = drawn.lines.get(rel.id)!;
  return `${from} to ${to}`;
};

describe("a tree's lines", () => {
  it.each([
    ["down", "bottom to top"],
    ["up", "top to bottom"],
    ["across", "right to left"],
  ] as const)(
    "that read %s leave one card and fan out to four",
    (direction, expected) => {
      const four = ["a", "b", "c", "d"].map((id) => line(id, "needs", "root"));
      const drawn = draw(four, direction);
      expect(four.map((rel) => sides(rel, drawn))).toEqual(
        four.map(() => expected),
      );
      const paths = four.map((rel) => drawn.lines.get(rel.id)!.path);
      expect(new Set(paths.map((path) => path.split(" C ")[0])).size).toBe(1);
      expect(new Set(paths).size).toBe(4);
    },
  );

  it.each([
    ["down", "right to right"],
    ["up", "right to right"],
    ["across", "bottom to bottom"],
  ] as const)(
    "that read %s keep two lines of the same two cards apart",
    (direction, second) => {
      const needs = line("blaze", "needs", "ember");
      const beats = line("blaze", "strong_against", "ember");
      const drawn = draw([beats, needs], direction);
      expect(sides(beats, drawn)).toBe(second);
      expect(sides(needs, drawn)).not.toBe(second);
    },
  );

  it.each(TREE_DIRECTIONS)(
    "that read %s never run behind another card",
    (direction) => {
      const lines = [
        // A chain with branches that join again, and lines that skip steps.
        line("b1", "needs", "a"),
        line("b2", "needs", "a"),
        line("b3", "needs", "a"),
        line("c1", "needs", "b1"),
        line("c1", "needs", "b2"),
        line("c2", "needs", "b2"),
        line("c3", "needs", "b3"),
        line("d", "needs", "c2"),
        line("d", "needs", "a"),
        line("d", "needs", "b2"),
        line("e", "needs", "d"),
        // Strengths that go back, over several steps, and along one step.
        line("e", "strong_against", "a"),
        line("a", "strong_against", "e"),
        line("d", "strong_against", "c2"),
        line("c1", "strong_against", "c3"),
        line("c3", "strong_against", "c1"),
      ];
      const drawn = draw(lines, direction);
      expect(
        lines.flatMap((rel) =>
          crossed(drawn, rel).map((id) => `${rel.id} runs behind ${id}`),
        ),
      ).toEqual([]);
    },
  );

  it.each([
    // Where the second card is from the first, and the sides in each direction.
    [{ x: 0, y: 300 }, "bottom to top", "bottom to top", "bottom to top"],
    [{ x: 0, y: -300 }, "top to bottom", "top to bottom", "top to bottom"],
    [{ x: 300, y: 20 }, "right to left", "right to left", "right to left"],
    [{ x: -300, y: 20 }, "left to right", "left to right", "left to right"],
    [{ x: 300, y: 300 }, "bottom to top", "bottom to top", "right to left"],
    [{ x: -300, y: -300 }, "top to bottom", "top to bottom", "left to right"],
    // Too little space between the rows, or between the columns.
    [{ x: 300, y: 154 }, "right to left", "right to left", "right to left"],
    [{ x: 154, y: 300 }, "bottom to top", "bottom to top", "bottom to top"],
  ])("join the sides that face each other for a card at %o", (at, ...all) => {
    const needs = line("blaze", "needs", "ember");
    const places = new Map([
      ["ember", { x: 0, y: 0 }],
      ["blaze", at],
    ]);
    expect(
      TREE_DIRECTIONS.map((direction) =>
        sides(needs, draw([needs], direction, places)),
      ),
    ).toEqual(all);
  });

  it("point their arrowheads into the card they lead to", () => {
    const needs = line("blaze", "needs", "ember");
    const places = new Map([
      ["ember", { x: 0, y: 0 }],
      ["blaze", { x: 400, y: 0 }],
    ]);
    const { arrow, path } = draw([needs], "down", places).lines.get(needs.id)!;
    expect(arrow).toBe("M 393 68 L 400 72 L 393 76 Z");
    expect(pointsOn(path).at(-1)).toEqual({ x: 394, y: 72 });
  });

  it.each(TREE_DIRECTIONS)(
    "that read %s go round the cards an author scattered",
    (direction) => {
      // Cards at random places with space between them, the same every time.
      let seed = 7;
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const behind: string[] = [];
      for (let tree = 0; tree < 30; tree++) {
        const places: Places = new Map();
        while (places.size < 14) {
          const at = {
            x: Math.round(random() * 1100),
            y: Math.round(random() * 1100),
          };
          const apart = [...places.values()].every(
            ({ x, y }) =>
              Math.abs(x - at.x) >= CHART_CARD.width + 36 ||
              Math.abs(y - at.y) >= CHART_CARD.height + 36,
          );
          if (apart) places.set(`c${places.size}`, at);
        }
        const ids = [...places.keys()];
        const lines = ids
          .slice(1)
          .map((id, i) =>
            line(id, "needs", ids[Math.floor(random() * (i + 1))]!),
          );
        lines.push(line("c0", "strong_against", "c13"));
        const drawn = draw(lines, direction, places);
        behind.push(
          ...lines.flatMap((rel) =>
            crossed(drawn, rel).map((id) => `${tree}: ${rel.id} behind ${id}`),
          ),
        );
      }
      expect(behind).toEqual([]);
    },
  );
});
