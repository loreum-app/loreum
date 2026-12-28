import type {
  GalaxyEntity,
  GalaxyPayload,
  GalaxyRelationship,
} from "@loreum/types";
import { describe, expect, it } from "vitest";
import { visibleEntityIds } from "./depth";
import { buildGalaxyModel } from "./model";
import { galaxyFixture } from "./test-fixtures";

const base = galaxyFixture();
const template = base.entities[0]!;
const relTemplate = base.relationships[0]!;

function node(id: string): GalaxyEntity {
  return { ...template, id, slug: id, name: id, tags: [], otherNames: [] };
}
function link(a: string, b: string): GalaxyRelationship {
  return {
    ...relTemplate,
    id: `${a}-${b}`,
    sourceEntityId: a,
    targetEntityId: b,
  };
}

// a-b, b-c, c-d, e isolated, and three extra leaves on b
const payload: GalaxyPayload = {
  ...base,
  entities: ["a", "b", "c", "d", "e", "b1", "b2", "b3"].map(node),
  relationships: [
    link("a", "b"),
    link("b", "c"),
    link("c", "d"),
    link("b", "b1"),
    link("b", "b2"),
    link("b", "b3"),
  ],
  events: [],
};
const chain = buildGalaxyModel(payload);

describe("visibleEntityIds", () => {
  it("shows everything while the world is within the limit", () => {
    expect(
      visibleEntityIds(chain, { focusId: null, depth: 2, limit: 500 }),
    ).toBeNull();
    expect(
      visibleEntityIds(chain, { focusId: "a", depth: 1, limit: 8 }),
    ).toBeNull();
  });

  it("shows the most connected entities up to the limit when nothing is focused", () => {
    expect(
      visibleEntityIds(chain, { focusId: null, depth: 2, limit: 3 }),
    ).toEqual(new Set(["b", "c", "a"]));
  });

  it("shows the focused entity and everything within the chosen steps", () => {
    expect(
      visibleEntityIds(chain, { focusId: "a", depth: 1, limit: 3 }),
    ).toEqual(new Set(["a", "b"]));
    expect(
      visibleEntityIds(chain, { focusId: "a", depth: 2, limit: 3 }),
    ).toEqual(new Set(["a", "b", "c", "b1", "b2", "b3"]));
    expect(
      visibleEntityIds(chain, { focusId: "a", depth: 3, limit: 3 }),
    ).toEqual(new Set(["a", "b", "c", "d", "b1", "b2", "b3"]));
    expect(
      visibleEntityIds(chain, { focusId: "a", depth: "all", limit: 3 }),
    ).toEqual(new Set(["a", "b", "c", "d", "b1", "b2", "b3"]));
  });

  it("shows only the focused entity when it has no relationships", () => {
    expect(
      visibleEntityIds(chain, { focusId: "e", depth: "all", limit: 3 }),
    ).toEqual(new Set(["e"]));
  });

  it("falls back to the most connected entities when the focus is unknown", () => {
    expect(
      visibleEntityIds(chain, { focusId: "gone", depth: 2, limit: 3 }),
    ).toEqual(new Set(["b", "c", "a"]));
  });

  it("draws the entities a search finds before better connected ones", () => {
    expect(
      visibleEntityIds(chain, {
        focusId: null,
        depth: 2,
        limit: 3,
        matchIds: new Set(["e", "b3"]),
      }),
    ).toEqual(new Set(["b3", "e", "b"]));
  });

  it("adds a located entity to what is drawn, with and without a focus", () => {
    expect({
      overview: visibleEntityIds(chain, {
        focusId: null,
        depth: 2,
        limit: 3,
        locatedId: "e",
      }),
      focused: visibleEntityIds(chain, {
        focusId: "a",
        depth: 1,
        limit: 3,
        locatedId: "e",
      }),
      unknown: visibleEntityIds(chain, {
        focusId: "a",
        depth: 1,
        limit: 3,
        locatedId: "gone",
      }),
    }).toEqual({
      overview: new Set(["b", "c", "a", "e"]),
      focused: new Set(["a", "b", "e"]),
      unknown: new Set(["a", "b"]),
    });
  });

  it("orders equally connected entities by name whatever the input order", () => {
    const shuffled = buildGalaxyModel({
      ...payload,
      entities: ["d", "b3", "a", "e", "b2", "c", "b1", "b"].map(node),
    });
    expect(
      visibleEntityIds(shuffled, { focusId: null, depth: 2, limit: 4 }),
    ).toEqual(new Set(["b", "c", "a", "b1"]));
  });
});
