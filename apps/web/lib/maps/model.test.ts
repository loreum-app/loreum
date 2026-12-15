import { describe, expect, it } from "vitest";
import {
  buildMapModel,
  eventsNear,
  groupsAt,
  pathLegs,
  placeOf,
  scenesNear,
  storyAt,
} from "./model";
import { mapFixture } from "./test-fixtures";

const model = buildMapModel(mapFixture());

const groupNames = (at: number, includeDead = false) =>
  groupsAt(model, at, includeDead).map((group) => [
    group.pin.name,
    group.travelers.map((t) =>
      t.dead ? `${t.traveler.name} (dead)` : t.traveler.name,
    ),
  ]);

describe("groupsAt", () => {
  it("places travelers at the pinned place of their latest visit", () => {
    expect(groupNames(-10)).toEqual([["Tatooine", ["Luke", "Obi-Wan"]]]);
  });

  it("leaves out the dead, and a traveler who moved to a place off the map", () => {
    expect(groupNames(5)).toEqual([["Yavin 4", ["Han"]]]);
  });

  it("keeps a dead traveler at the place of death when asked to show the dead", () => {
    expect(groupNames(5, true)).toEqual([
      ["Death Star", ["Obi-Wan (dead)"]],
      ["Yavin 4", ["Han"]],
    ]);
  });
});

describe("placeOf", () => {
  it("names a place off the map", () => {
    expect(placeOf(model, "luke", 3)).toEqual({
      place: { id: "dagobah", name: "Dagobah", slug: "dagobah" },
      onMap: false,
      dead: false,
    });
  });

  it("is null before a traveler's first visit", () => {
    expect(placeOf(model, "han", -1)).toBeNull();
  });
});

describe("pathLegs", () => {
  it("draws the legs between pinned places up to the time", () => {
    expect(
      pathLegs(model, "luke", 2).map((leg) => [leg.from.name, leg.to.name]),
    ).toEqual([["Tatooine", "Yavin 4"]]);
  });

  it("stops at a place off the map", () => {
    expect(
      pathLegs(model, "luke", 10).map((leg) => [leg.from.name, leg.to.name]),
    ).toEqual([["Tatooine", "Yavin 4"]]);
  });
});

describe("events and scenes near a time", () => {
  it("lists events at pinned places within the tolerance", () => {
    expect(eventsNear(model, 0.5, 1).map((e) => e.name)).toEqual([
      "Battle of Yavin",
      "Duel on the Death Star",
    ]);
  });

  it("leaves out events at places off the map", () => {
    expect(eventsNear(model, 3, 0.5)).toEqual([]);
  });

  it("lists scenes at pinned places within the tolerance", () => {
    expect(scenesNear(model, 0, 0).map((s) => s.title)).toEqual([
      "The throne room",
    ]);
  });

  it("lists everything set at a place in timeline order", () => {
    expect(
      storyAt(model, "yavin").map((item) =>
        item.kind === "event" ? item.event.name : item.scene.title,
      ),
    ).toEqual(["Battle of Yavin", "The throne room"]);
  });
});
