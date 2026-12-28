import { describe, expect, it } from "vitest";
import type { Entity, Relationship, RelationshipMeaning } from "@loreum/types";
import {
  chartLayout,
  linkChoices,
  needCircles,
  relationshipChart,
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

describe("choosing what the chart shows", () => {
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
  const columns = (relationships: Relationship[], names: string[]) => {
    const chart = relationshipChart(
      names.map((name) => record(name)),
      relationships,
      { type: "spells", link: null },
    );
    const places = chartLayout(chart);
    const xs = [...new Set([...places.values()].map(({ x }) => x))].sort(
      (a, b) => a - b,
    );
    return Object.fromEntries(
      [...places].map(([id, { x }]) => [id, xs.indexOf(x)]),
    );
  };

  it("puts what is needed left of everything that needs it", () => {
    expect(
      columns(
        [
          line("inferno", "needs", "blaze"),
          line("inferno", "needs", "ember"),
          line("blaze", "needs", "ember"),
        ],
        ["Blaze", "Ember", "Inferno"],
      ),
    ).toEqual({ ember: 0, blaze: 1, inferno: 2 });
  });

  it("keeps requirements in order when strengths go in a ring", () => {
    expect(
      columns(
        [
          line("blaze", "strong_against", "ember"),
          line("blaze", "needs", "ember"),
        ],
        ["Blaze", "Ember"],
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
