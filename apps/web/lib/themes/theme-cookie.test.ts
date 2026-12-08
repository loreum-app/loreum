import { describe, expect, it } from "vitest";
import { projectThemeFromCookie } from "./theme-cookie";

describe("projectThemeFromCookie", () => {
  it("reads only the four themes from the cookie", () => {
    expect(
      [undefined, "", "neon", "console"].map(projectThemeFromCookie),
    ).toEqual([null, null, null, "console"]);
  });
});
