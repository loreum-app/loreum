import { describe, expect, it, vi } from "vitest";
import {
  TREE_DIRECTIONS,
  type Entity,
  type Relationship,
  type RelationshipMeaning,
  type TreeDirection,
} from "@loreum/types";
import { CardGrid } from "./card-grid";
import {
  CHART_CARD,
  chartLayout,
  linkChoices,
  needCircles,
  placeCards,
  readingOrder,
  relationshipChart,
  savedPlace,
  turned,
  turnedPoint,
  type RelationshipChart,
} from "./relationship-chart";

function record(
  name: string,
  typeSlug: string | null = "spells",
  fields: Record<string, unknown> = {},
): Entity {
  return {
    id: name.toLowerCase(),
    name,
    slug: name.toLowerCase(),
    type: typeSlug ? "ITEM" : "CHARACTER",
    item: typeSlug ? { fields, itemType: { slug: typeSlug } } : null,
  } as unknown as Entity;
}

const line = (
  source: string,
  meaning: RelationshipMeaning | null,
  target: string,
) =>
  ({
    id: `${source} ${meaning} ${target}`,
    meaning,
    sourceEntityId: source,
    targetEntityId: target,
  }) as Relationship;

const EVERYTHING = { type: null, link: null };

const shown = ({ cards, lines }: RelationshipChart) => ({
  cards: cards.map((c) => (c.outside ? `(${c.entity.name})` : c.entity.name)),
  lines: lines.map((l) => l.id),
});

describe("choosing what the tree shows", () => {
  const entities = [
    record("Fire", "schools"),
    record("Water", "schools"),
    record("Blaze", "spells", { school: "fire" }),
    record("Ember", "spells", { school: "fire" }),
    record("Mist", "spells", { school: "water" }),
    record("Drift"),
    record("Mira", null),
  ];
  const relationships = [
    line("blaze", "needs", "ember"),
    line("blaze", "needs", "mist"),
    line("fire", "strong_against", "water"),
    line("mira", null, "blaze"),
  ];

  it("shows every record with a meaning when no type is chosen", () => {
    expect(
      shown(relationshipChart(entities, relationships, EVERYTHING)),
    ).toEqual({
      cards: ["Blaze", "Ember", "Fire", "Mist", "Water"],
      lines: [
        "blaze needs ember",
        "blaze needs mist",
        "fire strong_against water",
      ],
    });
  });

  it("shows records of a chosen type that have no line yet", () => {
    expect(
      shown(
        relationshipChart(entities, relationships, {
          type: "spells",
          link: null,
        }),
      ),
    ).toEqual({
      cards: ["Blaze", "Drift", "Ember", "Mist"],
      lines: ["blaze needs ember", "blaze needs mist"],
    });
  });

  it("marks a requirement from another school as outside the chosen one", () => {
    expect(
      shown(
        relationshipChart(entities, relationships, {
          type: "spells",
          link: { field: "school", entityId: "fire" },
        }),
      ),
    ).toEqual({
      cards: ["Blaze", "Ember", "(Mist)"],
      lines: ["blaze needs ember", "blaze needs mist"],
    });
  });

  it("leaves out a line to a record the reader wasn't given", () => {
    const seen = entities.filter((entity) => entity.id !== "mist");
    expect(shown(relationshipChart(seen, relationships, EVERYTHING))).toEqual({
      cards: ["Blaze", "Ember", "Fire", "Water"],
      lines: ["blaze needs ember", "fire strong_against water"],
    });
  });

  it("offers the records that the type's link fields lead to", () => {
    const field = (key: string, type: string, entityTypeId?: string) => ({
      key,
      label: key,
      type,
      entityTypeId,
    });
    expect(
      linkChoices(
        {
          slug: "spells",
          fieldSchema: [
            field("cost", "number"),
            field("quest", "entity_ref", "QUEST"),
            field("school", "entity_ref"),
          ] as never,
        },
        entities,
      ),
    ).toEqual([
      { field: "school", fieldLabel: "school", entityId: "fire", name: "Fire" },
      {
        field: "school",
        fieldLabel: "school",
        entityId: "water",
        name: "Water",
      },
    ]);
  });
});

describe("placing the cards", () => {
  const spells = (relationships: Relationship[], names: string[]) =>
    relationshipChart(
      names.map((name) => record(name)),
      relationships,
      { type: "spells", link: null },
    );
  /** Each card's step along one axis, counted from 0. */
  const steps = (
    chart: RelationshipChart,
    direction: TreeDirection,
    axis: "x" | "y",
  ) => {
    const places = turned(chartLayout(chart), direction);
    const values = [...new Set([...places.values()].map((p) => p[axis]))].sort(
      (a, b) => a - b,
    );
    return Object.fromEntries(
      [...places].map(([id, place]) => [id, values.indexOf(place[axis])]),
    );
  };

  it("puts what is needed on the side where the tree starts, and first in the list", () => {
    const chart = spells(
      [
        line("inferno", "needs", "blaze"),
        line("inferno", "needs", "ember"),
        line("blaze", "needs", "ember"),
      ],
      ["Blaze", "Ember", "Inferno"],
    );
    const order = { ember: 0, blaze: 1, inferno: 2 };
    expect([
      steps(chart, "down", "y"),
      steps(chart, "across", "x"),
      steps(chart, "up", "y"),
    ]).toEqual([order, order, { ember: 2, blaze: 1, inferno: 0 }]);
    expect(readingOrder(chart).map((card) => card.entity.name)).toEqual([
      "Ember",
      "Blaze",
      "Inferno",
    ]);
  });

  it("centers a card over the four that need it, without overlaps", () => {
    const chart = spells(
      ["a", "b", "c", "d"].map((id) => line(id, "needs", "root")),
      ["Root", "A", "B", "C", "D"],
    );
    const places = chartLayout(chart);
    const xs = ["a", "b", "c", "d"].map((id) => places.get(id)!.x);
    expect(places.get("root")!.x).toBe((xs[0]! + xs[3]!) / 2);
    expect(xs.slice(1).every((x, i) => x - xs[i]! > CHART_CARD.width)).toBe(
      true,
    );
  });

  it("puts cards without a line in rows after the tree", () => {
    const loose = ["C1", "C2", "C3", "C4", "C5", "C6"];
    const places = chartLayout(
      spells([line("blaze", "needs", "ember")], ["Blaze", "Ember", ...loose]),
    );
    expect(Object.fromEntries(places)).toEqual({
      ember: { x: 0, y: 0 },
      blaze: { x: 0, y: 228 },
      c1: { x: 0, y: 456 },
      c2: { x: 184, y: 456 },
      c3: { x: 368, y: 456 },
      c4: { x: 552, y: 456 },
      c5: { x: 736, y: 456 },
      c6: { x: 0, y: 684 },
    });
  });

  it("is the same picture turned, in every direction", () => {
    const places = new Map([
      ["ember", { x: 0, y: 0 }],
      ["left", { x: -228, y: 228 }],
      ["right", { x: 228, y: 228 }],
    ]);
    expect(
      TREE_DIRECTIONS.map((direction) =>
        Object.fromEntries(turned(places, direction)),
      ),
    ).toEqual([
      {
        ember: { x: 0, y: 0 },
        left: { x: -228, y: 228 },
        right: { x: 228, y: 228 },
      },
      {
        ember: { x: 0, y: 0 },
        left: { x: -228, y: -228 },
        right: { x: 228, y: -228 },
      },
      {
        ember: { x: 0, y: 0 },
        left: { x: 228, y: -228 },
        right: { x: 228, y: 228 },
      },
    ]);
  });

  it("saves how far right a card is as its way forward in a tree that reads from left to right", () => {
    expect(savedPlace({ entityId: "ember", x: 30, y: -70 }, "across")).toEqual({
      entityId: "ember",
      forward: 30,
      side: -70,
    });
  });

  it.each(TREE_DIRECTIONS)(
    "saves a card shown in a tree that reads %s so that it is shown there again",
    (direction) => {
      const { entityId, forward, side } = savedPlace(
        { entityId: "ember", x: 30, y: -70 },
        direction,
      );
      expect([
        entityId,
        turnedPoint({ x: side, y: forward }, direction),
      ]).toEqual(["ember", { x: 30, y: -70 }]);
    },
  );

  describe("in a tree with level lines", () => {
    const tree = spells(
      [
        line("blaze", "needs", "ember"),
        line("inferno", "needs", "blaze"),
        line("ember", "needs", "flint"),
      ],
      ["Ember", "Blaze", "Inferno", "Flint", "Loose"],
    );
    const at = (entityId: string, forward: number) => ({
      entityId,
      forward,
      side: 0,
    });

    it("puts a new card past a line only when it needs a card there", () => {
      const places = placeCards(
        tree,
        [at("ember", 0), at("blaze", 228)],
        [186, 414],
      );
      expect(Object.fromEntries(places)).toEqual({
        ember: { x: 0, y: 0 },
        blaze: { x: 0, y: 228 },
        // Needs Blaze, so it is past the first line and not the second.
        inferno: { x: 184, y: 228 },
        flint: { x: 0, y: -228 },
        loose: { x: 184, y: 0 },
      });
    });

    it("puts all cards before the first line when none has a place", () => {
      const places = placeCards(tree, [], [100]);
      expect(Math.max(...[...places.values()].map(({ y }) => y + 144))).toBe(
        58,
      );
    });
  });

  describe("in a tree that an author has arranged", () => {
    const at = (entityId: string, side: number, forward: number) => ({
      entityId,
      forward,
      side,
    });
    const chart = spells(
      [
        line("blaze", "needs", "ember"),
        line("nova", "needs", "blaze"),
        line("spark", "needs", "blaze"),
      ],
      ["Blaze", "Ember", "Nova", "Spark", "Drift"],
    );

    it("shows whole pixels, so that nothing shifts when they are saved", () => {
      const places = placeCards(
        spells(
          [line("a", "needs", "root"), line("b", "needs", "root")],
          ["Root", "A", "B"],
        ),
        [],
      );
      expect([...places.values()].flatMap(({ x, y }) => [x, y])).toSatisfy(
        (all: number[]) => all.every(Number.isInteger),
      );
    });

    it("keeps the stored places, and puts a new card after what it needs", () => {
      const stored = [
        at("ember", 500, -400),
        at("blaze", 500, -100),
        at("nova", -900, 700),
        at("drift", -900, 0),
        // Someone else's tree can hold a record this one doesn't show.
        at("elsewhere", 0, 0),
      ];
      expect(Object.fromEntries(placeCards(chart, stored))).toEqual({
        ember: { x: 500, y: -400 },
        blaze: { x: 500, y: -100 },
        nova: { x: -900, y: 700 },
        drift: { x: -900, y: 0 },
        spark: { x: 500, y: 128 },
      });
    });

    it("never covers a card with a new one", () => {
      const names = Array.from({ length: 40 }, (_, i) => `N${i}`);
      const many = spells(
        names
          .slice(0, 25)
          .map((name) => line(name.toLowerCase(), "needs", "ember")),
        ["Ember", ...names],
      );
      const places = [...placeCards(many, [at("ember", 3, 5)]).values()];
      expect(places).toHaveLength(41);
      const overlaps = places.flatMap((a, i) =>
        places
          .slice(i + 1)
          .filter(
            (b) =>
              Math.abs(a.x - b.x) < CHART_CARD.width &&
              Math.abs(a.y - b.y) < CHART_CARD.height,
          ),
      );
      expect(overlaps).toEqual([]);
    });
  });

  it("places thousands of new cards without trying the same spots again", () => {
    const within = vi.spyOn(CardGrid.prototype, "within");
    const names = Array.from({ length: 4001 }, (_, i) => `n${i}`);
    // Half are joined to the one placed card, and half to nothing.
    const lines = names.slice(1, 2001).map((id) => line(id, "needs", "n0"));
    const places = placeCards(spells(lines, names), [
      { entityId: "n0", forward: 0, side: 0 },
    ]);
    const tried = within.mock.calls.length;
    within.mockRestore();
    expect(
      new Set([...places.values()].map(({ x, y }) => `${x},${y}`)).size,
    ).toBe(4001);
    expect(tried).toBeLessThan(3 * 4001);
  });

  it("keeps requirements in order when strengths go in a ring", () => {
    expect(
      steps(
        spells(
          [
            line("blaze", "strong_against", "ember"),
            line("blaze", "needs", "ember"),
          ],
          ["Blaze", "Ember"],
        ),
        "down",
        "y",
      ),
    ).toEqual({ ember: 0, blaze: 1 });
  });
});

describe("finding requirements that nobody can meet", () => {
  const entities = [
    ...["Blaze", "Ember", "Mist", "Spark"].map((name) => record(name)),
    record("Forge", "technologies"),
    record("Smelter", "technologies"),
  ];
  const circles = (
    relationships: Relationship[],
    choice: Parameters<typeof relationshipChart>[2] = EVERYTHING,
  ) =>
    needCircles(
      entities,
      relationships,
      relationshipChart(entities, relationships, choice),
    ).map((circle) => circle.map((entity) => entity.name));

  it("finds a circle that runs partly outside the chosen type, and none that is all outside", () => {
    const across = [
      line("blaze", "needs", "forge"),
      line("forge", "needs", "smelter"),
      line("smelter", "needs", "blaze"),
    ];
    const elsewhere = [
      line("forge", "needs", "smelter"),
      line("smelter", "needs", "forge"),
    ];
    const spells = { type: "spells", link: null };
    expect([circles(across, spells), circles(elsewhere, spells)]).toEqual([
      [["Blaze", "Forge", "Smelter"]],
      [],
    ]);
  });

  it("names the records that need each other and not those that lead there", () => {
    expect(
      circles([
        line("blaze", "needs", "ember"),
        line("ember", "needs", "spark"),
        line("spark", "needs", "blaze"),
        line("mist", "needs", "blaze"),
      ]),
    ).toEqual([["Blaze", "Ember", "Spark"]]);
  });

  it("accepts strengths that go in a ring", () => {
    expect(
      circles([
        line("blaze", "strong_against", "mist"),
        line("mist", "strong_against", "blaze"),
      ]),
    ).toEqual([]);
  });
});
