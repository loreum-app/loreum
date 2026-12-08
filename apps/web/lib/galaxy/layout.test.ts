import { describe, expect, it } from "vitest";
import { computeLayout } from "./force-layout";
import {
  focusNeighbors,
  focusTargets,
  layoutInput,
  layoutSignature,
  provisionalLayout,
  type FocusNeighbor,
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

describe("provisionalLayout", () => {
  it("keeps previous positions, starts a new entity beside its connection, and puts an unconnected newcomer on the belt", () => {
    const shown = provisionalLayout(
      {
        ids: ["kenobi", "maul", "qui-gon", "yoda"],
        links: [
          ["kenobi", "maul"],
          ["kenobi", "qui-gon"],
        ],
      },
      new Map<string, Vec3>([
        ["kenobi", [100, 0, 0]],
        ["maul", [200, 0, 0]],
        ["deleted", [5, 5, 5]],
      ]),
    );
    expect([...shown.keys()]).toEqual(["kenobi", "maul", "qui-gon", "yoda"]);
    expectVec(shown.get("kenobi"), [100, 0, 0]);
    expectVec(shown.get("maul"), [200, 0, 0]);
    // One link length (95) outward from Kenobi, its only placed connection.
    expectVec(shown.get("qui-gon"), [195, 0, 0]);
    // The first belt, 80 beyond the outermost placed entity (Maul at 200).
    expectVec(shown.get("yoda"), [280, -40, 0]);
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
  // Ten active and eight inactive connections around "hub", as a dense
  // character like Luke has, with "far" unconnected.
  const activeIds = Array.from({ length: 10 }, (_, i) => `active-${i}`);
  const inactiveIds = Array.from({ length: 8 }, (_, i) => `inactive-${i}`);
  const hubHome = new Map<string, Vec3>(
    ["hub", ...activeIds, ...inactiveIds, "far"].map((id, i) => [
      id,
      [i * 10, 0, 0],
    ]),
  );
  const hubNeighbors = new Map<string, FocusNeighbor>([
    ...activeIds.map((id): [string, FocusNeighbor] => [id, "active"]),
    ...inactiveIds.map((id): [string, FocusNeighbor] => [id, "inactive"]),
  ]);
  const hubTargets = (basis: RingBasis) =>
    focusTargets(model, hubHome, "hub", 3.5, basis, hubNeighbors);
  const positionsOf = (targets: Map<string, Vec3>, ids: string[]) =>
    ids.map((id) => targets.get(id)!);

  it("leaves every entity at home when nothing is focused", () => {
    expect(focusTargets(model, home, null, 3.5, IDENTITY_BASIS)).toEqual(home);
  });

  it("puts the focus at the origin with active connections 120 away and inactive ones 185 away", () => {
    const t = focusTargets(model, home, "luke", 3.5, IDENTITY_BASIS);
    expect(t.get("luke")).toEqual([0, 0, 0]);
    expect(radius(t.get("anakin")!)).toBeCloseTo(120, 9); // r1 and r5 active at 3.5
    expect(radius(t.get("leia")!)).toBeCloseTo(120, 9);
    expect(radius(t.get("tatooine")!)).toBeCloseTo(185, 9); // r7 ended at 0
    expect(radius(t.get("rebels")!)).toBeGreaterThan(400); // not connected to Luke
  });

  it("spreads many connections over their shells in all three dimensions", () => {
    const t = hubTargets(IDENTITY_BASIS);
    const active = positionsOf(t, activeIds);
    const inactive = positionsOf(t, inactiveIds);
    for (const p of active) expect(radius(p)).toBeCloseTo(120, 9);
    for (const p of inactive) expect(radius(p)).toBeCloseTo(185, 9);
    // Points spread evenly over a sphere have a covariance of r² / 3 along
    // every axis; a flat ring would have about 0 along one.
    expect(smallestSpread(active)).toBeGreaterThan(120 ** 2 / 6);
    expect(smallestSpread(inactive)).toBeGreaterThan(185 ** 2 / 6);
  });

  it("keeps connections on the same shell well apart", () => {
    const t = hubTargets(IDENTITY_BASIS);
    // Each point's share of a sphere's area, as a square, is 134 across for
    // 10 points at radius 120 and 232 for 8 at radius 185; the closest pair
    // keeps at least three quarters of that.
    expect(closestPair(positionsOf(t, activeIds))).toBeGreaterThan(100);
    expect(closestPair(positionsOf(t, inactiveIds))).toBeGreaterThan(174);
  });

  it("keeps every connection clear of the focus on screen when the camera arrives", () => {
    // The identity basis looks along -z, so x and y are the screen axes. The
    // focus's ring reaches about 36 and a connection's icon about 10.
    const t = hubTargets(IDENTITY_BASIS);
    for (const [x, y] of positionsOf(t, [...activeIds, ...inactiveIds])) {
      expect(Math.hypot(x, y)).toBeGreaterThan(46);
    }
  });

  it("places the same connections in the same places every time", () => {
    expect(hubTargets(IDENTITY_BASIS)).toEqual(hubTargets(IDENTITY_BASIS));
    expect(
      focusTargets(model, hubHome, "hub", 3.5, IDENTITY_BASIS, null),
    ).toEqual(focusTargets(model, hubHome, "hub", 3.5, IDENTITY_BASIS, null));
  });

  it("turns the shells with the basis", () => {
    const sideOn: RingBasis = {
      right: [0, 0, 1],
      up: [0, 1, 0],
      back: [-1, 0, 0],
    };
    const facing = hubTargets(IDENTITY_BASIS);
    const turned = hubTargets(sideOn);
    // right, up, back = [r, u, b] in the identity basis become
    // r·(0,0,1) + u·(0,1,0) + b·(-1,0,0) = [-b, u, r].
    for (const id of [...activeIds, ...inactiveIds]) {
      const [r, u, b] = facing.get(id)!;
      expectVec(turned.get(id), [-b, u, r]);
    }
  });

  describe("as a disc", () => {
    const sideOn: RingBasis = {
      right: [0, 0, 1],
      up: [0, 1, 0],
      back: [-1, 0, 0],
    };
    const discTargets = (discBasis: RingBasis) =>
      focusTargets(
        model,
        hubHome,
        "hub",
        3.5,
        IDENTITY_BASIS,
        hubNeighbors,
        "disc",
        discBasis,
      );

    it("rings active connections at 120 and inactive ones at 185, flat in the disc basis's plane", () => {
      const t = discTargets(sideOn);
      for (const id of activeIds) {
        const [x, y, z] = t.get(id)!;
        expect(x).toBeCloseTo(0, 9);
        expect(Math.hypot(y, z)).toBeCloseTo(120, 9);
      }
      for (const id of inactiveIds) {
        const [x, y, z] = t.get(id)!;
        expect(x).toBeCloseTo(0, 9);
        expect(Math.hypot(y, z)).toBeCloseTo(185, 9);
      }
    });

    it("spaces each ring evenly from 0.3 rad, with the inactive ring half a step round", () => {
      const t = discTargets(IDENTITY_BASIS);
      // 10 active connections are 36° apart; 8 inactive ones are 45° apart,
      // starting 22.5° on.
      expectVec(t.get("active-0"), [114.6403787, 35.4624248, 0]);
      expectVec(t.get("inactive-0"), [142.3621513, 118.1440557, 0]);
    });

    it("keeps connections that are related to each other next to each other on the ring", () => {
      const ids = ["hub", "a", "b", "c", "d"];
      const related = buildGalaxyModel(
        galaxyFixture({
          entities: ids.map((id) => ({ ...entityTemplate, id, slug: id })),
          relationships: [
            ...["a", "b", "c", "d"].map((id) => ({
              ...relationshipTemplate,
              id: `hub-${id}`,
              sourceEntityId: "hub",
              targetEntityId: id,
            })),
            {
              ...relationshipTemplate,
              id: "a-c",
              sourceEntityId: "a",
              targetEntityId: "c",
            },
          ],
        }),
      );
      const relatedHome = new Map<string, Vec3>(
        ids.map((id, i) => [id, [i * 10, 0, 0]]),
      );
      const t = focusTargets(
        related,
        relatedHome,
        "hub",
        3.5,
        IDENTITY_BASIS,
        null,
        "disc",
      );
      // C follows A because they are related, then B and D in their order.
      expectVec(t.get("a"), [114.6403787, 35.4624248, 0]);
      expectVec(t.get("c"), [-35.4624248, 114.6403787, 0]);
      expectVec(t.get("b"), [-114.6403787, -35.4624248, 0]);
      expectVec(t.get("d"), [35.4624248, -114.6403787, 0]);
    });

    it("pushes unconnected entities out by the shell basis, as the sphere does", () => {
      const sphere = hubTargets(IDENTITY_BASIS);
      expect(discTargets(sideOn).get("far")).toEqual(sphere.get("far"));
    });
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

/** The smallest variance of the points along any direction: the covariance's least eigenvalue. */
function smallestSpread(points: Vec3[]): number {
  const n = points.length;
  const mean = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k]!, 0) / n);
  const c = [0, 1, 2].map((i) =>
    [0, 1, 2].map(
      (j) =>
        points.reduce(
          (s, p) => s + (p[i]! - mean[i]!) * (p[j]! - mean[j]!),
          0,
        ) / n,
    ),
  );
  // Closed-form eigenvalues of a symmetric 3x3 matrix (Smith, 1961).
  const q = (c[0]![0]! + c[1]![1]! + c[2]![2]!) / 3;
  const p1 = c[0]![1]! ** 2 + c[0]![2]! ** 2 + c[1]![2]! ** 2;
  const p2 =
    (c[0]![0]! - q) ** 2 + (c[1]![1]! - q) ** 2 + (c[2]![2]! - q) ** 2 + 2 * p1;
  const p = Math.sqrt(p2 / 6);
  if (p === 0) return q;
  const b = c.map((row, i) => row.map((v, j) => (v - (i === j ? q : 0)) / p));
  const det =
    b[0]![0]! * (b[1]![1]! * b[2]![2]! - b[1]![2]! * b[2]![1]!) -
    b[0]![1]! * (b[1]![0]! * b[2]![2]! - b[1]![2]! * b[2]![0]!) +
    b[0]![2]! * (b[1]![0]! * b[2]![1]! - b[1]![1]! * b[2]![0]!);
  const phi = Math.acos(Math.min(1, Math.max(-1, det / 2))) / 3;
  return q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
}

function closestPair(points: Vec3[]): number {
  let closest = Infinity;
  points.forEach((a, i) => {
    for (const b of points.slice(i + 1)) {
      closest = Math.min(closest, Math.sqrt(dist2(a, b)));
    }
  });
  return closest;
}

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
