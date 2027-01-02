import { describe, expect, it } from "vitest";
import { ipTracker, trackerOf } from "./tracker";

describe("ipTracker", () => {
  it("is the client's address", () => {
    expect(ipTracker({ ip: "203.0.113.1" })).toBe("203.0.113.1");
  });

  it.each([
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:db8:1:2::9", "2001:db8:1:2::/64"],
    ["2001:DB8:0001:2::9", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["64:ff9b::203.0.113.1", "64:ff9b:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
  ])("counts the IPv6 address %s with its network %s", (ip, network) => {
    expect(ipTracker({ ip })).toBe(network);
  });

  it("falls back to one shared bucket when the address is unknown", () => {
    expect(ipTracker({ ip: undefined })).toBe("unknown");
  });
});

describe("trackerOf", () => {
  it("is the tracker the rate limiter chose for the request", () => {
    expect(trackerOf({ ip: "203.0.113.1", clientTracker: "user:abcdef" })).toBe(
      "user:abcdef",
    );
  });

  it("is the client's address for a request the rate limiter did not see", () => {
    expect(trackerOf({ ip: "203.0.113.1" })).toBe("203.0.113.1");
  });
});
