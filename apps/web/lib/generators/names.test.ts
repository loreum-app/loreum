import { expect, it } from "vitest";
import { isSafeName } from "./names";

it.each(["Dickon Vale", "Assarel", "Pissen", "Marn Rapeta"])(
  "refuses %s, which holds an offensive word",
  (name) => {
    expect(isSafeName(name)).toBe(false);
  },
);

it("allows a name with nothing offensive in it", () => {
  expect(isSafeName("Maeth Fioliel")).toBe(true);
});
