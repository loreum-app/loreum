import { describe, expect, it } from "vitest";
import { buildGalaxyModel } from "./model";
import { galaxyFixture } from "./test-fixtures";
import { readGalaxyUrl, writeGalaxyUrl } from "./url-state";

// The fixture's range is -46 to 4.
const model = buildGalaxyModel(galaxyFixture());

describe("readGalaxyUrl", () => {
  it("reads focus by slug and a year inside the range", () => {
    expect(
      readGalaxyUrl(new URLSearchParams("focus=luke&year=-19"), model),
    ).toEqual({
      focusId: "luke",
      year: -19,
      view: "map",
      arrangement: "sphere",
    });
  });

  it("maps a focus slug to the entity id", () => {
    const sluggish = buildGalaxyModel(
      galaxyFixture({
        entities: galaxyFixture().entities.map((e) => ({
          ...e,
          slug: `${e.id}-slug`,
        })),
      }),
    );
    expect(
      readGalaxyUrl(new URLSearchParams("focus=leia-slug"), sluggish),
    ).toEqual({
      focusId: "leia",
      year: null,
      view: "map",
      arrangement: "sphere",
    });
  });

  it("ignores an unknown focus and a year that is not a number, and clamps one outside the range", () => {
    expect(
      readGalaxyUrl(new URLSearchParams("focus=han-solo&year=abc"), model),
    ).toEqual({
      focusId: null,
      year: null,
      view: "map",
      arrangement: "sphere",
    });
    expect(readGalaxyUrl(new URLSearchParams("year=900"), model).year).toBe(4);
  });

  it("ignores an empty or infinite year", () => {
    expect([
      readGalaxyUrl(new URLSearchParams("year="), model).year,
      readGalaxyUrl(new URLSearchParams("year=Infinity"), model).year,
    ]).toEqual([null, null]);
  });

  it("reads only plain decimal years, ignoring hex, binary, and exponent forms", () => {
    expect(
      ["0x10", "0b11", "1e1"].map(
        (year) => readGalaxyUrl(new URLSearchParams({ year }), model).year,
      ),
    ).toEqual([null, null, null]);
    expect(readGalaxyUrl(new URLSearchParams("year=-2.5"), model).year).toBe(
      -2.5,
    );
  });

  it("ignores the year in a world with no timeline", () => {
    const empty = buildGalaxyModel(
      galaxyFixture({ range: null, events: [], eras: [] }),
    );
    expect(readGalaxyUrl(new URLSearchParams("year=3"), empty).year).toBe(null);
  });

  it("reads the disc arrangement and treats anything else as the sphere", () => {
    expect([
      readGalaxyUrl(new URLSearchParams("arr=disc"), model).arrangement,
      readGalaxyUrl(new URLSearchParams("arr=ring"), model).arrangement,
    ]).toEqual(["disc", "sphere"]);
  });

  it("reads the list view and treats anything else as the map", () => {
    expect([
      readGalaxyUrl(new URLSearchParams("view=list"), model).view,
      readGalaxyUrl(new URLSearchParams("view=grid"), model).view,
    ]).toEqual(["list", "map"]);
  });
});

describe("writeGalaxyUrl", () => {
  it("writes focus and a rounded year and keeps other parameters", () => {
    expect(
      writeGalaxyUrl(
        new URLSearchParams("tab=x"),
        { focusSlug: "luke", year: -19.04, view: "map", arrangement: "sphere" },
        { small: 1, large: 5 },
      ),
    ).toBe("tab=x&focus=luke&year=-19");
    expect(
      writeGalaxyUrl(
        new URLSearchParams(),
        { focusSlug: null, year: 0, view: "list", arrangement: "sphere" },
        { small: 1, large: 5 },
      ),
    ).toBe("year=0&view=list");
  });

  it("rounds the year to the small step's decimals", () => {
    expect([
      writeGalaxyUrl(
        new URLSearchParams(),
        { focusSlug: null, year: 12.3456, view: "map", arrangement: "sphere" },
        { small: 0.05, large: 0.25 },
      ),
      writeGalaxyUrl(
        new URLSearchParams(),
        { focusSlug: null, year: -0.4, view: "map", arrangement: "sphere" },
        { small: 1, large: 5 },
      ),
    ]).toEqual(["year=12.35", "year=0"]);
  });

  it("writes the disc arrangement and leaves the sphere out", () => {
    expect([
      writeGalaxyUrl(
        new URLSearchParams("arr=disc"),
        { focusSlug: "luke", year: 3, view: "map", arrangement: "disc" },
        { small: 1, large: 5 },
      ),
      writeGalaxyUrl(
        new URLSearchParams("arr=disc"),
        { focusSlug: "luke", year: 3, view: "map", arrangement: "sphere" },
        { small: 1, large: 5 },
      ),
    ]).toEqual(["arr=disc&focus=luke&year=3", "focus=luke&year=3"]);
  });

  it("removes a focus and list view the state no longer has, without changing the caller's parameters", () => {
    const params = new URLSearchParams("focus=luke&year=3&view=list&tab=x");
    expect(
      writeGalaxyUrl(
        params,
        { focusSlug: null, year: -2, view: "map", arrangement: "sphere" },
        { small: 1, large: 5 },
      ),
    ).toBe("year=-2&tab=x");
    expect(params.toString()).toBe("focus=luke&year=3&view=list&tab=x");
  });
});
