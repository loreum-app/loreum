import { describe, expect, it } from "vitest";
import type { WikiOverview } from "@loreum/types";
import { wikiDateLabel } from "./wiki-dates";

const custom: WikiOverview["calendar"] = {
  mode: "custom",
  prefix: null,
  suffix: " ABY",
  beforeZeroPrefix: null,
  beforeZeroSuffix: " BBY",
  zeroSide: "after",
  start: null,
  end: null,
  timelineCalendar: null,
};

describe("wikiDateLabel", () => {
  it("labels a custom-calendar date from its value with the world's current labels", () => {
    expect(wikiDateLabel(custom, "Year -19", -19)).toBe("19 BBY");
  });

  it("shows a standard-calendar date as stored", () => {
    expect(
      wikiDateLabel({ ...custom, mode: "standard" }, "0010-01-01", null),
    ).toBe("0010-01-01");
  });
});
