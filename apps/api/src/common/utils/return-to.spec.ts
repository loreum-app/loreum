import { describe, it, expect } from "vitest";
import { normalizeReturnTo, postLoginRedirect } from "./return-to";

const WEB = "https://loreum.app";

describe("normalizeReturnTo", () => {
  it("keeps a path on the web app with its query", () => {
    expect(normalizeReturnTo("/projects/new?template=5e-campaign", WEB)).toBe(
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
      "/\u0000/evil.example",
    ];
    expect(offSite.map((value) => normalizeReturnTo(value, WEB))).toEqual(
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
    expect(offSite.map((value) => normalizeReturnTo(value, WEB))).toEqual(
      offSite.map(() => null),
    );
  });

  it("keeps a path with an empty segment after the first", () => {
    expect(normalizeReturnTo("/projects//echo", WEB)).toBe("/projects//echo");
  });

  it("keeps an encoded tab as part of a path on the web app", () => {
    expect(normalizeReturnTo("/%09/evil.example", WEB)).toBe(
      "/%09/evil.example",
    );
  });

  it("returns the path a browser would open, with dot segments resolved", () => {
    expect(normalizeReturnTo("/projects/../account#plan", WEB)).toBe(
      "/account#plan",
    );
  });

  it("refuses values that are not paths", () => {
    expect(
      [undefined, 42, "", "projects", "/".repeat(2049)].map((value) =>
        normalizeReturnTo(value, WEB),
      ),
    ).toEqual([null, null, null, null, null]);
  });
});

describe("postLoginRedirect", () => {
  it("sends a user with no destination to their projects", () => {
    expect(postLoginRedirect(WEB, undefined)).toBe(
      "https://loreum.app/projects",
    );
  });

  it("returns the user to the same-site page they started from", () => {
    expect(postLoginRedirect(WEB, "/authorize?client_id=abc")).toBe(
      "https://loreum.app/authorize?client_id=abc",
    );
  });

  it("ignores a destination on another site and goes to projects instead", () => {
    expect(
      [
        "//evil.example/steal",
        "https://evil.example",
        "/\\evil.example",
        "/\t/evil.example",
        "/..//evil.example",
      ].map((value) => postLoginRedirect(WEB, value)),
    ).toEqual([
      "https://loreum.app/projects",
      "https://loreum.app/projects",
      "https://loreum.app/projects",
      "https://loreum.app/projects",
      "https://loreum.app/projects",
    ]);
  });

  it("ignores a destination containing a line break", () => {
    expect(postLoginRedirect(WEB, "/projects\r\nSet-Cookie: x=1")).toBe(
      "https://loreum.app/projects",
    );
  });
});
