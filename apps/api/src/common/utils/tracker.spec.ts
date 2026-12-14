import { describe, expect, it } from "vitest";
import { describeTracker, ipTracker, trackerOf } from "./tracker";

describe("ipTracker", () => {
  it("is the client's address", () => {
    expect(ipTracker({ ip: "203.0.113.1" })).toBe("203.0.113.1");
  });

  it("falls back to one shared bucket when the address is unknown", () => {
    expect(ipTracker({ ip: undefined })).toBe("unknown");
  });
});

describe("trackerOf", () => {
  it("is the tracker the rate limiter chose for the request", () => {
    expect(
      trackerOf({ ip: "203.0.113.1", clientTracker: "bearer:abcdef" }),
    ).toBe("bearer:abcdef");
  });

  it("is the client's address for a request the rate limiter did not see", () => {
    expect(trackerOf({ ip: "203.0.113.1" })).toBe("203.0.113.1");
  });
});

describe("describeTracker", () => {
  it("shortens a credential tracker so a log line cannot be used to look the hash up", () => {
    const tracker = `bearer:${"a1b2c3d4".repeat(4)}`;

    const shown = describeTracker(tracker);

    expect(shown).toBe("bearer:a1b2c3d4");
    expect(shown).toHaveLength(15);
  });

  it("shows an IP as is", () => {
    expect(describeTracker("203.0.113.1")).toBe("203.0.113.1");
  });
});
