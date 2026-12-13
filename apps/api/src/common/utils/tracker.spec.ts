import { describe, expect, it } from "vitest";
import { describeTracker, trackerOf } from "./tracker";

const request = (
  authorization: string | undefined,
  ip: string | undefined,
) => ({
  headers: { authorization },
  ip,
});

describe("trackerOf", () => {
  it("counts bearer traffic per credential, whatever IP it comes from", () => {
    const first = trackerOf(request("Bearer lrm_secret-key", "203.0.113.1"));
    const second = trackerOf(request("bearer lrm_secret-key", "198.51.100.7"));

    expect(first).toMatch(/^bearer:[0-9a-f]{32}$/);
    expect(second).toBe(first);
  });

  it("keeps different credentials apart", () => {
    expect(trackerOf(request("Bearer lrm_a", "203.0.113.1"))).not.toBe(
      trackerOf(request("Bearer lrm_b", "203.0.113.1")),
    );
  });

  it("counts requests without a credential per IP", () => {
    expect(trackerOf(request(undefined, "203.0.113.1"))).toBe("203.0.113.1");
  });

  it("falls back to one shared bucket when the IP is unknown", () => {
    expect(trackerOf(request(undefined, undefined))).toBe("unknown");
  });
});

describe("describeTracker", () => {
  it("shortens a credential tracker so a log line cannot be used to look the hash up", () => {
    const tracker = trackerOf(request("Bearer lrm_secret-key", "203.0.113.1"));

    const shown = describeTracker(tracker);

    expect(shown).toBe(tracker.slice(0, 15));
    expect(shown).toHaveLength(15);
  });

  it("shows an IP as is", () => {
    expect(describeTracker("203.0.113.1")).toBe("203.0.113.1");
  });
});
