import { describe, expect, it } from "vitest";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { eraFormValues, eraRequest } from "./era-form";

const standard: TimelineConfig = {
  timelineMode: "standard",
  timelineStart: null,
  timelineEnd: null,
  timelineLabelPrefix: null,
  timelineLabelSuffix: null,
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
};

const values = (start: string, end: string) => ({
  ...eraFormValues(),
  name: "Before Writing",
  start,
  end,
});

const saved = (startDate: number, endDate: number) => ({
  body: {
    name: "Before Writing",
    color: "#5b7fa6",
    startDate,
    endDate,
    description: "",
    secret: false,
  },
});

describe("eraRequest", () => {
  it("accepts the first and the last year an era can have", () => {
    expect(eraRequest(values("-200000", "200000"), standard)).toEqual(
      saved(-200_000, 200_000),
    );
  });

  it("names the bound that is too far from zero", () => {
    expect([
      eraRequest(values("-200001", "2000"), standard),
      eraRequest(values("2000", "200001"), standard),
    ]).toEqual([
      { error: "Enter a start between -200000 and 200000." },
      { error: "Enter an end between -200000 and 200000." },
    ]);
  });

  it("accepts larger numbers in a custom calendar", () => {
    expect(
      eraRequest(values("-13800000000", "0"), {
        ...standard,
        timelineMode: "custom",
      }),
    ).toEqual(saved(-13_800_000_000, 0));
  });

  it("keeps a start that was already too far when only the end changes", () => {
    const stored = { startDate: -300_000, endDate: -3500 };
    expect([
      eraRequest(values("-300000", "-3000"), standard, {}, stored),
      eraRequest(values("-300001", "-3500"), standard, {}, stored),
    ]).toEqual([
      saved(-300_000, -3000),
      { error: "Enter a start between -200000 and 200000." },
    ]);
  });
});
