import { holdsAt } from "@loreum/references";
import { describe, expect, it } from "vitest";
import {
  activeDegree,
  buildGalaxyModel,
  connectionState,
  existsAt,
  hasEndedAt,
  hasStartedAt,
  isActiveAt,
  lineLook,
  otherEnd,
  pairKey,
} from "./model";
import { galaxyFixture } from "./test-fixtures";

const fx = galaxyFixture();
const model = buildGalaxyModel(fx);
const rel = (id: string) => model.relationshipById.get(id)!;
const entity = (id: string) => model.byId.get(id)!;

describe("buildGalaxyModel", () => {
  it("reads each entity's relationships from its own side, outgoing first", () => {
    const rows = (id: string) =>
      model.rowsOf.get(id)!.map((r) => [r.id, r.label, r.oneWay, r.other.id]);
    expect(rows("luke")).toEqual([
      ["r3", "Twin of", false, "leia"],
      ["r5", "Confronted", false, "anakin"],
      ["r7", "Raised on", false, "tatooine"],
      ["r1", "Son of", false, "anakin"],
    ]);
    expect(rows("tatooine")).toEqual([["r7", null, true, "luke"]]);
  });

  it("carries the entity's own age on each row", () => {
    expect(model.rowsOf.get("anakin")![0]!.age).toEqual({
      kind: "character",
      years: 22,
      ended: false,
      endDate: null,
    });
    expect(model.rowsOf.get("luke")!.find((r) => r.id === "r1")!.age).toEqual({
      kind: "character",
      years: 0,
      ended: false,
      endDate: null,
    });
  });

  it("lists a self-relationship for its entity but never draws it", () => {
    const withSelf = buildGalaxyModel(
      galaxyFixture({
        relationships: [
          ...fx.relationships,
          {
            ...fx.relationships[0]!,
            id: "self",
            targetEntityId: "anakin",
            label: "Haunted by",
            targetLabel: null,
          },
        ],
      }),
    );
    expect(withSelf.relationshipsOf.get("anakin")!.map((r) => r.id)).toEqual([
      "r1",
      "r2",
      "r5",
      "r6",
      "self",
    ]);
    expect(
      withSelf.rowsOf.get("anakin")!.filter((r) => r.id === "self"),
    ).toEqual([
      {
        id: "self",
        side: "source",
        kind: "general",
        label: "Haunted by",
        oneWay: false,
        other: withSelf.byId.get("anakin"),
        entityName: "Anakin Skywalker",
        description: null,
        start: fx.relationships[0]!.start,
        end: null,
        period: { start: -19, end: null },
        age: fx.relationships[0]!.sourceAge,
      },
    ]);
    expect(withSelf.drawn.map((r) => r.id)).toEqual([
      "r1",
      "r2",
      "r3",
      "r4",
      "r5",
      "r6",
      "r7",
    ]);
    expect(withSelf.degree.get("anakin")).toBe(5);
  });

  it("groups the two relationships between Luke and Anakin into one pair", () => {
    expect(
      model.pairs.get(pairKey("luke", "anakin"))!.map((r) => r.id),
    ).toEqual(["r1", "r5"]);
  });

  it("builds the same pair key from either end", () => {
    expect(pairKey("a", "b")).toBe(pairKey("b", "a"));
    expect(pairKey("a", "b")).not.toBe(pairKey("a", "c"));
  });

  it("counts every relationship of an entity as its degree", () => {
    expect(
      ["anakin", "luke", "leia", "padme", "rebels", "tatooine"].map((id) => [
        id,
        model.degree.get(id),
      ]),
    ).toEqual([
      ["anakin", 4],
      ["luke", 4],
      ["leia", 3],
      ["padme", 1],
      ["rebels", 1],
      ["tatooine", 1],
    ]);
  });

  it("lists the events each entity took part in, in timeline order", () => {
    expect(model.eventsOf.get("luke")!.map((e) => e.id)).toEqual([
      "birth",
      "yavin",
      "endor",
    ]);
    expect(model.eventsOf.get("padme")!.map((e) => e.id)).toEqual(["birth"]);
    expect(model.eventsOf.get("tatooine") ?? []).toEqual([]);
  });

  it("counts first appearance from birth or the first event, whichever is earlier", () => {
    expect(model.firstAppearance.get("padme")).toBe(-46);
    expect(model.firstAppearance.get("tatooine")).toBeNull();
  });

  it("counts an event before the birth as the first appearance", () => {
    const early = buildGalaxyModel(
      galaxyFixture({
        events: [
          {
            id: "omen",
            name: "An omen",
            start: -60,
            end: -60,
            significance: "minor",
            eraId: null,
            entityIds: ["padme"],
          },
        ],
      }),
    );
    expect(early.firstAppearance.get("padme")).toBe(-60);
  });

  it("keeps the payload's range", () => {
    expect(model.range).toEqual({ start: -46, end: 4 });
  });
});

describe("buildGalaxyModel's slider range", () => {
  // The fixture's timeline runs from -46 to 4.
  it("fits a view range to the timeline", () => {
    const model = buildGalaxyModel(galaxyFixture(), { start: -100, end: -10 });
    expect([model.range, model.fullRange]).toEqual([
      { start: -46, end: -10 },
      { start: -46, end: 4 },
    ]);
  });

  it("shows the whole timeline for a view range outside it", () => {
    const model = buildGalaxyModel(galaxyFixture(), { start: 10, end: 20 });
    expect(model.range).toEqual({ start: -46, end: 4 });
  });
});

describe("buildGalaxyModel with an unknown entity", () => {
  const build = (sourceEntityId: string, targetEntityId: string) =>
    buildGalaxyModel(
      galaxyFixture({
        relationships: [
          {
            ...fx.relationships[0]!,
            id: "bad",
            sourceEntityId,
            targetEntityId,
          },
        ],
      }),
    );

  it("fails at build time when one end is unknown", () => {
    expect(() => build("anakin", "ghost")).toThrow(
      "Galaxy payload relationship bad references unknown entity ghost",
    );
  });

  it("fails at build time when both ends are unknown", () => {
    expect(() => build("ghost", "spirit")).toThrow(
      "Galaxy payload relationship bad references unknown entity ghost",
    );
  });
});

describe("otherEnd", () => {
  it("names the entity at the other end of a relationship", () => {
    expect(otherEnd(rel("r1"), "anakin")).toBe("luke");
    expect(otherEnd(rel("r1"), "luke")).toBe("anakin");
  });
});

describe("entity existence", () => {
  it("lets an entity with no life on the timeline exist throughout", () => {
    expect([-100, 0, 100].map((y) => existsAt(entity("tatooine"), y))).toEqual([
      true,
      true,
      true,
    ]);
  });

  it("has an entity exist from its start to its end, both inclusive", () => {
    expect([-42, -41, 4, 5].map((y) => existsAt(entity("anakin"), y))).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it("marks an entity as ended only after its end", () => {
    expect([3, 4, 5].map((y) => hasEndedAt(model, "anakin", y))).toEqual([
      false,
      false,
      true,
    ]);
    expect(hasEndedAt(model, "luke", 1000)).toBe(false);
  });

  it("marks an entity as started from its start, inclusive, and always when it has no start", () => {
    expect([-42, -41, 30].map((y) => hasStartedAt(model, "anakin", y))).toEqual(
      [false, true, true],
    );
    expect(hasStartedAt(model, "tatooine", -1000)).toBe(true);
  });
});

describe("relationship time rules", () => {
  it("counts a membership as active from its start through its end, both inclusive", () => {
    expect(
      [-20, -2, 0, 4, 5].map((y) => isActiveAt(model, rel("r4"), y)),
    ).toEqual([false, true, true, true, false]);
  });

  it("marks a connection as later before it starts and ended after it ends", () => {
    expect(connectionState(model, rel("r5"), 0)).toBe("later");
    expect(connectionState(model, rel("r5"), 3.5)).toBe("active");
    expect(connectionState(model, rel("r6"), 0)).toBe("ended");
  });

  it("treats a relationship as inactive before either entity exists", () => {
    expect(holdsAt(rel("r7").period, -20)).toBe(true);
    expect(isActiveAt(model, rel("r7"), -20)).toBe(false);
    expect(connectionState(model, rel("r7"), -20)).toBe("later");
  });

  it("keeps a relationship active after an entity's death while its period holds", () => {
    // r5 runs 3 to 4 and Anakin dies at 4, so it holds through the death
    expect(isActiveAt(model, rel("r5"), 4)).toBe(true);
  });

  it("keeps an open-ended relationship active far in the future", () => {
    expect(connectionState(model, rel("r1"), 1000)).toBe("active");
  });

  it("draws a line dashed while only memberships hold, solid while anything else does, and not at all otherwise", () => {
    // Leia leads the Rebel Alliance from -2 to 4, and is its founder from 0 to 2.
    const membership = rel("r4");
    const founding = {
      ...membership,
      id: "founding",
      kind: "general" as const,
      period: { start: 0, end: 2 },
    };
    const looks = (pair: (typeof membership)[]) =>
      [-3, -1, 1, 3, 5].map((year) => lineLook(model, pair, year));
    const both = [null, "dashed", "solid", "dashed", null];
    expect(looks([membership, founding])).toEqual(both);
    expect(looks([founding, membership])).toEqual(both);
  });

  it("counts only the relationships active at the slider year", () => {
    expect([0, 3.5].map((y) => activeDegree(model, "anakin", y))).toEqual([
      2, 3,
    ]);
  });
});
