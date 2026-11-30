import { describe, it, expect } from "vitest";
import { postLoginRedirect } from "./return-to";

const WEB = "https://loreum.app";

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
    expect(postLoginRedirect(WEB, "//evil.example/steal")).toBe(
      "https://loreum.app/projects",
    );
    expect(postLoginRedirect(WEB, "https://evil.example")).toBe(
      "https://loreum.app/projects",
    );
    expect(postLoginRedirect(WEB, "/\\evil.example")).toBe(
      "https://loreum.app/projects",
    );
  });

  it("ignores a destination containing a line break", () => {
    expect(postLoginRedirect(WEB, "/projects\r\nSet-Cookie: x=1")).toBe(
      "https://loreum.app/projects",
    );
  });
});
