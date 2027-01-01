import { hundredDays } from "@/lib/calendar-test-fixtures";
import { describe, expect, it } from "vitest";
import { buildGalaxyModel } from "./model";
import { galaxyFixture } from "./test-fixtures";
import {
  eraAt,
  eventsAt,
  lifeLine,
  sliderSteps,
  statusLine,
  yearStepFor,
} from "./time";

const fx = galaxyFixture();
const model = buildGalaxyModel(fx);
const entity = (id: string) => model.byId.get(id)!;

describe("lifeLine", () => {
  it("describes a character's life at the slider position", () => {
    expect(lifeLine(entity("anakin"), 0, fx.calendar)).toBe("Age 41 in 0 BBY");
    expect(lifeLine(entity("anakin"), 10, fx.calendar)).toBe(
      "Died at 45, in 4 ABY",
    );
    expect(lifeLine(entity("luke"), -18.5, fx.calendar)).toBe(
      "Under a year old in 18.5 BBY",
    );
    expect(lifeLine(entity("luke"), -30, fx.calendar)).toBeNull();
    expect(lifeLine(entity("tatooine"), 0, fx.calendar)).toBeNull();
  });

  it("describes an organization's age at the slider position", () => {
    expect(lifeLine(entity("rebels"), 0, fx.calendar)).toBe(
      "Founded 2 years earlier, in 0 BBY",
    );
    expect(lifeLine(entity("rebels"), 10, fx.calendar)).toBe(
      "Dissolved after 6 years, in 4 ABY",
    );
  });

  it("gives an item no age line", () => {
    const item = { ...entity("tatooine"), type: "ITEM" as const };
    expect(
      lifeLine(
        { ...item, life: { start: -5, end: null, endDate: null } },
        0,
        fx.calendar,
      ),
    ).toBeNull();
  });
});

describe("statusLine", () => {
  it("states the latest status at the slider position", () => {
    expect(statusLine(entity("anakin"), 10, fx.calendar)).toBe(
      "Deceased by 10 ABY",
    );
    expect(statusLine(entity("luke"), -30, fx.calendar)).toBe(
      "Not yet born in 30 BBY",
    );
    // only the status that started its existence
    expect(statusLine(entity("anakin"), 0, fx.calendar)).toBeNull();
  });

  it("words the not-yet line for each kind of entity", () => {
    const notYet = (type: "ORGANIZATION" | "ITEM" | "LOCATION") =>
      statusLine(
        {
          ...entity("tatooine"),
          type,
          life: { start: 5, end: null, endDate: null },
        },
        0,
        fx.calendar,
      );
    expect([
      notYet("ORGANIZATION"),
      notYet("ITEM"),
      notYet("LOCATION"),
    ]).toEqual([
      "Not yet founded in 0 BBY",
      "Not yet built in 0 BBY",
      "Not yet known in 0 BBY",
    ]);
  });

  it("shows a status that shares the start position but doesn't start the life", () => {
    const wounded = {
      ...entity("luke"),
      statuses: [
        { status: "Born", position: -19 },
        { status: "Wounded", position: -19 },
      ],
    };
    expect(statusLine(wounded, 0, fx.calendar)).toBe("Wounded by 0 BBY");
  });

  it("states nothing for an entity with no statuses", () => {
    expect(statusLine(entity("tatooine"), 0, fx.calendar)).toBeNull();
  });
});

describe("eraAt", () => {
  it("finds the era the slider is in, preferring the one that starts there", () => {
    expect(eraAt(fx.eras, -10)?.id).toBe("empire");
    expect(eraAt(fx.eras, 0)?.id).toBe("rebellion");
    expect(eraAt(fx.eras, 4)?.id).toBe("rebellion");
    expect(eraAt(fx.eras, -40)).toBeNull();
  });

  it("keeps an era's end inside it when a gap follows, and finds nothing in the gap", () => {
    const gapped = [
      { ...fx.eras[0]!, start: 0, end: 10 },
      { ...fx.eras[1]!, start: 20, end: 30 },
    ];
    expect([10, 15, 20].map((y) => eraAt(gapped, y)?.id ?? null)).toEqual([
      "empire",
      null,
      "rebellion",
    ]);
  });
});

describe("eventsAt", () => {
  it("lists the events within half a step of the slider", () => {
    expect(eventsAt(fx.events, 0, 1, fx.calendar).map((e) => e.id)).toEqual([
      "yavin",
    ]);
    expect(eventsAt(fx.events, 2, 4, fx.calendar).map((e) => e.id)).toEqual([
      "yavin",
      "endor",
    ]);
    expect(eventsAt(fx.events, -5, 2, fx.calendar)).toEqual([]);
  });

  it("matches a multi-year event across its whole span and half a step beyond it", () => {
    const war = {
      ...fx.events[0]!,
      id: "war",
      start: 10,
      end: 20,
    };
    expect(
      [8.9, 9, 15, 21, 21.1].map(
        (y) => eventsAt([war], y, 2, fx.calendar).length,
      ),
    ).toEqual([0, 1, 1, 1, 0]);
  });
});

describe("sliderSteps", () => {
  it("steps the slider by a round fraction of the range", () => {
    expect(sliderSteps({ start: -46, end: 4 })).toEqual({ small: 1, large: 5 });
    expect(sliderSteps({ start: 2040, end: 2046 })).toEqual({
      small: 0.1,
      large: 0.5,
    });
    expect(sliderSteps({ start: 0, end: 5000 })).toEqual({
      small: 100,
      large: 500,
    });
  });

  it("steps by years, months, or days in a world with months", () => {
    const steps = (start: number, end: number) =>
      sliderSteps({ start, end }, hundredDays);
    // The year has three months and 100 days.
    expect(steps(1100, 1200)).toEqual({ small: 2, large: 10 });
    expect(steps(1180, 1200)).toEqual({ small: 1 / 3, large: 1 });
    expect(steps(1182, 1183)).toEqual({ small: 1 / 100, large: 1 / 3 });
  });

  it("falls back to whole years for an empty range", () => {
    expect(sliderSteps({ start: 3, end: 3 })).toEqual({ small: 1, large: 5 });
  });
});

describe("yearStepFor", () => {
  it("rounds a slider year to the nearest small step", () => {
    expect(yearStepFor(-19.3, 2)).toBe(-20);
    expect(yearStepFor(3.4, 5)).toBe(5);
    expect(yearStepFor(0.26, 0.5)).toBe(0.5);
  });
});
