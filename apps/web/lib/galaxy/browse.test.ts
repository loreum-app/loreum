import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTERS,
  allTags,
  browseEntities,
  filterCount,
  filtersActive,
  matchesFilters,
  typeCounts,
} from "./browse";
import { buildGalaxyModel } from "./model";
import { galaxyFixture } from "./test-fixtures";

const model = buildGalaxyModel(galaxyFixture());
const ids = (list: { id: string }[]) => list.map((e) => e.id);

describe("browseEntities", () => {
  it("finds an entity by an other name, ignoring case and accents", () => {
    expect(
      ids(
        browseEntities(model, { ...EMPTY_FILTERS, query: "vader" }, "name", 0),
      ),
    ).toEqual(["anakin"]);
    expect(
      ids(
        browseEntities(model, { ...EMPTY_FILTERS, query: "padme" }, "name", 0),
      ),
    ).toEqual(["padme"]);
    expect(
      ids(
        browseEntities(model, { ...EMPTY_FILTERS, query: "DARTH" }, "name", 0),
      ),
    ).toEqual(["anakin"]);
  });

  it("ignores extra spaces in the query", () => {
    expect(
      ids(
        browseEntities(
          model,
          { ...EMPTY_FILTERS, query: "  darth   vader " },
          "name",
          0,
        ),
      ),
    ).toEqual(["anakin"]);
  });

  it("matches a query typed with decomposed accents", () => {
    expect(
      ids(
        browseEntities(model, { ...EMPTY_FILTERS, query: "Padmé" }, "name", 0),
      ),
    ).toEqual(["padme"]);
  });

  it("narrows to the chosen types and any of the chosen tags", () => {
    const filters = {
      ...EMPTY_FILTERS,
      types: ["CHARACTER" as const],
      tags: ["Rebel", "Sith"],
    };
    expect(ids(browseEntities(model, filters, "name", 0))).toEqual([
      "anakin",
      "leia",
    ]);
  });

  it("keeps only entities with an active relationship when connected now is on", () => {
    const filters = { ...EMPTY_FILTERS, connectedNow: true };
    expect(ids(browseEntities(model, filters, "name", -21))).toEqual([
      "anakin",
      "padme",
    ]);
  });

  it("sorts by connections, then by name", () => {
    expect(ids(browseEntities(model, EMPTY_FILTERS, "connections", 0))).toEqual(
      ["anakin", "luke", "leia", "padme", "rebels", "tatooine"],
    );
  });

  it("sorts by first appearance with entities never on the timeline last", () => {
    expect(ids(browseEntities(model, EMPTY_FILTERS, "first", 0))).toEqual([
      "padme",
      "anakin",
      "leia",
      "luke",
      "rebels",
      "tatooine",
    ]);
  });

  it("sorts by name", () => {
    expect(ids(browseEntities(model, EMPTY_FILTERS, "name", 0))).toEqual([
      "anakin",
      "leia",
      "luke",
      "padme",
      "rebels",
      "tatooine",
    ]);
  });
});

describe("matchesFilters", () => {
  it("tests one entity against the filters", () => {
    const luke = model.byId.get("luke")!;
    expect(
      matchesFilters(model, luke, { ...EMPTY_FILTERS, tags: ["Jedi"] }, 0),
    ).toBe(true);
    expect(
      matchesFilters(model, luke, { ...EMPTY_FILTERS, tags: ["Sith"] }, 0),
    ).toBe(false);
    expect(
      matchesFilters(model, luke, { ...EMPTY_FILTERS, types: ["LOCATION"] }, 0),
    ).toBe(false);
  });
});

describe("filterCount and filtersActive", () => {
  it("counts each active filter, one per tag", () => {
    expect(
      filterCount({
        query: "a",
        types: ["CHARACTER"],
        tags: ["Jedi", "Sith"],
        connectedNow: true,
      }),
    ).toBe(5);
    expect(filterCount(EMPTY_FILTERS)).toBe(0);
  });

  it("treats a blank query as no filter", () => {
    expect(filterCount({ ...EMPTY_FILTERS, query: "   " })).toBe(0);
    expect(filtersActive({ ...EMPTY_FILTERS, query: "   " })).toBe(false);
    expect(filtersActive({ ...EMPTY_FILTERS, connectedNow: true })).toBe(true);
  });
});

describe("typeCounts and allTags", () => {
  it("counts entities per type", () => {
    expect(typeCounts(model)).toEqual({
      CHARACTER: 4,
      LOCATION: 1,
      ORGANIZATION: 1,
      ITEM: 0,
    });
  });

  it("lists every tag once, sorted", () => {
    expect(allTags(model)).toEqual(["Jedi", "Rebel", "Sith"]);
  });
});
