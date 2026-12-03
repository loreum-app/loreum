import { describe, it, expect } from "vitest";
import { timeAgo } from "./relative-time";

const now = new Date("2026-12-02T12:00:00Z");

describe("timeAgo", () => {
  it.each([
    ["2026-12-02T11:59:30Z", "just now"],
    ["2026-12-02T11:55:00Z", "5 minutes ago"],
    ["2026-12-02T09:00:00Z", "3 hours ago"],
    ["2026-12-01T12:00:00Z", "yesterday"],
    ["2026-11-29T12:00:00Z", "3 days ago"],
    ["2026-11-18T12:00:00Z", "2 weeks ago"],
    ["2026-08-01T12:00:00Z", "4 months ago"],
    ["2024-11-01T12:00:00Z", "2 years ago"],
    ["2026-12-03T12:00:00Z", "just now"],
  ])("describes %s as %s", (iso, expected) => {
    expect(timeAgo(iso, now)).toBe(expected);
  });
});
