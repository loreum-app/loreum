import { expect, it } from "vitest";
import { singularTypeName } from "./type-noun";

it.each([
  ["Starships", "starship"],
  ["Technologies", "technology"],
  ["Species", "species"],
  ["Witches", "witch"],
  ["Magic systems", "magic system"],
  ["Spells and abilities", "spell or ability"],
  ["Vehicles & Ships", "vehicle or ship"],
  ["Glass", "glass"],
])("names one of %s as %s", (name, singular) => {
  expect(singularTypeName(name)).toBe(singular);
});
