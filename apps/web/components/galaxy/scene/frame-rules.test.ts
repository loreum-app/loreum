import { describe, expect, it } from "vitest";
import {
  INACTIVE_NODE_OPACITY,
  LABEL_OPACITY,
  PICKABLE_OPACITY,
  UNLINKED_LINE_FADE,
  curveControlPoint,
  curvePoint,
  easeFactor,
  edgeOpacityTarget,
  flightEase,
  isTap,
  nodeBaseSize,
  nodeOpacityTarget,
  nodeScale,
  occluderFade,
  lineMayBeInReach,
  linePickable,
  lineReach,
  pickNearest,
  pickPointerTarget,
  pointedLineOpacityTarget,
  type LineCandidate,
  type PickCandidate,
  viewOffsetTarget,
  type NodeOpacityInput,
} from "./frame-rules";

function node(overrides: Partial<NodeOpacityInput> = {}): NodeOpacityInput {
  return {
    started: true,
    isFocus: false,
    focused: false,
    neighbor: null,
    matches: true,
    hovered: false,
    pointing: false,
    linked: false,
    ...overrides,
  };
}

describe("occluderFade", () => {
  it("fades a node whose icon overlaps the focus's icon on screen to a quarter", () => {
    // Centres 40 px apart; radii 12 and 30 overlap by 2 px.
    expect(occluderFade(40, 12, 30, false)).toBe(0.25);
  });

  it("leaves a node clear of the focus's icon at full strength", () => {
    expect(occluderFade(42, 12, 30, false)).toBe(1);
  });

  it("restores a faded node while it is hovered", () => {
    expect(occluderFade(10, 12, 30, true)).toBe(1);
  });
});

describe("nodeOpacityTarget", () => {
  it("shows an entity that has started when nothing is focused", () => {
    expect(nodeOpacityTarget(node())).toBe(1);
  });

  it("hides an entity that has not started yet", () => {
    expect(nodeOpacityTarget(node({ started: false }))).toBe(0);
  });

  it("shows the focused entity even before it has started", () => {
    expect(
      nodeOpacityTarget(node({ started: false, isFocus: true, focused: true })),
    ).toBe(1);
  });

  it("weights entities by their connection to the focus", () => {
    expect(
      [
        node({ focused: true, neighbor: "active" }),
        node({ focused: true, neighbor: "inactive" }),
        node({ focused: true, neighbor: null }),
      ].map(nodeOpacityTarget),
    ).toEqual([1, 0.45, 0.12]);
  });

  it("fades entities the filters leave out, less so for the focus's connections", () => {
    expect(
      [
        node({ matches: false }),
        node({ matches: false, focused: true, neighbor: "active" }),
      ].map(nodeOpacityTarget),
    ).toEqual([0.12, 0.4]);
  });

  it("never fades the focused entity for failing the filters", () => {
    expect(
      nodeOpacityTarget(node({ isFocus: true, focused: true, matches: false })),
    ).toBe(1);
  });

  it("raises a hovered entity to nearly full opacity, even one not started", () => {
    expect(nodeOpacityTarget(node({ started: false, hovered: true }))).toBe(
      0.95,
    );
  });
});

describe("pointing at an entity with nothing focused", () => {
  it("dims the entities it isn't connected to and leaves its connections alone", () => {
    expect({
      hovered: nodeOpacityTarget(
        node({ pointing: true, linked: true, hovered: true }),
      ),
      connection: nodeOpacityTarget(node({ pointing: true, linked: true })),
      stranger: nodeOpacityTarget(node({ pointing: true })),
    }).toEqual({ hovered: 1, connection: 1, stranger: 0.35 });
  });

  it("leaves a dimmed entity bright enough to point at, brighter than the lines between such entities, and without a name", () => {
    const stranger = nodeOpacityTarget(node({ pointing: true }));
    expect(stranger).toBeGreaterThan(PICKABLE_OPACITY);
    expect(stranger).toBeGreaterThan(UNLINKED_LINE_FADE);
    expect(stranger).toBeLessThan(LABEL_OPACITY);
  });

  it("keeps the name of a focus's connection that doesn't hold at the slider year", () => {
    const inactive = nodeOpacityTarget(
      node({ focused: true, neighbor: "inactive" }),
    );
    expect(inactive).toBe(INACTIVE_NODE_OPACITY);
    expect(inactive).toBeGreaterThan(LABEL_OPACITY);
  });

  it("keeps a connection that hasn't started hidden", () => {
    expect(
      nodeOpacityTarget(node({ pointing: true, linked: true, started: false })),
    ).toBe(0);
  });
});

describe("nodeScale", () => {
  it("sizes nodes by their connection count", () => {
    expect([0, 4, 9].map(nodeBaseSize)).toEqual([15, 28, 34.5]);
  });

  it("draws a living, fully visible node at its base size", () => {
    expect(nodeScale(20, 1, 1, 0, false)).toBe(20);
  });

  it("enlarges the focus by 30% and a hovered node by up to 30%", () => {
    expect([
      nodeScale(20, 1, 1, 0, true),
      nodeScale(20, 1, 1, 1, false),
    ]).toEqual([26, 26]);
  });

  it("shrinks an ended, hidden node to under a third of its base size", () => {
    expect(nodeScale(20, 0, 0, 0, false)).toBeCloseTo(6.3, 10);
  });
});

describe("edgeOpacityTarget", () => {
  const base = 0.34;

  it("draws an active relationship at the theme's base opacity with nothing focused", () => {
    expect(
      edgeOpacityTarget(true, false, false, true, false, false, base),
    ).toBe(0.34);
  });

  it("hides a relationship that is not active at the slider year", () => {
    expect(edgeOpacityTarget(false, false, false, true, true, true, base)).toBe(
      0,
    );
  });

  it("brings the focus's relationships forward and nearly hides the rest", () => {
    expect([
      edgeOpacityTarget(true, true, true, true, false, false, base),
      edgeOpacityTarget(true, true, false, true, false, false, base),
    ]).toEqual([0.95, 0.05]);
  });

  it("fades a relationship whose end the filters leave out, unless it is the focus's", () => {
    expect([
      edgeOpacityTarget(true, false, false, false, false, false, base),
      edgeOpacityTarget(true, true, true, false, false, false, base),
    ]).toEqual([0.34 * 0.15, 0.95]);
  });

  it("brings the hovered entity's active relationships forward and dims the rest when nothing is focused", () => {
    expect([
      edgeOpacityTarget(true, false, false, false, true, true, base),
      edgeOpacityTarget(true, false, false, true, true, false, base),
    ]).toEqual([0.9, expect.closeTo(0.102, 10)]);
  });
});

describe("pointedLineOpacityTarget", () => {
  it("draws the line under the pointer like the focus's lines while its relationship holds", () => {
    expect(pointedLineOpacityTarget(true)).toBe(0.95);
  });

  it("keeps a line whose relationships don't hold at the slider year hidden under the pointer", () => {
    expect(pointedLineOpacityTarget(false)).toBe(0);
  });
});

describe("linePickable", () => {
  it("lets the pointer pick a drawn line, however faint", () => {
    expect(linePickable(0.05 * 0.15, true, true)).toBe(true);
  });

  it("never lets the pointer pick a line that isn't drawn, such as an inactive one", () => {
    expect([
      linePickable(0, true, true),
      linePickable(0.004, true, true),
    ]).toEqual([false, false]);
  });

  it("needs both ends drawn", () => {
    expect([
      linePickable(0.9, false, true),
      linePickable(0.9, true, false),
    ]).toEqual([false, false]);
  });
});

describe("easing", () => {
  it("covers the same share of a gap in one second whatever the frame rate", () => {
    const remaining = (fps: number) => {
      let gap = 1;
      for (let i = 0; i < fps; i++) gap *= 1 - easeFactor(0.02, 1 / fps);
      return gap;
    };
    expect(remaining(30)).toBeCloseTo(0.02, 10);
    expect(remaining(144)).toBeCloseTo(0.02, 10);
  });

  it("eases flights out on a cubic curve", () => {
    expect([0, 0.5, 1].map(flightEase)).toEqual([0, 0.875, 1]);
  });
});

describe("viewOffsetTarget", () => {
  it("shifts the view centre to the middle of the area the panels leave free", () => {
    const out = { x: 0, y: 0 };
    viewOffsetTarget(
      { left: 300, top: 60, right: 1000, bottom: 700 },
      1200,
      800,
      out,
    );
    expect(out).toEqual({ x: 50, y: -20 });
  });
});

describe("curvePoint", () => {
  it("bows a relationship's curve away from the galaxy centre", () => {
    const out = new Float32Array(3);
    // Midpoint (50, 0, 0), distance 100: the control point is pushed
    // 100 * 0.18 + 4 = 22 further out, to (72, 0, 0). Halfway along,
    // x = 0.25 * 0 + 0.5 * 72 + 0.25 * 100 = 61.
    curvePoint(0, 0, 0, 100, 0, 0, 0.5, out, 0);
    expect([...out]).toEqual([61, 0, 0]);
  });

  it("starts and ends at the two entities", () => {
    const out = new Float32Array(6);
    curvePoint(10, 20, 30, -40, 5, 60, 0, out, 0);
    curvePoint(10, 20, 30, -40, 5, 60, 1, out, 3);
    expect([...out]).toEqual([10, 20, 30, -40, 5, 60]);
  });

  it("does not bow a curve whose midpoint is the galaxy centre beyond its straight line", () => {
    const out = new Float32Array(3);
    curvePoint(-50, 0, 0, 50, 0, 0, 0.5, out, 0);
    expect([...out]).toEqual([0, 0, 0]);
  });
});

describe("curveControlPoint", () => {
  it("pushes the midpoint away from the galaxy centre by 18% of the distance plus 4", () => {
    const out = new Float32Array(3);
    curveControlPoint(0, 0, 0, 100, 0, 0, out, 0);
    expect([...out]).toEqual([72, 0, 0]);
  });
});

describe("lineMayBeInReach", () => {
  // A curve's screen points: start, control point, end.
  const hull = Float32Array.from([0, 0, 100, -40, 200, 0]);

  it("keeps a pointer inside the box around the curve's three points, padded by the reach", () => {
    expect([
      lineMayBeInReach(100, -20, hull, 8),
      lineMayBeInReach(-8, 0, hull, 8),
      lineMayBeInReach(100, 8, hull, 8),
    ]).toEqual([true, true, true]);
  });

  it("rejects a pointer outside that box", () => {
    expect([
      lineMayBeInReach(-9, 0, hull, 8),
      lineMayBeInReach(100, 9, hull, 8),
      lineMayBeInReach(100, -49, hull, 8),
    ]).toEqual([false, false, false]);
  });

  it("keeps a line with a point behind the camera, whose box isn't known", () => {
    const behind = Float32Array.from([0, 0, Number.NaN, 0, 200, 0]);
    expect(lineMayBeInReach(100, 500, behind, 8)).toBe(true);
  });
});

describe("isTap", () => {
  it("counts a pointer that moved at most 6 px as a tap", () => {
    expect([
      isTap({ x: 0, y: 0 }, { x: 6, y: 0 }),
      isTap({ x: 0, y: 0 }, { x: 5, y: 4 }),
    ]).toEqual([true, false]);
  });
});

describe("pickNearest", () => {
  const node = (
    id: string,
    x: number,
    y: number,
    radius: number,
  ): PickCandidate => ({
    id,
    x,
    y,
    radius,
  });

  it("picks a node drawn smaller than a fingertip from up to 22 px away", () => {
    expect(pickNearest(100, 100, [node("tiny", 121, 100, 4)], 1)).toBe("tiny");
    expect(pickNearest(100, 100, [node("tiny", 123, 100, 4)], 1)).toBeNull();
  });

  it("picks anywhere inside a node drawn larger than 22 px", () => {
    expect(pickNearest(100, 100, [node("big", 139, 100, 40)], 1)).toBe("big");
  });

  it("picks the node whose centre is nearest when several are in reach", () => {
    expect(
      pickNearest(
        100,
        100,
        [
          node("far", 115, 100, 6),
          node("near", 92, 104, 6),
          node("out", 200, 200, 6),
        ],
        3,
      ),
    ).toBe("near");
  });

  it("ignores pooled candidates past the count", () => {
    expect(
      pickNearest(
        100,
        100,
        [node("a", 150, 100, 4), node("stale", 100, 100, 4)],
        1,
      ),
    ).toBeNull();
  });
});

describe("pickPointerTarget", () => {
  const node = (id: string, x: number, y: number): PickCandidate => ({
    id,
    x,
    y,
    radius: 10,
  });
  // A line drawn through the given screen points, in px.
  const line = (key: string, ...points: [number, number][]): LineCandidate => ({
    key,
    points: Float32Array.from(points.flat()),
  });

  it("picks the line nearest the pointer among those within reach", () => {
    const lines = [
      line("upper", [0, 90], [200, 90]),
      line("lower", [0, 106], [200, 106]),
    ];
    expect(pickPointerTarget(100, 100, [], 0, lines, 2, 8)).toEqual({
      kind: "line",
      key: "lower",
    });
  });

  it("measures to the nearest segment of a bent line, not only its points", () => {
    const bent = line("bent", [0, 0], [100, 100], [200, 0]);
    expect(pickPointerTarget(150, 57, [], 0, [bent], 1, 8)).toEqual({
      kind: "line",
      key: "bent",
    });
  });

  it("picks no line when the nearest is just out of reach", () => {
    const lines = [line("far", [0, 109], [200, 109])];
    expect(pickPointerTarget(100, 100, [], 0, lines, 1, 8)).toBeNull();
    expect(pickPointerTarget(100, 100, [], 0, lines, 1, 9)).toEqual({
      kind: "line",
      key: "far",
    });
  });

  it("prefers a node over a line under it", () => {
    const lines = [line("through", [0, 100], [200, 100])];
    expect(
      pickPointerTarget(100, 100, [node("luke", 104, 100)], 1, lines, 1, 8),
    ).toEqual({ kind: "entity", id: "luke" });
  });

  it("skips the parts of a line that are behind the camera", () => {
    const behind = line("behind", [0, 100], [Number.NaN, 0], [200, 100]);
    expect(pickPointerTarget(100, 100, [], 0, [behind], 1, 8)).toBeNull();
  });

  it("reads only the first `count` lines of a pooled array", () => {
    const lines = [
      line("used", [0, 0], [10, 0]),
      line("stale", [0, 100], [200, 100]),
    ];
    expect(pickPointerTarget(100, 100, [], 0, lines, 1, 8)).toBeNull();
  });
});

describe("lineReach", () => {
  it("gives a finger twice the mouse's reach either side of a line", () => {
    expect([lineReach("mouse"), lineReach("pen"), lineReach("touch")]).toEqual([
      8, 8, 16,
    ]);
  });
});
