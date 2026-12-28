import { describe, expect, it } from "vitest";
import { hundredDays, hundredDaysChart } from "./calendar-test-fixtures";
import { pagesOfYear } from "./month-pages";
import {
  monthEvents,
  openingPage,
  pageOfNextItem,
  type MonthItem,
} from "./month-view";

const item = (
  id: string,
  start: number,
  startWritten: string | null = null,
  end: number | null = null,
  endWritten: string | null = null,
): MonthItem => ({
  id,
  name: id,
  color: "red",
  placement: { start, startWritten, end, endWritten },
});
const [thaw, highsun, frostfall] = pagesOfYear(hundredDays, 1182);

/** The lanes by day of the page, as names. */
function shown(items: MonthItem[], page = thaw!) {
  const { lanes, lists } = monthEvents(items, page, hundredDaysChart);
  const first = Math.min(...lanes.keys());
  return {
    lanes: [...lanes]
      .sort(([a], [b]) => a - b)
      .map(([day, slots]) => [
        day - first,
        slots.map((slot) => slot?.item.id ?? null),
      ]),
    lists: lists.map(({ title, items: listed }) => [
      title,
      listed.map(({ id }) => id),
    ]),
  };
}

describe("the events of a month", () => {
  it("keeps a span in one lane, with a day's own events beside it", () => {
    expect(
      shown([
        item("siege", 1182.02, "1182/m1/3", 1182.04, "1182/m1/5"),
        item("duel", 1182.03, "1182/m1/4"),
      ]),
    ).toEqual({
      lanes: [
        [0, ["siege"]],
        [1, ["siege", "duel"]],
        [2, ["siege"]],
      ],
      lists: [],
    });
  });

  it("lists what is known only to the month, the season, or the year", () => {
    expect(
      shown([
        item("flood", 1182, "1182/m1"),
        item("harvest", 1182, "1182/s5"),
        item("famine", 1182, "1182"),
        item("old number", 1182),
        item("later", 1182.61, "1182/m4"),
      ]),
    ).toEqual({
      lanes: [],
      lists: [
        ["Sometime in Thaw 1182 AR", ["flood"]],
        ["Sometime in Summer 1182 AR", ["harvest"]],
        ["Sometime in 1182 AR", ["famine", "old number"]],
      ],
    });
  });

  it("lists a war that covers the whole month as under way", () => {
    expect(
      shown([item("war", 1181.99, "1181/m4/39", 1182.62, "1182/m4/2")], highsun)
        .lists,
    ).toEqual([["Under way", ["war"]]]);
  });

  it("shows a span that started in the month before from the month's first day", () => {
    const { lanes } = monthEvents(
      [item("march", 1182.59, "1182/m2/30", 1182.62, "1182/m4/2")],
      frostfall!,
      hundredDaysChart,
    );
    expect(
      [...lanes.values()].map(([slot]) => [slot!.isStart, slot!.isEnd]),
    ).toEqual([
      [false, false],
      [false, true],
    ]);
  });
});

describe("going to another event", () => {
  const items = [
    item("a", 1100, "1100"),
    item("b", 1182.3, "1182/m2/1"),
    item("c", 1200.7, "1200/m4/10"),
  ];
  const label = (page: ReturnType<typeof pageOfNextItem>) =>
    page && [page.year, page.main.part.name];

  it("opens at the first event, and moves over the empty months between", () => {
    const opening = openingPage(items, null, hundredDaysChart);
    expect(label(opening)).toEqual([1100, "Thaw"]);
    const next = pageOfNextItem(items, opening, 1, hundredDaysChart)!;
    expect(label(next)).toEqual([1182, "Highsun"]);
    expect(label(pageOfNextItem(items, next, -1, hundredDaysChart))).toEqual([
      1100,
      "Thaw",
    ]);
    expect(pageOfNextItem(items, opening, -1, hundredDaysChart)).toBeNull();
  });
});
