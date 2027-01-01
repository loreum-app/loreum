import { describe, expect, it } from "vitest";
import { checkCalendar, STANDARD_CALENDAR } from "@loreum/references";
import { hundredDays, hundredDaysConfig } from "./calendar-test-fixtures";
import {
  addMoon,
  addPart,
  addSeason,
  answersOf,
  calendarFromAnswers,
  dateChanges,
  movePart,
  newLeapRule,
  realCalendar,
  removePart,
  withAnswer,
  withWeekdays,
} from "./calendar-draft";
import { chartCalendar } from "./timeline-chart/calendar";
import { readDateText } from "./world-dates";

const answers = { months: 3, daysInMonth: 20, weekdays: 4 };

describe("a calendar from the three questions", () => {
  it("can be saved and typed in as it is", () => {
    const { calendar, moves } = calendarFromAnswers(answers, null);
    expect(checkCalendar(calendar)).toEqual({ calendar, problems: null });
    expect(calendar.parts.map(({ name, days }) => [name, days])).toEqual([
      ["Month 1", 20],
      ["Month 2", 20],
      ["Month 3", 20],
    ]);
    expect(moves).toEqual({});
    expect(
      readDateText(
        "14 Month 2 1182",
        chartCalendar({ ...hundredDaysConfig, timelineCalendar: calendar }),
      )?.written,
    ).toBe("1182/m2/14");
  });

  it("takes new ids in a world with real dates, and suggests the month at the same place", () => {
    const draft = calendarFromAnswers(answers, STANDARD_CALENDAR);
    expect(draft.calendar.parts.map(({ id }) => id)).toEqual([
      "m13",
      "m14",
      "m15",
    ]);
    expect(
      dateChanges(STANDARD_CALENDAR, draft)
        .slice(0, 4)
        .map(({ from, to }) => [from, to]),
    ).toEqual([
      ["m1", "m13"],
      ["m2", "m14"],
      ["m3", "m15"],
      ["m4", null],
    ]);
  });

  it("moves the dates of a month that is taken off and added again to the new month at its place", () => {
    const first = calendarFromAnswers(answers, STANDARD_CALENDAR);
    const shorter = withAnswer(first, "months", 2, STANDARD_CALENDAR);
    expect(shorter.moves).toMatchObject({ m2: "m14", m3: "" });
    const longer = withAnswer(shorter, "months", 4, STANDARD_CALENDAR);
    expect(answersOf(longer)).toEqual({ ...answers, months: 4 });
    expect(longer.moves).toMatchObject({ m2: "m14", m3: "m16", m4: "m17" });
    expect(checkCalendar(longer.calendar).problems).toBeNull();
  });

  it("moves the dates of the last month to the month added again after another month was removed", () => {
    const first = calendarFromAnswers(
      { ...answers, months: 12 },
      STANDARD_CALENDAR,
    );
    const withoutThird = removePart(first, "m15");
    const shorter = withAnswer(withoutThird, "months", 10, STANDARD_CALENDAR);
    expect(shorter.moves).toMatchObject({ m3: "", m11: "m23", m12: "" });
    const longer = withAnswer(shorter, "months", 11, STANDARD_CALENDAR);
    expect(longer.moves).toMatchObject({ m3: "", m11: "m23", m12: "m25" });
  });

  it("keeps the names of weekdays when the week gets longer, and can lose the week", () => {
    const first = calendarFromAnswers(answers, null);
    const named = {
      ...first,
      calendar: withWeekdays(first.calendar, ["Plowday", "Restday"]),
    };
    expect(withAnswer(named, "weekdays", 3, null).calendar.week?.days).toEqual([
      "Plowday",
      "Restday",
      "Weekday 3",
    ]);
    expect(withAnswer(named, "weekdays", 0, null).calendar.week).toBeNull();
  });

  it("has no week for a world without one", () => {
    const { calendar } = calendarFromAnswers({ ...answers, weekdays: 0 }, null);
    expect(checkCalendar(calendar)).toEqual({ calendar, problems: null });
    expect(calendar.week).toBeNull();
  });
});

describe("the real calendar as a start", () => {
  it("keeps the months that dates name, so none of them change", () => {
    expect(dateChanges(STANDARD_CALENDAR, realCalendar())).toEqual([]);
    expect(checkCalendar(realCalendar().calendar).problems).toBeNull();
  });
});

describe("changing a calendar", () => {
  it("adds months, days outside months, seasons, and moons that can be saved", () => {
    const calendar = addMoon(
      addSeason(addPart(addPart(hundredDays, "month"), "outside")),
    );
    expect(checkCalendar(calendar)).toEqual({ calendar, problems: null });
    expect(calendar.nextId).toBe(12);
    expect(calendar.parts.slice(-2)).toEqual([
      { id: "m8", kind: "month", name: "Month 4", days: 39, inWeek: true },
      {
        id: "x9",
        kind: "outside",
        name: "Festival 2",
        days: 1,
        inWeek: false,
      },
    ]);
  });

  it("never gives a removed month's id to a new one", () => {
    const added = addPart(hundredDays, "month");
    const removed = removePart({ calendar: added, moves: {} }, "m8");
    expect(addPart(removed.calendar, "month").parts.at(-1)!.id).toBe("m9");
  });

  it("takes a month out with its leap rules, and keeps the week usable", () => {
    const calendar = {
      ...withWeekdays({ ...hundredDays, week: null }, ["Plowday", "Restday"]),
      seasons: [],
      moons: [],
      leap: [{ ...newLeapRule(hundredDays), partId: "m1" }],
    };
    const draft = removePart({ calendar, moves: { m4: "m1" } }, "m1");
    expect(draft.calendar.leap).toEqual([]);
    expect(draft.calendar.week!.anchor).toEqual({
      date: "1/m2/1",
      weekday: 0,
    });
    expect(draft.moves).toEqual({ m4: "" });
    expect(checkCalendar(draft.calendar).problems).toBeNull();
  });

  it("moves a month past the days beside it, and no further than the ends", () => {
    const order = (calendar: typeof hundredDays) =>
      calendar.parts.map(({ name }) => name);
    expect(order(movePart(hundredDays, "x3", 1))).toEqual([
      "Thaw",
      "Highsun",
      "Frostfall",
      "Starday",
    ]);
    expect(order(movePart(hundredDays, "m1", -1))).toEqual(order(hundredDays));
  });
});
