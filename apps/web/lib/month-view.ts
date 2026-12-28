import {
  dayFromNumber,
  dayNumber,
  type CalendarDay,
  type WorldCalendar,
} from "@loreum/references";
import {
  endDateOf,
  placementEnd,
  startDateOf,
  type Placement,
} from "@/lib/timeline-chart/calendar";
import { blocksOf, pageWith, type MonthPage } from "@/lib/month-pages";
import {
  dateLabel,
  dayAt,
  lastPosition,
  monthsOf,
  writtenDate,
  type DateCalendar,
  type WorldDate,
} from "@/lib/world-dates";

/*
 * Which events a month shows, and where: on their days, across days, or in a
 * list above the grid when their dates don't name a day.
 */

export interface MonthItem {
  id: string;
  name: string;
  placement: Placement;
  /** Any CSS color. */
  color: string;
}

/** A bar's part on one day; an item keeps its lane on all of its days. */
export interface DaySlot {
  item: MonthItem;
  isStart: boolean;
  isEnd: boolean;
}

export interface MonthEvents {
  /** The lanes of each day, by its number; null where a lane is free. */
  lanes: Map<number, (DaySlot | null)[]>;
  /** Events without a day here, under what is known of when they are. */
  lists: { title: string; items: MonthItem[] }[];
}

/** The numbers of a page's first and last day. */
export function pageSpan(
  months: WorldCalendar,
  page: MonthPage,
): { first: number; last: number } {
  const blocks = blocksOf(page);
  const [start, end] = [blocks[0]!, blocks.at(-1)!];
  const { year } = page;
  return {
    first: dayNumber(months, { year, partId: start.part.id, day: start.from }),
    last: dayNumber(months, { year, partId: end.part.id, day: end.to }),
  };
}

/** The numbers of the first and the last day that an item can be on. */
function itemSpan(
  { placement }: MonthItem,
  calendar: DateCalendar,
): { first: number; last: number } | null {
  const months = monthsOf(calendar)!;
  const first = dayAt(placement.start, calendar);
  const last = dayAt(placementEnd(placement, calendar), calendar);
  return (
    first &&
    last && { first: dayNumber(months, first), last: dayNumber(months, last) }
  );
}

/** Whether a date names a day. A whole plain number names a year. */
function isExact(date: WorldDate, calendar: DateCalendar): boolean {
  const written = writtenDate(date, calendar);
  return written
    ? lastPosition(date, calendar) === date.value
    : !Number.isInteger(date.value);
}

export function monthEvents(
  items: readonly MonthItem[],
  page: MonthPage,
  calendar: DateCalendar,
): MonthEvents {
  const span = pageSpan(monthsOf(calendar)!, page);
  const onDays: { item: MonthItem; first: number; last: number }[] = [];
  const lists = new Map<string, MonthItem[]>();
  const list = (title: string, item: MonthItem) =>
    lists.set(title, [...(lists.get(title) ?? []), item]);

  for (const item of items) {
    const days = itemSpan(item, calendar);
    if (!days || days.last < span.first || days.first > span.last) continue;
    const start = startDateOf(item.placement);
    const end = endDateOf(item.placement);
    if (!end && !isExact(start, calendar)) {
      list(`Sometime in ${dateLabel(start, calendar)}`, item);
    } else if (
      end &&
      (!isExact(start, calendar) ||
        !isExact(end, calendar) ||
        (days.first <= span.first && days.last >= span.last))
    ) {
      list("Under way", item);
    } else {
      onDays.push({ item, ...days });
    }
  }

  const lanes: MonthEvents["lanes"] = new Map();
  onDays.sort((a, b) => a.first - b.first || b.last - a.last);
  for (const { item, first, last } of onDays) {
    const from = Math.max(first, span.first);
    const to = Math.min(last, span.last);
    const days = Array.from({ length: to - from + 1 }, (_, at) => from + at);
    let lane = 0;
    while (days.some((day) => lanes.get(day)?.[lane])) lane += 1;
    for (const day of days) {
      const slots = lanes.get(day) ?? [];
      while (slots.length < lane) slots.push(null);
      slots[lane] = { item, isStart: day === first, isEnd: day === last };
      lanes.set(day, slots);
    }
  }
  return {
    lanes,
    lists: [...lists].map(([title, listed]) => ({ title, items: listed })),
  };
}

/** The page of the nearest item that starts before or after a page. */
export function pageOfNextItem(
  items: readonly MonthItem[],
  page: MonthPage,
  direction: 1 | -1,
  calendar: DateCalendar,
): MonthPage | null {
  const months = monthsOf(calendar)!;
  const span = pageSpan(months, page);
  const starts = items.flatMap((item) => itemSpan(item, calendar)?.first ?? []);
  const beside = starts.filter((day) =>
    direction === 1 ? day > span.last : day < span.first,
  );
  if (beside.length === 0) return null;
  const nearest = beside.reduce((a, b) =>
    direction === 1 ? Math.min(a, b) : Math.max(a, b),
  );
  return pageWith(months, dayFromNumber(months, nearest));
}

/** The page that a month view opens at: that of the first event, or of `openAt`. */
export function openingPage(
  items: readonly MonthItem[],
  openAt: number | null,
  calendar: DateCalendar,
): MonthPage {
  const months = monthsOf(calendar)!;
  const starts = items.map(({ placement }) => placement.start);
  const first = starts.length ? Math.min(...starts) : openAt;
  const fallback: CalendarDay = {
    year: 1,
    partId: months.parts.find(({ days }) => days > 0)!.id,
    day: 1,
  };
  return pageWith(months, dayAt(first ?? 1, calendar) ?? fallback);
}
