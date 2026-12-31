import { describe, it, expect } from "vitest";
import type { Entity } from "@loreum/types";
import { referenceCandidates, toEntityOption } from "./use-entity-options";

function entity(
  overrides: Partial<Entity> & Pick<Entity, "id" | "name" | "type">,
): Entity {
  return {
    secret: false,
    projectId: "p1",
    slug: overrides.name.toLowerCase().replace(/\s+/g, "-"),
    summary: null,
    description: null,
    backstory: null,
    secrets: null,
    notes: null,
    kind: null,
    imageUrl: null,
    imageCrop: null,
    icon: null,
    createdAt: "2026-11-30T00:00:00.000Z",
    updatedAt: "2026-11-30T00:00:00.000Z",
    ...overrides,
  };
}

// The Weapons type was renamed Armaments: its slug changed, its id did not.
const lance = toEntityOption(
  "ashen-reach",
  entity({
    id: "e1",
    name: "Ion Lance",
    type: "ITEM",
    item: {
      itemType: { id: "t-weapons", name: "Armaments", slug: "armaments" },
      fields: {},
    },
  }),
);
const tern = toEntityOption(
  "ashen-reach",
  entity({
    id: "e2",
    name: "Tern",
    type: "ITEM",
    item: {
      itemType: { id: "t-ships", name: "Starships", slug: "starships" },
      fields: {},
    },
  }),
);
const ilsa = toEntityOption(
  "ashen-reach",
  entity({ id: "e3", name: "Ilsa Vane", type: "CHARACTER" }),
);
const relay = {
  id: "q1",
  name: "The Quiet Relay",
  kind: "Quest",
  entityTypeId: "QUEST",
  href: "/projects/ashen-reach/quests/the-quiet-relay",
};
const all = [lance, tern, ilsa];

describe("toEntityOption", () => {
  it("links a typed item under its type's current slug and matches it by type id", () => {
    expect(lance).toEqual({
      id: "e1",
      name: "Ion Lance",
      kind: "Armaments",
      entityTypeId: "t-weapons",
      href: "/projects/ashen-reach/entities/armaments/ion-lance",
    });
  });
});

describe("referenceCandidates", () => {
  it("keeps offering only the target type's entities after that type is renamed", () => {
    expect(
      referenceCandidates({ entityTypeId: "t-weapons" }, all, true),
    ).toEqual([lance]);
  });

  it("offers only entities of a built-in target type", () => {
    expect(
      referenceCandidates({ entityTypeId: "CHARACTER" }, all, true),
    ).toEqual([ilsa]);
  });

  it("offers quests only to a field that refers to quests", () => {
    const records = [...all, relay];
    expect(
      referenceCandidates({ entityTypeId: "QUEST" }, records, true),
    ).toEqual([relay]);
    expect(referenceCandidates({}, records, false)).toEqual(all);
  });

  it("offers every entity when the field has no target or its type was deleted", () => {
    expect(referenceCandidates({}, all, false)).toEqual(all);
    expect(referenceCandidates({ entityTypeId: "t-gone" }, all, false)).toEqual(
      all,
    );
  });
});
