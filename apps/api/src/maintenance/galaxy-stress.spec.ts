import { describe, it, expect } from "vitest";
import type { EntityType } from "@loreum/types";
import {
  assertGalaxyStressDatabase,
  planStressWorld,
  type StressRelationship,
} from "./galaxy-stress";

const anchors: { id: string; type: EntityType }[] = [
  { id: "luke", type: "CHARACTER" },
  { id: "leia", type: "CHARACTER" },
  { id: "vader", type: "CHARACTER" },
  { id: "rebels", type: "ORGANIZATION" },
  { id: "empire", type: "ORGANIZATION" },
  { id: "tatooine", type: "LOCATION" },
];

const input = {
  seed: 7,
  counts: { characters: 120, locations: 50, organizations: 30 },
  range: { start: -19, end: 4 },
  anchors,
};

describe("assertGalaxyStressDatabase", () => {
  it("refuses any database not named for the galaxy test", () => {
    for (const name of ["lorekeeper", "lorekeeper_test", "loreum_prod"]) {
      expect(() =>
        assertGalaxyStressDatabase(`postgresql://u:p@localhost:5432/${name}`),
      ).toThrow(/_galaxy/);
    }
    expect(() =>
      assertGalaxyStressDatabase(
        "postgresql://u:p@localhost:5432/lorekeeper_galaxy",
      ),
    ).not.toThrow();
  });

  it("names the reason when the database name can't be read as written", () => {
    expect(() =>
      assertGalaxyStressDatabase(
        "postgresql://u:p@localhost:5432/lorekeeper%5Fgalaxy",
      ),
    ).toThrow(
      'Refusing to build the stress world in the database of a URL whose database name is percent-encoded: the database name must end in "_galaxy".',
    );
  });

  it("refuses a missing database URL", () => {
    expect(() => assertGalaxyStressDatabase(undefined)).toThrow(/_galaxy/);
  });

  it("refuses URLs that pg resolves to another database", () => {
    for (const url of [
      // pg drops the fragment and connects to "lorekeeper".
      "postgresql://u:p@localhost:5432/lorekeeper#_galaxy",
      // With no database path, pg connects to the user's database.
      "postgresql://lorekeeper:p@db_galaxy",
      "postgresql://u:p@localhost:5432/",
      // pg ignores a database in the query.
      "postgresql://u:p@localhost:5432/lorekeeper?database=lorekeeper_galaxy",
    ]) {
      expect(() => assertGalaxyStressDatabase(url), url).toThrow(/_galaxy/);
    }
  });

  it("accepts the galaxy database with query parameters or a fragment", () => {
    for (const url of [
      "postgresql://u:p@localhost:5432/lorekeeper_galaxy?schema=public",
      "postgresql://u:p@localhost:5432/lorekeeper_galaxy#note",
    ]) {
      expect(() => assertGalaxyStressDatabase(url), url).not.toThrow();
    }
  });
});

describe("planStressWorld", () => {
  it("plans the same world for the same seed", () => {
    expect(planStressWorld(input)).toEqual(planStressWorld(input));
  });

  it("plans a different world for a different seed", () => {
    const other = planStressWorld({ ...input, seed: 8 });
    expect(other.relationships).not.toEqual(
      planStressWorld(input).relationships,
    );
  });

  it("plans exactly the requested numbers of entities", () => {
    const { entities } = planStressWorld(input);
    const countOf = (type: EntityType) =>
      entities.filter((e) => e.type === type).length;
    expect({
      characters: countOf("CHARACTER"),
      locations: countOf("LOCATION"),
      organizations: countOf("ORGANIZATION"),
      items: countOf("ITEM"),
    }).toEqual({ characters: 120, locations: 50, organizations: 30, items: 0 });
    expect(new Set(entities.map((e) => e.key)).size).toBe(200);
    expect(new Set(entities.map((e) => e.name)).size).toBe(200);
  });

  it("never relates an entity to itself", () => {
    const { relationships } = planStressWorld(input);
    expect(relationships.filter((r) => r.source === r.target)).toEqual([]);
  });

  it("runs every membership from a character to an organization without overlapping periods", () => {
    const { entities, relationships } = planStressWorld(input);
    const typeOf = new Map<string, EntityType>([
      ...anchors.map((a) => [a.id, a.type] as const),
      ...entities.map((e) => [e.key, e.type] as const),
    ]);
    const memberships = relationships.filter((r) => r.kind === "membership");
    expect(memberships.length).toBeGreaterThan(0);
    expect(
      memberships.filter(
        (r) =>
          typeOf.get(r.source) !== "CHARACTER" ||
          typeOf.get(r.target) !== "ORGANIZATION",
      ),
    ).toEqual([]);

    const byPair = new Map<string, StressRelationship[]>();
    for (const r of memberships) {
      const pair = `${r.source}>${r.target}`;
      byPair.set(pair, [...(byPair.get(pair) ?? []), r]);
    }
    const overlapping = [...byPair.values()].filter((periods) =>
      periods.some((a, i) =>
        periods.some(
          (b, j) =>
            i < j &&
            (a.start ?? -Infinity) <= (b.end ?? Infinity) &&
            (b.start ?? -Infinity) <= (a.end ?? Infinity),
        ),
      ),
    );
    expect(overlapping).toEqual([]);
  });

  it("keeps every period inside both entities' lifetimes and the range", () => {
    const { entities, relationships } = planStressWorld(input);
    const lifeOf = new Map(entities.map((e) => [e.key, e]));
    const outside = relationships.filter((r) => {
      const ends = [lifeOf.get(r.source), lifeOf.get(r.target)];
      const earliest = Math.max(
        input.range.start,
        ...ends.map((e) => e?.born ?? -Infinity),
      );
      const latest = Math.min(
        input.range.end,
        ...ends.map((e) => e?.ended ?? Infinity),
      );
      const inside = (at: number | null) =>
        at === null || (earliest <= at && at <= latest);
      const ordered = r.start === null || r.end === null || r.start <= r.end;
      return !inside(r.start) || !inside(r.end) || !ordered;
    });
    expect(outside).toEqual([]);
    expect(
      relationships.filter((r) => r.start !== null || r.end !== null).length,
    ).toBeGreaterThan(0);
  });

  it("keeps every life inside the range with its end after its start", () => {
    const { entities } = planStressWorld(input);
    const invalid = entities.filter(
      (e) =>
        (e.born !== null && (e.born < -19 || e.born > 4)) ||
        (e.ended !== null &&
          (e.born === null || e.ended <= e.born || e.ended > 4)),
    );
    expect(invalid).toEqual([]);
  });

  it("connects about a third of new entities to the real anchors", () => {
    const { entities, relationships } = planStressWorld(input);
    const anchorIds = new Set(anchors.map((a) => a.id));
    const connected = new Set<string>();
    for (const r of relationships) {
      if (anchorIds.has(r.source)) connected.add(r.target);
      if (anchorIds.has(r.target)) connected.add(r.source);
    }
    const share =
      entities.filter((e) => connected.has(e.key)).length / entities.length;
    expect(share).toBeGreaterThanOrEqual(0.25);
    expect(share).toBeLessThanOrEqual(0.4);
  });

  it("gives a few entities many more relationships than most", () => {
    const { entities, relationships } = planStressWorld(input);
    const degree = new Map<string, number>();
    for (const r of relationships) {
      degree.set(r.source, (degree.get(r.source) ?? 0) + 1);
      degree.set(r.target, (degree.get(r.target) ?? 0) + 1);
    }
    const degrees = entities
      .map((e) => degree.get(e.key) ?? 0)
      .sort((a, b) => b - a);
    const median = degrees[Math.floor(degrees.length / 2)] ?? 0;
    expect(median).toBeGreaterThan(0);
    expect(degrees[0]).toBeGreaterThanOrEqual(5 * median);
  });
});
