import { describe, expect, it } from "vitest";
import {
  computeLayout,
  focusNeighbors,
  focusTargets,
  layoutInput,
  layoutSignature,
  type RingBasis,
  type Vec3,
} from "./layout";
import { buildGalaxyModel } from "./model";
import { galaxyFixture } from "./test-fixtures";

const base = galaxyFixture();
const entityTemplate = base.entities[0]!;
const relationshipTemplate = base.relationships[0]!;
const model = buildGalaxyModel(base);
const input = layoutInput(model);
const home = computeLayout(input, { seed: 7 });

const IDENTITY_BASIS: RingBasis = {
  right: [1, 0, 0],
  up: [0, 1, 0],
  back: [0, 0, 1],
};

const radius = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
const dist2 = (a: Vec3, b: Vec3) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const dist = (pos: Map<string, Vec3>, a: string, b: string) =>
  Math.sqrt(dist2(pos.get(a)!, pos.get(b)!));
// Undoes the ring's vertical squash, so both axes measure the ring radius.
const ringRadius = (v: Vec3) => Math.hypot(v[0], v[1] / 0.62);

function expectVec(actual: Vec3 | undefined, expected: Vec3) {
  expect(actual).toBeDefined();
  const [x, y, z] = actual!;
  expect(x).toBeCloseTo(expected[0], 5);
  expect(y).toBeCloseTo(expected[1], 5);
  expect(z).toBeCloseTo(expected[2], 5);
}

describe("layoutInput", () => {
  it("lists every entity and each connected pair once, without self-relationships", () => {
    const withExtras = buildGalaxyModel(
      galaxyFixture({
        relationships: [
          ...base.relationships,
          {
            ...relationshipTemplate,
            id: "self",
            sourceEntityId: "luke",
            targetEntityId: "luke",
          },
        ],
      }),
    );
    expect(layoutInput(withExtras)).toEqual({
      ids: ["anakin", "luke", "leia", "padme", "rebels", "tatooine"],
      links: [
        ["anakin", "luke"],
        ["anakin", "leia"],
        ["luke", "leia"],
        ["leia", "rebels"],
        ["anakin", "padme"],
        ["luke", "tatooine"],
      ],
    });
  });
});

describe("computeLayout", () => {
  it("lays out the same graph the same way for the same seed", () => {
    expect(computeLayout(input, { seed: 7 })).toEqual(
      computeLayout(input, { seed: 7 }),
    );
  });

  it("lays out the graph differently for a different seed", () => {
    expect(computeLayout(input, { seed: 8 }).get("anakin")).not.toEqual(
      home.get("anakin"),
    );
  });

  it("returns a finite position for every entity and no others", () => {
    expect([...home.keys()]).toEqual(input.ids);
    for (const position of home.values()) {
      expect(position.every(Number.isFinite)).toBe(true);
    }
  });

  it("keeps connected entities closer together than unconnected ones", () => {
    expect(dist(home, "anakin", "luke")).toBeLessThan(
      dist(home, "tatooine", "rebels"),
    );
  });

  it("places entities without relationships on an outer belt beyond every connected one", () => {
    const pos = computeLayout(
      { ids: [...input.ids, "loner"], links: input.links },
      { seed: 7 },
    );
    const maxLinked = Math.max(...input.ids.map((id) => radius(pos.get(id)!)));
    expect(radius(pos.get("loner")!)).toBeGreaterThan(maxLinked);
  });

  it("keeps unconnected entities at least 40 apart horizontally", () => {
    const ids = Array.from({ length: 500 }, (_, i) => `loner-${i}`);
    const pos = computeLayout({ ids, links: [] }, { seed: 7 });
    const points = ids.map((id) => pos.get(id)!);
    let closest = Infinity;
    points.forEach((a, i) => {
      for (const b of points.slice(i + 1)) {
        closest = Math.min(closest, Math.hypot(a[0] - b[0], a[2] - b[2]));
      }
    });
    expect(closest).toBeGreaterThanOrEqual(40 - 1e-9);
  });

  it("puts 500 unconnected entities on belts no wider than radius 620", () => {
    // Belts from radius 80, 60 apart, holding 12, 21, 31, 40, 50, 59, 69, 78,
    // and 87 entities; the last 53 go on the belt at 620.
    const ids = Array.from({ length: 500 }, (_, i) => `loner-${i}`);
    const pos = computeLayout({ ids, links: [] }, { seed: 7 });
    const radii = ids.map((id) => {
      const [x, , z] = pos.get(id)!;
      return Math.round(Math.hypot(x, z) * 1000) / 1000;
    });
    expect([...new Set(radii)]).toEqual([
      80, 140, 200, 260, 320, 380, 440, 500, 560, 620,
    ]);
    expect(radii.filter((r) => r === 620)).toHaveLength(53);
  });

  it("starts from cached positions so existing entities barely move when one is added", () => {
    const after = computeLayout(
      { ids: [...input.ids, "new"], links: [...input.links, ["new", "luke"]] },
      { seed: 7, warmStart: home },
    );
    for (const id of input.ids) {
      expect(dist2(home.get(id)!, after.get(id)!)).toBeLessThan(25);
    }
    expect(dist(after, "new", "luke")).toBeLessThan(
      dist(after, "new", "rebels"),
    );
  });
});

describe("focusNeighbors", () => {
  it("lists each connection of the focus once, in relationship order, active when any relationship with it is", () => {
    // Luke's relationships in payload order: r1 (Anakin), r3 (Leia), r5
    // (Anakin again), r7 (Tatooine). At 3.5, r1, r3, and r5 are active and
    // r7 ended at 0.
    expect([...focusNeighbors(model, "luke", 3.5)]).toEqual([
      ["anakin", "active"],
      ["leia", "active"],
      ["tatooine", "inactive"],
    ]);
  });

  it("marks a connection inactive when none of its relationships is active", () => {
    // At -20 Luke has not been born, so nothing with him is active.
    expect([...focusNeighbors(model, "luke", -20)]).toEqual([
      ["anakin", "inactive"],
      ["leia", "inactive"],
      ["tatooine", "inactive"],
    ]);
  });
});

describe("focusTargets", () => {
  it("leaves every entity at home when nothing is focused", () => {
    expect(focusTargets(model, home, null, 3.5, IDENTITY_BASIS)).toEqual(home);
  });

  it("rings active connections nearer than inactive ones around the focus", () => {
    const t = focusTargets(model, home, "luke", 3.5, IDENTITY_BASIS);
    expect(t.get("luke")).toEqual([0, 0, 0]);
    expect(ringRadius(t.get("anakin")!)).toBeCloseTo(120, 5); // r1 and r5 active at 3.5
    expect(ringRadius(t.get("tatooine")!)).toBeCloseTo(185, 5); // r7 ended at 0
    expect(radius(t.get("rebels")!)).toBeGreaterThan(400); // not connected to Luke
  });

  it("orders the active ring by relationship order and offsets the inactive ring by half a step", () => {
    const t = focusTargets(model, home, "luke", 3.5, IDENTITY_BASIS);
    // Angles: anakin 0.3, leia 0.3 + PI, tatooine 0.3 + PI / 1.
    expectVec(t.get("anakin"), [114.6403787, 21.9867034, 10.1635645]);
    expectVec(t.get("leia"), [-114.6403787, -21.9867034, 10.1635645]);
    expectVec(t.get("tatooine"), [-176.7372505, -33.8961677, 10.1635645]);
  });

  it("draws the ring in the plane of the given basis", () => {
    const sideOn: RingBasis = {
      right: [0, 0, 1],
      up: [0, 1, 0],
      back: [-1, 0, 0],
    };
    const t = focusTargets(model, home, "luke", 3.5, sideOn);
    expectVec(t.get("anakin"), [-10.1635645, 21.9867034, 114.6403787]);
  });

  it("pushes unconnected entities out along their direction from the focus and back from the camera", () => {
    const handMade = new Map<string, Vec3>([
      ["anakin", [0, 0, 0]],
      ["luke", [10, 0, 0]],
      ["leia", [20, 0, 0]],
      ["padme", [0, 0, 30]],
      ["rebels", [40, 0, 40]],
      ["tatooine", [10, 0, 20]],
    ]);
    const t = focusTargets(model, handMade, "luke", 3.5, IDENTITY_BASIS);
    // Rebels is 50 from Luke along (0.6, 0, 0.8): pushed out to 460 + 25, then back 200.
    expectVec(t.get("rebels"), [291, 0, 188]);
    // Padmé is 31.6227766 from Luke along (-10, 0, 30) / 31.6227766.
    expectVec(t.get("padme"), [-150.4647724, 0, 251.3943171]);
    expect([...t.keys()].sort()).toEqual([...handMade.keys()].sort());
  });
});

describe("layoutSignature", () => {
  it("is the same for the same entities and connected pairs", () => {
    expect(layoutSignature(buildGalaxyModel(galaxyFixture()))).toBe(
      layoutSignature(model),
    );
  });

  it("ignores entity and relationship order", () => {
    const reordered = buildGalaxyModel(
      galaxyFixture({
        entities: [...base.entities].reverse(),
        relationships: [...base.relationships].reverse(),
      }),
    );
    expect(layoutSignature(reordered)).toBe(layoutSignature(model));
  });

  it("ignores relationship details that do not change who is connected", () => {
    const relabelled = buildGalaxyModel(
      galaxyFixture({
        relationships: [
          ...base.relationships.map((r) => ({ ...r, label: "Knows" })),
          { ...relationshipTemplate, id: "second-anakin-luke" },
        ],
      }),
    );
    expect(layoutSignature(relabelled)).toBe(layoutSignature(model));
  });

  it("changes when an entity is added", () => {
    const added = buildGalaxyModel(
      galaxyFixture({
        entities: [...base.entities, { ...entityTemplate, id: "yoda" }],
      }),
    );
    expect(layoutSignature(added)).not.toBe(layoutSignature(model));
  });

  it("changes when an entity is removed", () => {
    const removed = buildGalaxyModel(
      galaxyFixture({
        entities: base.entities.filter((e) => e.id !== "padme"),
        relationships: base.relationships.filter((r) => r.id !== "r6"),
      }),
    );
    expect(layoutSignature(removed)).not.toBe(layoutSignature(model));
  });

  it("changes when two entities become connected", () => {
    const connected = buildGalaxyModel(
      galaxyFixture({
        relationships: [
          ...base.relationships,
          {
            ...relationshipTemplate,
            id: "padme-tatooine",
            sourceEntityId: "padme",
            targetEntityId: "tatooine",
          },
        ],
      }),
    );
    expect(layoutSignature(connected)).not.toBe(layoutSignature(model));
  });
});
