import { describe, expect, it } from "vitest";
import {
  orderLabelCandidates,
  pairLabelText,
  placeEdgeLabel,
  placeLabels,
  type LabelBox,
} from "./labels";
import { buildGalaxyModel } from "./model";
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
  it("ranks the focus, then its connections, then the hovered entity, then the rest by connections", () => {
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
    ).toEqual(["luke", "anakin", "leia", "tatooine", "rebels", "padme"]);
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

  it("hides overlaps between large boxes that span several grid cells", () => {
    const boxes = [
      box("wide", 0, 0, 400, 200),
      box("inside", 300, 150, 50, 20),
      box("clear", 0, 200, 50, 20),
    ];
    expect(placeLabels(boxes, vp).map((b) => b.id)).toEqual(["wide", "clear"]);
  });

  it("keeps a label that is partly inside the viewport", () => {
    expect(placeLabels([box("edge", 950, 10)], vp).map((b) => b.id)).toEqual([
      "edge",
    ]);
  });

  it("places 500 labels without comparing every pair", () => {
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

  it("slides a relationship label along its line until it clears placed labels", () => {
    expect(
      placeEdgeLabel(line, size, [box("mid", 300, 292, 40, 16)], vp),
    ).toEqual({ x: 268, y: 300 });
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
});
