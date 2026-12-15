import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatBillingDate } from "./billing";

describe("formatBillingDate", () => {
  const originalTimeZone = process.env.TZ;

  beforeEach(() => {
    // West of UTC, where a local reading of midnight UTC is the day before.
    process.env.TZ = "America/Los_Angeles";
  });

  afterEach(() => {
    process.env.TZ = originalTimeZone;
  });

  it("shows a period that ends at midnight UTC on its own day in a time zone west of UTC", () => {
    expect(formatBillingDate("2027-01-15T00:00:00.000Z")).toBe(
      "January 15, 2027",
    );
  });
});
