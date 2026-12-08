import { describe, expect, it } from "vitest";
import { planLabels, yearStepFor, type LabelPlanInput } from "./label-plan";

const viewport = { width: 400, height: 300 };

function input(overrides: Partial<LabelPlanInput>): LabelPlanInput {
  return {
    entities: [],
    edges: [],
    focusId: null,
    hoverId: null,
    connectionIds: new Set(),
    degree: new Map(),
    nameOf: (id) => id,
    viewport,
    ...overrides,
  };
}

describe("planLabels", () => {
  it("gives the focus and its connections their places ahead of a better-connected entity", () => {
    const plan = planLabels(
      input({
        entities: [
          { id: "stranger", x: 100, y: 100, width: 60, height: 14 },
          { id: "luke", x: 110, y: 105, width: 40, height: 16 },
          { id: "han", x: 300, y: 50, width: 30, height: 14 },
        ],
        focusId: "luke",
        connectionIds: new Set(["han"]),
        degree: new Map([
          ["stranger", 9],
          ["luke", 3],
          ["han", 1],
        ]),
      }),
    );
    expect(plan).toEqual({
      entities: [
        { id: "luke", x: 90, y: 105, width: 40, height: 16 },
        { id: "han", x: 285, y: 50, width: 30, height: 14 },
      ],
      edges: [],
    });
  });

  it("keeps the alphabetically first of two equally connected overlapping labels", () => {
    const plan = planLabels(
      input({
        entities: [
          { id: "wedge", x: 100, y: 100, width: 50, height: 14 },
          { id: "biggs", x: 110, y: 104, width: 50, height: 14 },
        ],
        degree: new Map([
          ["wedge", 2],
          ["biggs", 2],
        ]),
        nameOf: (id) =>
          id === "wedge" ? "Wedge Antilles" : "Biggs Darklighter",
      }),
    );
    expect(plan.entities).toEqual([
      { id: "biggs", x: 85, y: 104, width: 50, height: 14 },
    ]);
  });

  it("moves a relationship label along its line until it clears the entity labels and earlier relationship labels", () => {
    // Luke's label covers y 100 to 116 at x 180 to 220.
    const luke = { id: "luke", x: 200, y: 100, width: 40, height: 16 };
    const downward = (t: number) => ({ x: 200, y: 116 + 200 * t });
    const throughLuke = (t: number) => ({ x: 200, y: 216 * t });
    const plan = planLabels(
      input({
        entities: [luke],
        edges: [
          // Listed out of rank order: Leia's label is placed after Han's.
          { otherId: "leia", width: 50, height: 12, pointAt: downward },
          { otherId: "han", width: 50, height: 12, pointAt: downward },
          { otherId: "obi-wan", width: 40, height: 12, pointAt: throughLuke },
        ],
        focusId: "luke",
        connectionIds: new Set(["han", "leia", "obi-wan"]),
        degree: new Map([
          ["han", 2],
          ["leia", 2],
          ["obi-wan", 1],
        ]),
        nameOf: (id) =>
          ({
            han: "Han Solo",
            leia: "Leia Organa",
            "obi-wan": "Obi-Wan Kenobi",
          })[id] ?? id,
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

  it("leaves out a relationship label that has no clear place on screen", () => {
    const plan = planLabels(
      input({
        entities: [{ id: "luke", x: 200, y: 100, width: 40, height: 16 }],
        edges: [
          {
            otherId: "han",
            width: 50,
            height: 12,
            pointAt: (t) => ({ x: -500 - t, y: 100 }),
          },
        ],
        focusId: "luke",
        connectionIds: new Set(["han"]),
      }),
    );
    expect(plan.edges).toEqual([]);
  });
});

describe("yearStepFor", () => {
  it("rounds a slider year to the nearest small step", () => {
    expect(yearStepFor(-19.3, 2)).toBe(-20);
    expect(yearStepFor(3.4, 5)).toBe(5);
    expect(yearStepFor(0.26, 0.5)).toBe(0.5);
  });
});
