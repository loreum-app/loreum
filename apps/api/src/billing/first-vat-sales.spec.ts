import { describe, expect, it } from "vitest";
import { registerBy, vatRegionOf } from "./first-vat-sales";

describe("VAT regions", () => {
  it.each([
    ["DE", "EU"],
    ["IE", "EU"],
    ["GR", "EU"],
    ["MC", "EU"],
    ["GB", "UK"],
    ["IM", "UK"],
    ["CH", null],
    ["NO", null],
    ["US", null],
    ["CA", null],
  ])("puts %s in %s", (country, region) => {
    expect(vatRegionOf(country)).toBe(region);
  });
});

describe("the last day to register for VAT", () => {
  it.each([
    ["EU", "2027-01-15T12:00:00Z", "2027-02-10"],
    ["EU", "2027-01-31T23:59:59Z", "2027-02-10"],
    ["EU", "2027-12-01T00:00:00Z", "2028-01-10"],
    ["UK", "2027-01-15T12:00:00Z", "2027-02-14"],
    ["UK", "2028-02-10T00:00:00Z", "2028-03-11"],
  ] as const)("in the %s after a sale on %s is %s", (region, soldAt, day) => {
    expect(registerBy(region, new Date(soldAt))).toEqual(
      new Date(`${day}T00:00:00.000Z`),
    );
  });
});
