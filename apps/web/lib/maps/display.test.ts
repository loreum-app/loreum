import { describe, expect, it } from "vitest";
import { parseDisplay } from "./display";

describe("parseDisplay", () => {
  it("shows everything when nothing is stored", () => {
    expect(parseDisplay(null)).toEqual({
      routes: true,
      journeys: true,
      placeNames: true,
      peopleNames: true,
    });
  });

  it("keeps stored choices and defaults the ones that are missing or not booleans", () => {
    expect(
      parseDisplay(JSON.stringify({ routes: false, journeys: "no" })),
    ).toEqual({
      routes: false,
      journeys: true,
      placeNames: true,
      peopleNames: true,
    });
  });

  it("shows everything when the stored text isn't JSON", () => {
    expect(parseDisplay("{routes")).toEqual({
      routes: true,
      journeys: true,
      placeNames: true,
      peopleNames: true,
    });
  });
});
