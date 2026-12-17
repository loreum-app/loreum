import { describe, expect, it } from "vitest";
import { safeReturnTo } from "./return-to";

describe("safeReturnTo", () => {
  it("keeps a path on this site with its query", () => {
    expect(safeReturnTo("/projects/new?template=5e-campaign")).toBe(
      "/projects/new?template=5e-campaign",
    );
  });

  it("refuses paths that browsers would open on another site", () => {
    const offSite = [
      "/\t/evil.example",
      "/\n/evil.example",
      "/\r/evil.example",
      "/\\evil.example",
      "//evil.example",
      "https://evil.example",
      "/ /evil.example",
    ];
    expect(offSite.map((value) => safeReturnTo(value))).toEqual(
      offSite.map(() => null),
    );
  });

  it("refuses paths whose dot segments or backslashes resolve to //another-site", () => {
    const offSite = [
      "/..//evil.example",
      "/.//evil.example",
      "/..\\/evil.example",
      "/%2e%2e//evil.example",
      "/a/..//evil.example",
    ];
    expect(offSite.map((value) => safeReturnTo(value))).toEqual(
      offSite.map(() => null),
    );
  });

  it("keeps a path with an empty segment after the first", () => {
    expect(safeReturnTo("/projects//echo")).toBe("/projects//echo");
  });

  it("keeps an encoded tab as part of a path on this site", () => {
    expect(safeReturnTo("/%09/evil.example")).toBe("/%09/evil.example");
  });

  it("returns the path a browser would open, with dot segments resolved", () => {
    expect(safeReturnTo("/projects/../account#plan")).toBe("/account#plan");
  });

  it("refuses values that are not paths", () => {
    expect(
      [null, undefined, "", "projects", "/".repeat(2049)].map(safeReturnTo),
    ).toEqual([null, null, null, null, null]);
  });
});
