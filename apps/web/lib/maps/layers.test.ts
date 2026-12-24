import { describe, expect, it } from "vitest";
import type { MapLayer } from "@loreum/types";
import { hiddenLayerIds, parseLayerChoices, withoutLayers } from "./layers";
import { buildMapModel, journeysUnderWay, onTheWayAt, pathLegs } from "./model";
import { journeyFixture, mapFixture } from "./test-fixtures";

const layer = (id: string, shownAtFirst = true): MapLayer => ({
  id,
  name: id,
  shownAtFirst,
});

describe("the layers a reader hides", () => {
  it("start from the author's setting and follow the reader's own choices", () => {
    const layers = [
      layer("a"),
      layer("b", false),
      layer("c"),
      layer("d", false),
    ];
    expect(hiddenLayerIds(layers, { c: false, d: true })).toEqual(
      new Set(["b", "c"]),
    );
  });

  it("ignore stored text that isn't a set of choices", () => {
    expect(parseLayerChoices(null)).toEqual({});
    expect(parseLayerChoices("not json")).toEqual({});
    expect(parseLayerChoices('{"a":false,"b":"no"}')).toEqual({ a: false });
  });
});

describe("a map without its hidden layers", () => {
  it("leaves out pins, and roads that lose an end with them", () => {
    const view = mapFixture();
    view.pins.find((pin) => pin.entityId === "tatooine")!.layerId = "l";

    const { view: shown } = withoutLayers(view, new Set(["l"]));

    expect(shown.pins.map((pin) => pin.name)).toEqual([
      "Death Star",
      "Yavin 4",
    ]);
    expect(shown.routes).toEqual([]);
  });

  it("draws no part of a journey whose route is hidden, and keeps who is where", () => {
    const view = journeyFixture();
    view.routes.find((route) => route.eventId === "e-run")!.layerId = "l";
    const { view: shown, hiddenJourneys } = withoutLayers(view, new Set(["l"]));
    const model = buildMapModel(shown, hiddenJourneys);

    expect(onTheWayAt(model, 2, false)).toEqual([]);
    expect(journeysUnderWay(model, 2)).toEqual([]);
    expect(pathLegs(model, "han", 3)).toEqual([]);
    expect(shown.visits).toEqual(view.visits);
  });
});
