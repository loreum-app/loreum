import { describe, expect, it } from "vitest";
import {
  orderLabelCandidates,
  lineRelationships,
  pairLabelText,
  placeEdgeLabel,
  placeLabels,
  type LabelBox,
} from "./labels";
import { buildGalaxyModel, pairKey } from "./model";
import { galaxyFixture } from "./test-fixtures";

const model = buildGalaxyModel(galaxyFixture());
const vp = { width: 1000, height: 800 };

function box(
  id: string,
  x: number,
  y: number,
  width = 100,
  height = 16,
): LabelBox {
  return { id, x, y, width, height };
}

describe("orderLabelCandidates", () => {
  it("ranks the focus, then the hovered entity, then the focus's connections, then the rest by connections", () => {
    const ctx = {
      focusId: "luke",
      connectionIds: new Set(["anakin", "leia", "tatooine"]),
      hoverId: "rebels",
      degree: model.degree,
    };
    expect(
      orderLabelCandidates(
        ["padme", "rebels", "tatooine", "leia", "anakin", "luke"],
        ctx,
      ),
    ).toEqual(["luke", "rebels", "anakin", "leia", "tatooine", "padme"]);
  });

  it("keeps input order between entities with equal connection counts", () => {
    const degree = new Map([
      ["a", 2],
      ["b", 2],
      ["c", 2],
    ]);
    const ctx = {
      focusId: null,
      connectionIds: new Set<string>(),
      hoverId: null,
      degree,
    };
    expect(orderLabelCandidates(["c", "a", "b"], ctx)).toEqual(["c", "a", "b"]);
  });
});

describe("orderLabelCandidates ties", () => {
  it("orders equal connection counts by name, then id, whatever the input order", () => {
    const names = new Map([
      ["x", "Zed"],
      ["y", "Amy"],
      ["z", "Amy"],
    ]);
    const ctx = {
      focusId: null,
      connectionIds: new Set<string>(),
      hoverId: null,
      degree: new Map([
        ["x", 1],
        ["y", 1],
        ["z", 1],
      ]),
      nameOf: (id: string) => names.get(id)!,
    };
    expect(orderLabelCandidates(["x", "z", "y"], ctx)).toEqual(["y", "z", "x"]);
  });
});

describe("placeLabels", () => {
  it("hides a label whose box overlaps one already placed, and labels outside the viewport", () => {
    const boxes = [
      box("a", 10, 10),
      box("b", 40, 12),
      box("c", 300, 10),
      box("d", 2000, 10),
    ];
    expect(placeLabels(boxes, vp)).toEqual([boxes[0], boxes[2]]);
  });

  it("allows boxes that only touch edges", () => {
    const boxes = [box("a", 0, 0), box("b", 100, 0), box("c", 0, 16)];
    expect(placeLabels(boxes, vp).map((b) => b.id)).toEqual(["a", "b", "c"]);
  });

  it("hides a label that overlaps a box placed before this pass", () => {
    const boxes = [box("a", 10, 10), box("b", 500, 10)];
    expect(
      placeLabels(boxes, vp, [box("pinned", 50, 14)]).map((b) => b.id),
    ).toEqual(["b"]);
  });

  it("places a blocked label at the first of its alternative positions that is clear", () => {
    const pinned = [box("icon", 50, 30, 20, 20), box("other", 40, 0, 40, 16)];
    const below = box("luke", 40, 42, 40, 16);
    expect(placeLabels([below], vp, pinned, () => [])).toEqual([]);
    const moved = placeLabels([below], vp, pinned, (label) =>
      label.id === "luke"
        ? [box("luke", 40, 0, 40, 16), box("luke", 74, 32, 40, 16)]
        : [],
    );
    expect(moved).toEqual([box("luke", 74, 32, 40, 16)]);
  });

  it("hides overlaps between large boxes that span several grid cells", () => {
    const boxes = [
      box("wide", 0, 0, 400, 200),
      box("inside", 300, 150, 50, 20),
      box("clear", 0, 200, 50, 20),
    ];
    expect(placeLabels(boxes, vp).map((b) => b.id)).toEqual(["wide", "clear"]);
  });

  it("hides boxes wholly above or left of the viewport", () => {
    const boxes = [box("above", 10, -20), box("left", -150, 10)];
    expect(placeLabels(boxes, vp)).toEqual([]);
  });

  it("hides a box straddling the left edge that overlaps its neighbor", () => {
    const boxes = [box("a", -30, 10), box("b", 20, 12)];
    expect(placeLabels(boxes, vp).map((b) => b.id)).toEqual(["a"]);
  });

  it("keeps a label that is partly inside the viewport", () => {
    expect(placeLabels([box("edge", 950, 10)], vp).map((b) => b.id)).toEqual([
      "edge",
    ]);
  });

  it("smoke test: places 500 labels within a generous time budget", () => {
    const boxes = Array.from({ length: 500 }, (_, i) =>
      box(`n${i}`, (i * 37) % 900, (i * 53) % 780),
    );
    const start = performance.now();
    placeLabels(boxes, vp);
    expect(performance.now() - start).toBeLessThan(50);
  });
});

describe("placeEdgeLabel", () => {
  const line = (t: number) => ({ x: 100 + t * 400, y: 300 });
  const size = { width: 60, height: 14 };

  it("moves to the next stop when the 0.42 stop is also blocked", () => {
    const blocked = [box("a", 300, 292, 1, 16), box("b", 240, 292, 20, 16)];
    const spot = placeEdgeLabel(line, size, blocked, vp);
    expect({ t: spot?.t, x: spot?.x }).toEqual({ t: 0.58, x: 332 });
  });

  it("rejects stops that fall outside the viewport", () => {
    const offscreen = (t: number) => ({ x: t * 400 - 1000, y: 300 });
    expect(placeEdgeLabel(offscreen, size, [], vp)).toBeNull();
  });

  it("moves an edge label off a placed node label and returns its box", () => {
    const nodes = placeLabels([box("node", 270, 292, 60, 16)], vp);
    expect(placeEdgeLabel(line, size, nodes, vp)).toEqual({
      t: 0.34,
      x: 236,
      y: 300,
      box: { id: "edge-label", x: 206, y: 293, width: 60, height: 14 },
    });
  });

  it("slides a relationship label along its line until it clears placed labels", () => {
    expect(
      placeEdgeLabel(line, size, [box("mid", 300, 292, 40, 16)], vp),
    ).toEqual({
      t: 0.42,
      x: 268,
      y: 300,
      box: { id: "edge-label", x: 238, y: 293, width: 60, height: 14 },
    });
  });

  it("keeps clear of another relationship label, so labels on neighbouring lines don't stack into a column", () => {
    const below = { ...box("edge-label", 270, 307, 60, 14) };
    expect(placeEdgeLabel(line, size, [below], vp)).toEqual({
      t: 0.26,
      x: 204,
      y: 300,
      box: { id: "edge-label", x: 174, y: 293, width: 60, height: 14 },
    });
  });

  it("still sits right beside a node label", () => {
    const nodeLabel = box("node", 270, 307, 60, 14);
    expect(placeEdgeLabel(line, size, [nodeLabel], vp)?.t).toBe(0.5);
  });

  it("hides a relationship label that clears nothing along its line", () => {
    expect(
      placeEdgeLabel(line, size, [box("wall", 0, 280, 1000, 40)], vp),
    ).toBeNull();
  });
});

describe("pairLabelText", () => {
  it("joins the labels of every active relationship between a pair, from the focus's side", () => {
    expect(pairLabelText(model, "luke", "anakin", 3.5)).toBe(
      "Son of · Confronted",
    );
    expect(pairLabelText(model, "luke", "anakin", 0)).toBe("Son of");
    expect(pairLabelText(model, "luke", "padme", 0)).toBeNull();
  });

  it("reads a relationship saved with only the source's label from source to target when the focus is its target", () => {
    expect([
      pairLabelText(model, "luke", "tatooine", -1),
      pairLabelText(model, "tatooine", "luke", -1),
    ]).toEqual(["Raised on", "Luke Skywalker → Raised on → Tatooine"]);
  });
});

describe("lineRelationships", () => {
  it("reads every relationship on a line from the focus's side when the line is the focus's", () => {
    expect(lineRelationships(model, pairKey("anakin", "luke"), "luke")).toEqual(
      [
        { id: "r1", text: "Son of Anakin Skywalker" },
        { id: "r5", text: "Confronted Anakin Skywalker" },
      ],
    );
  });

  it("reads a line away from the focus from its first relationship's source", () => {
    expect(lineRelationships(model, pairKey("luke", "anakin"), null)).toEqual([
      { id: "r1", text: "Father of Luke Skywalker" },
      { id: "r5", text: "Confronted by Luke Skywalker" },
    ]);
    expect(lineRelationships(model, pairKey("luke", "leia"), "rebels")).toEqual(
      [{ id: "r3", text: "Twin of Leia Organa" }],
    );
  });

  it("keeps only the relationships that hold at the given year", () => {
    expect(
      lineRelationships(model, pairKey("anakin", "luke"), "luke", { at: 0 }),
    ).toEqual([{ id: "r1", text: "Son of Anakin Skywalker" }]);
    expect(
      lineRelationships(model, pairKey("anakin", "luke"), "luke", { at: 3.5 }),
    ).toEqual([
      { id: "r1", text: "Son of Anakin Skywalker" },
      { id: "r5", text: "Confronted Anakin Skywalker" },
    ]);
  });

  it("has nothing for a pair with no relationships", () => {
    expect(lineRelationships(model, pairKey("padme", "rebels"), null)).toEqual(
      [],
    );
  });
});
