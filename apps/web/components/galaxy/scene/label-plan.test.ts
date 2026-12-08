import { describe, expect, it } from "vitest";
import {
  iconReach,
  nodesMoving,
  planLabels,
  yearStepFor,
  type LabelPlanInput,
} from "./label-plan";

const viewport = { width: 400, height: 300 };

function input(overrides: Partial<LabelPlanInput>): LabelPlanInput {
  return {
    entities: [],
    ranked: [],
    icons: [],
    edges: [],
    viewport,
    ...overrides,
  };
}

// Labels sit 4 px from their icon: below at y + radius + 4, above with their
// bottom at y - radius - 4, and outside at x ± (radius + 4).
describe("nodesMoving", () => {
  const settled = {
    model: null,
    visibleIds: null,
    matchIds: null,
    focusId: "luke",
    hoveredId: null,
    yearStep: 3,
    arrangement: "disc" as const,
    basisVersion: 4,
  };

  it("reports nodes moving when the arrangement changes either way", () => {
    expect([
      nodesMoving(settled, { ...settled, arrangement: "sphere" }),
      nodesMoving(
        { ...settled, arrangement: "sphere" },
        { ...settled, arrangement: "disc" },
      ),
    ]).toEqual([true, true]);
  });

  it("reports nodes moving when the focus, hover, year step, or bases change", () => {
    expect([
      nodesMoving(settled, { ...settled, focusId: "leia" }),
      nodesMoving(settled, { ...settled, hoveredId: "han" }),
      nodesMoving(settled, { ...settled, yearStep: 4 }),
      nodesMoving(settled, { ...settled, basisVersion: 5 }),
    ]).toEqual([true, true, true, true]);
  });

  it("reports nodes still when nothing they depend on changed", () => {
    expect(nodesMoving(settled, { ...settled })).toBe(false);
  });
});

describe("planLabels", () => {
  it("drops a lower-ranked label that overlaps a better-ranked one", () => {
    const plan = planLabels(
      input({
        entities: [
          {
            id: "stranger",
            x: 100,
            y: 80,
            radius: 16,
            width: 60,
            height: 14,
            outward: null,
          },
          {
            id: "luke",
            x: 110,
            y: 62.5,
            radius: 38.5,
            width: 40,
            height: 16,
            outward: null,
          },
          {
            id: "han",
            x: 300,
            y: 40,
            radius: 6,
            width: 30,
            height: 14,
            outward: null,
          },
        ],
        ranked: ["luke", "han", "stranger"],
      }),
    );
    expect(plan).toEqual({
      entities: [
        {
          id: "luke",
          side: "below",
          box: { id: "luke", x: 90, y: 105, width: 40, height: 16 },
        },
        {
          id: "han",
          side: "below",
          box: { id: "han", x: 285, y: 50, width: 30, height: 14 },
        },
        {
          id: "stranger",
          side: "above",
          box: { id: "stranger", x: 70, y: 46, width: 60, height: 14 },
        },
      ],
      edges: [],
    });
  });

  it("moves a label above its node when the space below covers another entity's icon", () => {
    const plan = planLabels(
      input({
        entities: [
          {
            id: "yoda",
            x: 200,
            y: 105,
            radius: 11,
            width: 30,
            height: 14,
            outward: null,
          },
        ],
        ranked: ["yoda"],
        icons: [
          { id: "yoda", x: 189, y: 94, width: 22, height: 22 },
          { id: "dagobah", x: 190, y: 125, width: 20, height: 20 },
        ],
      }),
    );
    expect(plan.entities).toEqual([
      {
        id: "yoda",
        side: "above",
        box: { id: "yoda", x: 185, y: 76, width: 30, height: 14 },
      },
    ]);
  });

  it("hides a label when both its places would cover other entities' icons", () => {
    const plan = planLabels(
      input({
        entities: [
          {
            id: "yoda",
            x: 200,
            y: 105,
            radius: 11,
            width: 30,
            height: 14,
            outward: null,
          },
        ],
        ranked: ["yoda"],
        icons: [
          { id: "dagobah", x: 190, y: 125, width: 20, height: 20 },
          { id: "r2", x: 195, y: 70, width: 20, height: 10 },
        ],
      }),
    );
    expect(plan.entities).toEqual([]);
  });

  it("puts a connection's name beside its node, away from the focus, when above and below both cover icons", () => {
    const plan = planLabels(
      input({
        entities: [
          {
            id: "anakin",
            x: 250,
            y: 150,
            radius: 20,
            width: 80,
            height: 14,
            outward: "right",
          },
        ],
        ranked: ["anakin"],
        icons: [
          { id: "anakin", x: 230, y: 130, width: 40, height: 40 },
          { id: "leia", x: 240, y: 100, width: 20, height: 25 },
          { id: "beru", x: 240, y: 180, width: 20, height: 20 },
        ],
      }),
    );
    expect(plan.entities).toEqual([
      {
        id: "anakin",
        side: "outside",
        box: { id: "anakin", x: 274, y: 143, width: 80, height: 14 },
      },
    ]);
  });

  it("puts a connection left of the focus on its node's left side", () => {
    const plan = planLabels(
      input({
        entities: [
          {
            id: "lando",
            x: 150,
            y: 150,
            radius: 20,
            width: 80,
            height: 14,
            outward: "left",
          },
        ],
        ranked: ["lando"],
        icons: [
          { id: "chewie", x: 140, y: 100, width: 20, height: 25 },
          { id: "r2", x: 140, y: 180, width: 20, height: 20 },
        ],
      }),
    );
    expect(plan.entities).toEqual([
      {
        id: "lando",
        side: "outside",
        box: { id: "lando", x: 46, y: 143, width: 80, height: 14 },
      },
    ]);
  });

  it("names a node behind the focus's icon when its label has room, as when it is hovered", () => {
    // Biggs's centre is inside Luke's icon, as for a node behind the focus.
    // A hovered node is never faded, so its label must still be placed.
    const plan = planLabels(
      input({
        entities: [
          {
            id: "luke",
            x: 200,
            y: 150,
            radius: 40,
            width: 90,
            height: 16,
            outward: null,
          },
          {
            id: "biggs",
            x: 220,
            y: 140,
            radius: 10,
            width: 40,
            height: 14,
            outward: "right",
          },
        ],
        ranked: ["luke", "biggs"],
      }),
    );
    expect(plan.entities).toEqual([
      {
        id: "luke",
        side: "below",
        box: { id: "luke", x: 155, y: 194, width: 90, height: 16 },
      },
      {
        id: "biggs",
        side: "below",
        box: { id: "biggs", x: 200, y: 154, width: 40, height: 14 },
      },
    ]);
  });

  it("moves a relationship label along its line until it clears entity labels and earlier relationship labels", () => {
    // Luke's label covers y 100 to 116 at x 180 to 220.
    const downward = (t: number) => ({ x: 200, y: 116 + 200 * t });
    const throughLuke = (t: number) => ({ x: 200, y: 216 * t });
    const plan = planLabels(
      input({
        entities: [
          {
            id: "luke",
            x: 200,
            y: 70,
            radius: 26,
            width: 40,
            height: 16,
            outward: null,
          },
        ],
        ranked: ["luke", "han", "leia", "obi-wan"],
        edges: [
          // Listed out of rank order: Leia's label is placed after Han's.
          { otherId: "leia", width: 50, height: 12, pointAt: downward },
          { otherId: "han", width: 50, height: 12, pointAt: downward },
          { otherId: "obi-wan", width: 40, height: 12, pointAt: throughLuke },
        ],
      }),
    );
    expect(plan.edges).toEqual([
      {
        otherId: "han",
        t: 0.5,
        x: 200,
        y: 216,
        box: { id: "edge-label", x: 175, y: 210, width: 50, height: 12 },
      },
      {
        otherId: "leia",
        t: 0.42,
        x: 200,
        y: 200,
        box: { id: "edge-label", x: 175, y: 194, width: 50, height: 12 },
      },
      {
        otherId: "obi-wan",
        t: 0.42,
        x: 200,
        y: 90.72,
        box: { id: "edge-label", x: 180, y: 84.72, width: 40, height: 12 },
      },
    ]);
  });

  it("slides a relationship label off another entity's icon", () => {
    const plan = planLabels(
      input({
        ranked: ["han"],
        icons: [{ id: "chewie", x: 190, y: 140, width: 20, height: 20 }],
        edges: [
          {
            otherId: "han",
            width: 40,
            height: 12,
            pointAt: (t) => ({ x: 200, y: 300 * t }),
          },
        ],
      }),
    );
    expect(plan.edges).toEqual([
      {
        otherId: "han",
        t: 0.42,
        x: 200,
        y: 126,
        box: { id: "edge-label", x: 180, y: 120, width: 40, height: 12 },
      },
    ]);
  });

  it("leaves out a relationship label that has no clear place on screen", () => {
    const plan = planLabels(
      input({
        ranked: ["han"],
        edges: [
          {
            otherId: "han",
            width: 50,
            height: 12,
            pointAt: (t) => ({ x: -500 - t, y: 100 }),
          },
        ],
      }),
    );
    expect(plan.edges).toEqual([]);
  });
});

describe("iconReach", () => {
  // Shares of the node sprite's width: the drawn node reaches 102/256, and a
  // ring reaches 124/256 of a ring sprite 1.35 (focus) or 1.3 (hover) times
  // the node's size.
  it("makes the focused entity's icon reach its ring's edge, so labels clear the ring", () => {
    expect({
      focus: iconReach("luke", "luke", null),
      hovered: iconReach("leia", "luke", "leia"),
      other: iconReach("han", "luke", "leia"),
    }).toEqual({
      focus: expect.closeTo(0.65390625, 10),
      hovered: expect.closeTo(0.6296875, 10),
      other: expect.closeTo(0.3984375, 10),
    });
  });
});

describe("yearStepFor", () => {
  it("rounds a slider year to the nearest small step", () => {
    expect(yearStepFor(-19.3, 2)).toBe(-20);
    expect(yearStepFor(3.4, 5)).toBe(5);
    expect(yearStepFor(0.26, 0.5)).toBe(0.5);
  });
});
