import { describe, expect, it } from "vitest";
import { extractBearerToken } from "./bearer";

describe("extractBearerToken", () => {
  it("reads the token whatever the scheme's case and surrounding spaces", () => {
    expect(extractBearerToken("Bearer lrm_abc")).toBe("lrm_abc");
    expect(extractBearerToken("  bearer   lrm_abc  ")).toBe("lrm_abc");
    expect(extractBearerToken(["BEARER lrm_abc", "Bearer other"])).toBe(
      "lrm_abc",
    );
  });

  it("returns null for a missing header, another scheme, or no token", () => {
    expect(extractBearerToken(undefined)).toBeNull();
    expect(extractBearerToken("Basic dXNlcjpwYXNz")).toBeNull();
    expect(extractBearerToken("Bearerlrm_abc")).toBeNull();
    expect(extractBearerToken("Bearer    ")).toBeNull();
  });

  // Every request that sends an Authorization header reaches this before
  // any credential check.
  it("finishes quickly on a header with a long run of inner spaces", () => {
    const header = `Bearer a${" ".repeat(60_000)}b`;
    const start = performance.now();
    expect(extractBearerToken(header)).toBe(`a${" ".repeat(60_000)}b`);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
